// The always-on part of jdot, running inside the desktop app: keeps pulling this person's events from Tempo,
// triages them, and rings reminders on time. Emits events the UI listens to over the local stream.
"use strict";
const { EventEmitter } = require("events");
const ai = require("./ai");
const { Store } = require("./store");

const sleep = (ms, signal) => new Promise((res) => { const t = setTimeout(res, ms); signal?.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true }); });

class Engine extends EventEmitter {
  constructor({ store, tempo, settings, aiFetch, now, claude, shots }) {
    super();
    this.store = store; this.tempo = tempo; this.settings = settings; // settings.get() -> { ai: {provider, key, base, model} }
    this.claude = claude || null; this.shots = shots || null;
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

  // Is a message aimed at this person? Direct chats and Figma comments always are. In a group: a reply to
  // them, an @mention, or their name (or a name they told jdot they go by) in the text.
  myNames() {
    const u = this.tempo.secrets.get()?.user || {};
    const out = new Set();
    const add = (s) => { s = String(s || "").trim().replace(/^@/, "").toLowerCase(); if (s.length >= 3 && s !== "you") out.add(s); };
    add(u.name); add(String(u.name || "").split(/\s+/)[0]); add(u.telegram);
    for (const n of this.settings.get().prefs?.names || []) add(n);
    return [...out];
  }
  addressed(ev) {
    if (!ev.is_group || ev.source === "figma") return "direct";
    if (ev.reply_to_me) return "reply";
    if (ev.mentions_me) return "mention";
    const names = this.myNames();
    if ((ev.mentions || []).some((m) => names.includes(String(m).replace(/^@/, "").toLowerCase()))) return "mention";
    const text = `${ev.subject || ""} ${ev.body || ""}`;
    const esc = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (names.some((n) => new RegExp(`(^|[^\\p{L}\\p{N}_])@?${esc(n)}($|[^\\p{L}\\p{N}_])`, "iu").test(text))) return "mention";
    return "";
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
    const why = this.addressed(ev);
    const it = this.store.addItem({
      ...ev, for_me: !!why, why_me: why, tasks: ai.findTasks(`${ev.subject || ""} ${ev.body || ""}`, this.planeProjects()),
      summary: ev.summary || "",
      priority: fromTempo ? ev.priority : hasAI ? "pending" : ev.priority || "unknown",
    });
    // the backlog from the first sync is filed quietly: no notifications, already read
    const quiet = initial || this.now() - it.created > 15 * 60;
    if (initial) this.store.update(it.id, { read: 1 });
    const shot = it.image_url ? this.grabShot(it) : null;
    if (hasAI) {
      // with AI the card (and the notification) appears once the conversation is summarised
      this.emit("item", { id: it.id });
      if (shot) shot.finally(() => this.schedule(it, quiet)); else this.schedule(it, quiet);
    } else {
      this.emit("item", { id: it.id, new: !quiet && it.for_me });
      if (!quiet && it.for_me) this.emit("triaged", this.triagedEvent(it.id, !this.store.isMuted(it)));
    }
    return it;
  }
  // Figma: fetch the frame the comment is pinned on and crop around the pin (kept on this computer)
  // Plane projects whose task ids jdot links (config + the ones Claude has seen named)
  planeProjects() { return [...new Set([...(this.settings.get().plane?.projects || []), ...this.store.get("plane_projects", [])].map((p) => String(p).toUpperCase()))]; }
  grabShot(it) {
    if (!this.shots) return null;
    return this.shots.grab(it).then((s) => { if (s) { this.store.update(it.id, { shot: s }); this.emit("item", { id: it.id }); } }).catch(() => {});
  }

  // ── one AI summary per conversation (a chat on one day), once it has gone quiet (saves the person's Claude usage) ──
  convKey(it) { return Store.convKey(it); }
  schedule(it, quiet, { redo } = {}) {
    const key = this.convKey(it), now = Date.now();
    // group chats: when nobody has written for a few minutes (default 5); a direct chat or comment: after a minute
    const mins = it.is_group ? this.settings.get().prefs?.quietMinutes || 5 : 1;
    const quietMs = (this.quietSeconds ?? mins * 60) * 1000, maxMs = (this.maxWaitSeconds ?? 45 * 60) * 1000;
    const c = this.convs.get(key) || { ids: [], first: now, quiet: true, redo: !!redo };
    c.ids.push(it.id); c.quiet = c.quiet && quiet; c.redo = c.redo && !!redo;
    clearTimeout(c.timer);
    // the backlog is summarised straight away; live chats wait until the conversation is over
    const wait = quiet ? 1000 : Math.max(0, Math.min(quietMs, c.first + maxMs - now));
    c.timer = setTimeout(() => { this.convs.delete(key); this.queue.push({ key, ids: c.ids, quiet: c.quiet, redo: c.redo }); this.pump(); }, wait);
    this.convs.set(key, c);
  }
  // after a restart, conversations that were still waiting for a summary are picked up again
  resumePending() {
    for (const it of this.store.d.items) if (it.priority === "pending") this.schedule(it, true);
    if (this.provider() === "claude") { this.resplit(); this.retryUnsummarized(); }
  }
  // jdot 2.8 splits chats into one conversation per day. Open conversations from the last 2 days that have no
  // summary of their own yet are summarised again, once.
  resplit() {
    if (this.store.get("split_v1")) return 0;
    this.store.set("split_v1", true);
    const since = this.now() - 48 * 3600;
    let n = 0;
    for (const [, all] of this.store.groups()) {
      const last = all[all.length - 1];
      if (all.some((i) => i.summary && i.headline) || !all.some((i) => i.status === "open") || last.created < since || all.some((i) => i.priority === "pending")) continue;
      for (const i of all) { this.store.update(i.id, { priority: "pending", summary: "" }); this.schedule(i, true); }
      n++;
    }
    if (n) this.emit("item", { id: 0 });
    return n;
  }
  // After the summary language changes: today's open conversations are summarised again (at most 15, newest first).
  // The cards stay visible, marked as updating, until the new summary is in.
  resummarizeToday() {
    if (this.provider() === "off") return 0;
    const today = Store.day(this.now());
    const groups = [...this.store.groups()].filter(([, all]) => { const l = all[all.length - 1]; return l.source === "figma" || Store.day(l.created) === today; })
      .filter(([, all]) => all.some((i) => i.status === "open") && all.some((i) => i.summary) && !all.some((i) => i.priority === "pending"))
      .sort((a, b) => b[1][b[1].length - 1].created - a[1][a[1].length - 1].created).slice(0, 15);
    for (const [key, all] of groups) {
      this.store.set(`conv:${key}`, "");
      const last = all[all.length - 1];
      this.store.update(last.id, { priority: "pending" });
      for (const i of all) this.schedule(i, true, { redo: true });
    }
    if (groups.length) this.emit("item", { id: 0 });
    return groups.length;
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

  // redo: the same messages summarised again (another language): reminders and requests were already taken from them
  async triage({ key, ids, quiet, redo }) {
    const items = ids.map((id) => this.store.item(id)).filter(Boolean).sort((a, b) => a.created - b.created);
    if (!items.length) return;
    const last = items[items.length - 1];
    const me = this.tempo.secrets.get()?.user?.name || "";
    let earlier = this.store.get(`conv:${key}`, "");
    if (earlier && typeof earlier === "object") earlier = [earlier.headline, earlier.summary, ...(earlier.points || [])].filter(Boolean).join(" · ");
    const chat = Store.chatKey(last);
    const openReqs = this.store.requests().filter((r) => (r.conv === chat || r.conv === key) && r.status === "open");
    const built = ai.build(items, me, earlier, this.store.notes(), openReqs, { lang: this.settings.get().prefs?.summaryLang });
    // Figma: the crops of what the comments point at (newest two)
    const images = this.shots ? items.filter((i) => i.shot).slice(-2).map((i) => this.shots.read(i.id)).filter(Boolean).map((b) => ({ media_type: "image/png", data: b.toString("base64") })) : [];
    const p = this.provider();
    const t = p === "claude" ? await ai.triageClaude(this.claude, built, images) : null;
    const forMeNow = items.some((i) => i.for_me);
    const unknown = () => { for (const it of items) if (it.priority === "pending") this.store.update(it.id, { priority: "unknown" }); };
    const bad = { claude_auth: "claude_auth", claude_limit: "claude_limit" }[t?.error];
    let notify = !quiet && forMeNow;
    if (bad) { this.setState({ ai: bad }); unknown(); }
    else if (!t || t.error) unknown();
    else {
      if (this.state.ai !== "on") this.setState({ ai: "on" });
      // one summary per conversation: it goes on the newest message; the others just get the priority
      const known = this.planeProjects(), learned = t.tasks.map((x) => x.split("-")[0]).filter((p) => !known.includes(p));
      if (learned.length) this.store.set("plane_projects", [...this.store.get("plane_projects", []), ...new Set(learned)].slice(-40));
      const tasks = [...new Set([...t.tasks, ...items.flatMap((i) => i.tasks || []), ...ai.findTasks([t.headline, t.summary, ...t.points].join(" "), this.planeProjects())])].slice(0, 8);
      const sum = { summary: t.summary, headline: t.headline, points: t.points, ai_for_me: t.for_me, ai_why: t.why, target: t.target, tasks };
      for (const it of items) this.store.update(it.id, it === last ? { ...sum, priority: t.priority, category: t.category } : { priority: t.priority, category: t.category });
      this.store.set(`conv:${key}`, { headline: t.headline, summary: t.summary.slice(0, 400), points: t.points });
      if (redo) { t.reminders = []; t.requests = []; t.done = []; }
      for (const r of t.reminders) this.store.addReminder({ item_id: last.id, ...r });
      // what people asked for → the People page; and asks the new messages show are finished
      for (const q0 of t.requests) {
        const q = { ...q0, from: q0.from.replace(/\s*\((to you|reply to [^)]*)\)\s*$/i, "") };
        const from = [...items].reverse().find((i) => i.sender.toLowerCase() === q.from.toLowerCase());
        this.store.addRequest({ person: from ? from.sender : q.from, text: q.ask, item_id: (from || last).id, conv: chat });
      }
      if (t.done.length) { const d = new Set(t.done.map((x) => x.toLowerCase())); this.store.closeRequests((r) => (r.conv === chat || r.conv === key) && d.has(r.text.toLowerCase())); }
      if (t.reminders.length) this.emit("reminders", {});
      notify = !quiet && (forMeNow || t.for_me);
    }
    // the card shows up (or updates) now, with its summary; a notification only when it's aimed at this person
    for (const it of items) if (it !== last) this.emit("item", { id: it.id });
    this.emit("item", { id: last.id, new: !quiet });
    if (notify) this.emit("triaged", this.triagedEvent(last.id, !this.store.isMuted(last)));
  }

  triagedEvent(id, notify) {
    const it = this.store.item(id);
    return { id, priority: it.priority, sender: it.sender, source: it.source, place: it.place, is_group: it.is_group,
      headline: it.headline || "", summary: it.summary || (it.subject || it.body).slice(0, 140), notify };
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
