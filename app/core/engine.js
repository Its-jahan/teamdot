// The always-on part of teamdot, running inside the desktop app: keeps pulling this person's events from Tempo,
// triages them, and rings reminders on time. Emits events the UI listens to over the local stream.
"use strict";
const { EventEmitter } = require("events");
const ai = require("./ai");

const sleep = (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); signal?.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true }); });

class Engine extends EventEmitter {
  constructor({ store, tempo, settings, aiFetch, now, claude }) {
    super();
    this.store = store; this.tempo = tempo; this.settings = settings; // settings.get() -> { ai: {provider, key, base, model} }
    this.claude = claude || null;
    this.aiFetch = aiFetch; this.now = now || (() => Date.now() / 1000);
    this.state = { tempo: tempo.signedIn ? "connecting" : "signed_out", error: "", last_sync: store.get("last_sync", 0), ai: "off" };
    this.queue = []; this.busy = false; this.running = false; this.wake = new AbortController();
    this._aiState();
  }

  setState(patch) { Object.assign(this.state, patch); this.emit("status", { ...this.state }); }
  // which AI summarises messages: the person's own Claude (Claude Code), an API key, or nothing
  provider() {
    const a = this.settings.get().ai || {};
    if (a.provider === "claude" && this.claude) return "claude";
    if (a.provider === "off") return "off";
    return a.key ? "api" : "off";
  }
  _aiState() { const p = this.provider(); this.state.ai = p === "off" ? "off" : "on"; this.state.ai_provider = p; }

  start() {
    if (this.running) return;
    this.running = true;
    this.syncLoop();
    this.remTimer = setInterval(() => this.checkReminders(), 5000);
    this.checkReminders();
  }
  stop() { this.running = false; clearInterval(this.remTimer); this.kick(); }
  kick() { this.wake.abort(); this.wake = new AbortController(); } // wake the sync loop now (after sign-in, resume, retry)

  async syncLoop() {
    let backoff = 5;
    while (this.running) {
      const signal = this.wake.signal;
      if (!this.tempo.signedIn) { if (this.state.tempo !== "signed_out") this.setState({ tempo: "signed_out", error: "" }); await sleep(3600e3, signal); continue; }
      const t0 = Date.now();
      try {
        if (this.state.tempo !== "live") this.setState({ tempo: "connecting" });
        const initial = !this.store.get("cursor") && !this.store.get("synced_once");
        // until Tempo hands us a cursor, ask for everything since the first sync (backlog: the last 24 hours)
        if (!this.store.get("since")) this.store.set("since", new Date((this.now() - 24 * 3600) * 1000).toISOString());
        let page, pages = 0;
        do {
          const since = this.store.get("since");
          page = await this.tempo.events(this.store.get("cursor"), { since });
          for (const ev of page.events) this.ingest(ev, { initial });
          if (page.cursor) this.store.set("cursor", page.cursor);
          pages++;
        } while (page.more && pages < 20 && this.running);
        if (initial) this.store.set("synced_once", true);
        this.store.set("last_sync", this.now());
        this.setState({ tempo: "live", error: "", last_sync: this.now() });
        backoff = 5;
        // Tempo may hold the request open (long poll); if it answered at once, wait before asking again
        const quick = Date.now() - t0 < 3000;
        if (quick && !page.more) await sleep(this.tempo.c.pollSeconds * 1000, signal);
      } catch (e) {
        if (!this.running) break;
        if (e.status === 401 || e.status === 403) {
          this.tempo.signOut();
          this.setState({ tempo: "signed_out", error: "Your Tempo sign-in expired. Sign in again." });
          this.emit("auth", { signedIn: false });
          continue;
        }
        this.setState({ tempo: "offline", error: e.name === "TimeoutError" ? "Tempo didn't answer in time." : String(e.message || e).slice(0, 200) });
        await sleep(backoff * 1000, signal);
        backoff = Math.min(backoff * 2, 120);
      }
    }
  }

  ingest(ev, { initial } = {}) {
    if (!ev || ev.outgoing || this.store.hasTempo(ev.tempo_id)) return null;
    if (!String(ev.body || ev.subject).trim()) return null;
    const hasAI = this.provider() !== "off";
    const it = this.store.addItem({
      ...ev,
      summary: ev.summary || "",
      priority: ev.priority && ev.summary ? ev.priority : hasAI ? "pending" : ev.priority || "unknown",
    });
    // the backlog from the first sync is filed quietly: no notifications, already read
    const quiet = initial || this.now() - it.created > 15 * 60;
    if (initial) this.store.update(it.id, { read: 1 });
    this.emit("item", { id: it.id, new: !quiet });
    if (hasAI) this.enqueue(it.id, quiet);
    else if (!quiet) this.emit("triaged", this.triagedEvent(it.id, true));
    return it;
  }

  enqueue(id, quiet) { this.queue.push({ id, quiet }); this.pump(); }
  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const { id, quiet } = this.queue.shift();
        await this.triage(id, quiet).catch(() => {});
      }
    } finally { this.busy = false; }
  }

  async triage(id, quiet) {
    const it = this.store.item(id); if (!it) return;
    const cfg = this.settings.get().ai || {};
    const me = this.tempo.secrets.get()?.user?.name || "";
    const t = this.provider() === "claude" ? await ai.triageClaude(this.claude, it, { me }) : await ai.triage(cfg, it, { me, fetchImpl: this.aiFetch });
    const bad = { key: "bad_key", claude_auth: "claude_auth", claude_limit: "claude_limit" }[t?.error];
    if (bad) { this.setState({ ai: bad }); this.store.update(id, { priority: it.priority === "pending" ? "unknown" : it.priority }); }
    else if (t?.error) { if (it.priority === "pending") this.store.update(id, { priority: "unknown" }); }
    else if (t) {
      if (this.state.ai !== "on") this.setState({ ai: "on" });
      const keepTempo = it.summary && it.priority !== "pending";
      this.store.update(id, keepTempo ? { category: it.category || t.category } : { summary: t.summary, priority: t.priority, category: t.category });
      for (const r of t.reminders) this.store.addReminder({ item_id: id, ...r });
      if (t.reminders.length) this.emit("reminders", {});
    } else if (it.priority === "pending") this.store.update(id, { priority: "unknown" });
    this.emit("item", { id });
    if (!quiet) this.emit("triaged", this.triagedEvent(id, true));
  }

  triagedEvent(id, notify) {
    const it = this.store.item(id);
    return { id, priority: it.priority, sender: it.sender, source: it.source, place: it.place, is_group: it.is_group,
      summary: it.summary || (it.subject || it.body).slice(0, 140), notify };
  }

  // ── reminders ──
  checkReminders() {
    for (const r of this.store.due(this.now())) {
      this.store.setReminder(r.id, { status: "fired" });
      this.emit("reminder", this.reminderEvent(r.id));
    }
  }
  reminderEvent(rid) {
    const r = this.store.reminder(rid) || {};
    const it = r.item_id ? this.store.item(r.item_id) : null;
    return { id: rid, item_id: r.item_id, title: r.title, kind: r.kind, due: r.due, sender: it?.sender || "", summary: it?.summary || "", item_created: it?.created || null };
  }
  firedReminders() { return this.store.upcoming().filter((r) => r.status === "fired").map((r) => this.reminderEvent(r.id)); }

  settingsChanged() { this._aiState(); this.emit("status", { ...this.state }); }
}

module.exports = { Engine };
