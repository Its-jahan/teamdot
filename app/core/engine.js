// The always-on part of jdot, running inside the desktop app: keeps pulling this person's events from Tempo,
// triages them, and rings reminders on time. Emits events the UI listens to over the local stream.
"use strict";
const { EventEmitter } = require("events");
const ai = require("./ai");
const { Store } = require("./store");

const sleep = (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); signal?.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true }); });

class Engine extends EventEmitter {
  constructor({ store, tempo, settings, aiFetch, now, claude }) {
    super();
    this.store = store; this.tempo = tempo; this.settings = settings; // settings.get() -> { ai: {provider, key, base, model} }
    this.claude = claude || null;
    this.aiFetch = aiFetch; this.now = now || (() => Date.now() / 1000);
    this.state = { tempo: tempo.signedIn ? "connecting" : "signed_out", error: "", last_sync: store.get("last_sync", 0), ai: "off" };
    this.queue = []; this.busy = false; this.running = false; this.wake = new AbortController();
    this.convs = new Map();
    this._aiState();
  }

  setState(patch) { Object.assign(this.state, patch); this.emit("status", { ...this.state }); }
  // which AI summarises messages: the person's own Claude (Claude Code), an API key, or nothing
  // Claude only (the person's own subscription through Claude Code); team chats never go to another AI provider
  provider() { return (this.settings.get().ai || {}).provider === "claude" && this.claude ? "claude" : "off"; }
  _aiState() { const p = this.provider(); this.state.ai = p === "off" ? "off" : "on"; this.state.ai_provider = p; }

  start() {
    if (this.running) return;
    this.running = true;
    this.resumePending();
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
    if (!ev || ev.outgoing) return null;
    // a Figma comment resolved in Figma closes its thread here too
    if (ev.resolved) {
      const known = this.store.d.items.find((i) => (ev.comment_id && i.comment_id === ev.comment_id) || i.tempo_id === ev.tempo_id);
      if (known) { if (known.status === "open") { this.store.setConv(known.id, { status: "done", resolved: true }); this.emit("item", { id: known.id }); } return null; }
    }
    if (this.store.hasTempo(ev.tempo_id)) return null;
    if (!String(ev.body || ev.subject).trim()) return null;
    const fromTempo = !!(ev.priority && ev.summary);
    const hasAI = this.provider() !== "off" && !fromTempo;
    const it = this.store.addItem({
      ...ev,
      summary: ev.summary || "",
      priority: fromTempo ? ev.priority : hasAI ? "pending" : ev.priority || "unknown",
    });
    // the backlog from the first sync is filed quietly: no notifications, already read
    const quiet = initial || this.now() - it.created > 15 * 60;
    if (initial) this.store.update(it.id, { read: 1 });
    this.emit("item", { id: it.id, new: !quiet });
    // notify right away with the message itself; the AI summary comes later, once per conversation
    if (!quiet) this.emit("triaged", this.triagedEvent(it.id, !this.store.isMuted(it)));
    if (hasAI) this.schedule(it, quiet);
    return it;
  }

  // ── one AI summary per conversation, when it goes quiet (saves the person's Claude usage) ──
  convKey(it) { return Store.convKey(it); }
  schedule(it, quiet) {
    const key = this.convKey(it), now = Date.now();
    const quietMs = (this.quietSeconds ?? (this.settings.get().prefs?.quietMinutes || 2) * 60) * 1000, maxMs = (this.maxWaitSeconds ?? 600) * 1000;
    const c = this.convs.get(key) || { ids: [], first: now, quiet: true };
    c.ids.push(it.id); c.quiet = c.quiet && quiet;
    clearTimeout(c.timer);
    // the backlog is summarised straight away; live chats wait until nobody has written for a while
    const wait = quiet ? 1000 : Math.max(0, Math.min(quietMs, c.first + maxMs - now));
    c.timer = setTimeout(() => { this.convs.delete(key); this.queue.push({ key, ids: c.ids, quiet: c.quiet }); this.pump(); }, wait);
    this.convs.set(key, c);
  }
  // after a restart, conversations that were still waiting for a summary are picked up again
  resumePending() {
    for (const it of this.store.d.items) if (it.priority === "pending") this.schedule(it, true);
    if (this.provider() === "claude") this.retryUnsummarized();
  }
  // Messages that arrived while AI was off or failing (e.g. the first-login backlog before Claude was connected)
  // get summarised once Claude is on: open ones from the last 48 hours, at most twice each.
  retryUnsummarized() {
    if (this.provider() === "off") return 0;
    const since = this.now() - 48 * 3600;
    let n = 0;
    for (const it of this.store.d.items) {
      if (it.priority !== "unknown" || it.status !== "open" || it.created < since || (it.ai_tries || 0) >= 2) continue;
      this.store.update(it.id, { priority: "pending", ai_tries: (it.ai_tries || 0) + 1 });
      this.schedule(it, true); n++;
    }
    if (n) this.emit("item", { id: 0 });
    return n;
  }

  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const job = this.queue.shift();
        await this.triage(job).catch(() => {});
      }
    } finally { this.busy = false; }
  }

  async triage({ key, ids, quiet }) {
    const items = ids.map((id) => this.store.item(id)).filter(Boolean).sort((a, b) => a.created - b.created);
    if (!items.length) return;
    const last = items[items.length - 1];
    const me = this.tempo.secrets.get()?.user?.name || "";
    const earlier = this.store.get(`conv:${key}`, "");
    const openReqs = this.store.requests().filter((r) => r.conv === key && r.status === "open");
    const built = ai.build(items, me, earlier, this.store.notes(), openReqs);
    const p = this.provider();
    const t = p === "claude" ? await ai.triageClaude(this.claude, built) : null;
    const unknown = () => { for (const it of items) if (it.priority === "pending") this.store.update(it.id, { priority: "unknown" }); };
    const bad = { claude_auth: "claude_auth", claude_limit: "claude_limit" }[t?.error];
    if (bad) { this.setState({ ai: bad }); unknown(); }
    else if (!t || t.error) unknown();
    else {
      if (this.state.ai !== "on") this.setState({ ai: "on" });
      // one summary per conversation: it goes on the newest message; the others just get the priority
      for (const it of items) this.store.update(it.id, it === last ? { summary: t.summary, priority: t.priority, category: t.category } : { priority: t.priority, category: t.category });
      this.store.set(`conv:${key}`, t.summary.slice(0, 500));
      for (const r of t.reminders) this.store.addReminder({ item_id: last.id, ...r });
      // what people asked for → the People page; and asks the new messages show are finished
      for (const q of t.requests) {
        const from = [...items].reverse().find((i) => i.sender.toLowerCase() === q.from.toLowerCase());
        this.store.addRequest({ person: from ? from.sender : q.from, text: q.ask, item_id: (from || last).id, conv: key });
      }
      if (t.done.length) { const d = new Set(t.done.map((x) => x.toLowerCase())); this.store.closeRequests((r) => r.conv === key && d.has(r.text.toLowerCase())); }
      if (t.reminders.length) this.emit("reminders", {});
      // only an urgent conversation gets a second notification, now with the summary
      if (!quiet && t.priority === "high" && !this.store.isMuted(last)) this.emit("escalate", this.triagedEvent(last.id, true));
    }
    for (const it of items) this.emit("item", { id: it.id });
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

  settingsChanged() { this._aiState(); this.emit("status", { ...this.state }); this.retryUnsummarized(); }
}

module.exports = { Engine };
