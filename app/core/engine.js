// The always-on part of jdot, running inside the desktop app: keeps pulling this person's events from Tempo,
// triages them, and rings reminders on time. Emits events the UI listens to over the local stream.
"use strict";
const { EventEmitter } = require("events");
const ai = require("./ai");
const meeting = require("./meeting");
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
      try { this.ensureNames(); } catch {}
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
          this.store.park(this.now());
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
  // ── the names people use for this person in group chats, filled in by jdot itself ──
  // From the Tempo account (name, email, Telegram handle), one question to the person's own Claude about other
  // spellings (e.g. Persian script), and the names Claude sees others use for them in chats. The person can remove
  // any of them (a removed name never comes back) or add their own.
  names() { return this.store.get("my_names", []); }
  addName(n, source) {
    n = String(n || "").trim().replace(/\s+/g, " ").slice(0, 40);
    const k = n.replace(/^@/, "").toLowerCase();
    if (k.length < 3 || k === "you" || /^\d+$/.test(k)) return false;
    if (this.store.get("names_blocked", []).includes(k)) return false;
    const list = this.names();
    if (list.some((x) => x.name.replace(/^@/, "").toLowerCase() === k)) return false;
    this.store.set("my_names", [...list, { name: n, source, at: this.now() }].slice(-30));
    this.emit("names", {});
    return true;
  }
  removeName(n) {
    const k = String(n || "").replace(/^@/, "").trim().toLowerCase();
    this.store.set("my_names", this.names().filter((x) => x.name.replace(/^@/, "").toLowerCase() !== k));
    this.store.set("names_blocked", [...new Set([...this.store.get("names_blocked", []), k])].slice(-100));
    this.emit("names", {});
  }
  // runs every sync round; each part only does something once per account
  ensureNames() {
    const u = this.tempo.secrets.get()?.user;
    if (!u) return;
    const who = u.email || u.name || "";
    if (this.store.get("names_seeded") !== who) {
      this.store.set("names_seeded", who);
      const name = String(u.name || "").trim();
      if (name && name !== "You") { this.addName(name, "tempo"); const first = name.split(/\s+/)[0]; if (first !== name) this.addName(first, "tempo"); }
      const local = String(u.email || "").split("@")[0];
      if (local) for (const part of local.split(/[._-]+/)) if (/^[a-z]{3,}$/i.test(part)) this.addName(part.charAt(0).toUpperCase() + part.slice(1), "tempo");
      if (u.telegram) this.addName("@" + String(u.telegram).replace(/^@/, ""), "tempo");
    }
    for (const x of this.settings.get().prefs?.names || []) this.addName(x, "you"); // names typed in older versions
    if (this.provider() === "claude" && this.store.get("names_guessed") !== who && !this._guessing) this.guessNames(u, who);
  }
  // one small question to the person's own Claude: only their own name and email go in, nobody else's messages
  async guessNames(u, who) {
    this._guessing = true;
    try {
      const r = await this.claude.ask(ai.NAMES_PROMPT, `Name: ${u.name || ""}\nEmail: ${u.email || ""}`, { model: "haiku" });
      if (r.error) return;
      this.store.set("names_guessed", who);
      const m = String(r.text || "").match(/\{[\s\S]*\}/);
      let d = null; try { d = m && JSON.parse(m[0]); } catch {}
      for (const n of (Array.isArray(d?.names) ? d.names : []).slice(0, 6)) this.addName(n, "claude");
    } finally { this._guessing = false; }
  }
  myNames() {
    const out = new Set();
    for (const x of this.names()) out.add(x.name.replace(/^@/, "").toLowerCase());
    for (const n of this.settings.get().prefs?.names || []) { const k = String(n).replace(/^@/, "").trim().toLowerCase(); if (k.length >= 3) out.add(k); }
    const blocked = this.store.get("names_blocked", []);
    // before the list is filled in, the Tempo name still counts
    const u = this.tempo.secrets.get()?.user || {};
    for (const n of [u.name, String(u.name || "").split(/\s+/)[0], u.telegram]) { const k = String(n || "").replace(/^@/, "").trim().toLowerCase(); if (k.length >= 3 && k !== "you" && !blocked.includes(k)) out.add(k); }
    return [...out].filter((k) => !blocked.includes(k));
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
    // the daily team meeting's link is for everyone, whoever it was sent to; any other meeting link is only
    // for the people it's sent to (a Meet link at 22:37 for Mahsa and Amir doesn't invite this person)
    const meet = meeting.isMeetLink(`${ev.subject || ""} ${ev.body || ""}`) && meeting.isTeamTime(ev.created || this.now());
    const why = this.addressed(ev) || (meet ? "meeting" : "");
    const it = this.store.addItem({
      ...ev, for_me: !!why, why_me: why, meet: meet ? 1 : 0, tasks: ai.findTasks(`${ev.subject || ""} ${ev.body || ""}`, this.planeProjects()),
      summary: ev.summary || "",
      priority: fromTempo ? (meet ? "high" : ev.priority) : hasAI ? "pending" : meet ? "high" : ev.priority || "unknown",
    });
    if (meet) this.linkTeamMeeting(it.id);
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
    if (this.provider() === "claude") {
      this.resplit(); this.retryUnsummarized();
      // today's summaries that came out in the other language are written again, once after this update
      if (!this.store.get("lang_fix_v1")) { this.store.set("lang_fix_v1", true); this.resummarizeToday({ onlyWrongLanguage: true }); }
    }
    // 2.10.1: meeting links outside the team-meeting time were taken as everyone's: undo that and summarise those chats again
    if (!this.store.get("meet_fix_v1")) {
      this.store.set("meet_fix_v1", true);
      const keys = new Set();
      for (const it of this.store.d.items) if (it.meet && !meeting.isTeamTime(it.created)) {
        this.store.update(it.id, { meet: 0, ...(it.why_me === "meeting" ? { why_me: "", for_me: false } : {}) });
        keys.add(this.convKey(it));
      }
      if (keys.size && this.provider() === "claude") for (const [key, all] of this.store.groups()) {
        if (!keys.has(key) || !all.some((i) => i.summary) || all.some((i) => i.priority === "pending")) continue;
        this.store.set(`conv:${key}`, "");
        this.store.update(all[all.length - 1].id, { priority: "pending" });
        for (const i of all) this.schedule(i, true, { redo: true });
      }
      if (keys.size) this.emit("item", { id: 0 });
    }
    // 2.9.5: group chats Claude took as "for you" although they only @mention other people are corrected, no Claude call
    if (!this.store.get("others_fix_v1")) {
      this.store.set("others_fix_v1", true);
      const names = this.myNames();
      for (const [, all] of this.store.groups()) {
        const s = [...all].reverse().find((i) => i.summary);
        if (!s || !s.ai_for_me || !all[0].is_group || all.some((i) => i.for_me)) continue;
        if (all.some((i) => /\b(everyone|everybody|all of you|guys|team)\b|همه|بچه‌ها|بچه ها/i.test(`${i.subject} ${i.body}`))) continue;
        if (all.some((i) => ai.othersOnly(i, names))) this.store.update(s.id, { ai_for_me: false, ai_why: "" });
      }
    }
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
  resummarizeToday({ onlyWrongLanguage } = {}) {
    if (this.provider() === "off") return 0;
    const fa = this.settings.get().prefs?.summaryLang === "fa";
    const wrong = (all) => { const x = [...all].reverse().find((i) => i.summary); return !!x && (fa ? !/[\u0600-\u06FF]/.test(`${x.headline} ${x.summary}`) : /[\u0600-\u06FF]/.test(`${x.headline} ${x.summary}`)); };
    const today = Store.day(this.now());
    const groups = [...this.store.groups()].filter(([, all]) => { const l = all[all.length - 1]; return l.source === "figma" || Store.day(l.created) === today; })
      .filter(([, all]) => all.some((i) => i.status === "open") && all.some((i) => i.summary) && !all.some((i) => i.priority === "pending") && (!onlyWrongLanguage || wrong(all)))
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
    const built = ai.build(items, me, earlier, this.store.notes(), openReqs, { lang: this.settings.get().prefs?.summaryLang, names: this.myNames() });
    // Figma: the crops of what the comments point at (newest two)
    const images = this.shots ? items.filter((i) => i.shot).slice(-2).map((i) => this.shots.read(i.id)).filter(Boolean).map((b) => ({ media_type: "image/png", data: b.toString("base64") })) : [];
    const p = this.provider();
    let t = p === "claude" ? await ai.triageClaude(this.claude, built, images) : null;
    // Persian summaries asked for, English came back: ask once more, saying so plainly
    if (t && this.settings.get().prefs?.summaryLang === "fa" && ai.notPersian(t)) {
      const again = await ai.triageClaude(this.claude, { system: built.system, user: built.user + "\n\nYour last answer was in English. Answer again with every text field in Persian (Farsi)." }, images);
      if (again && !again.error && !ai.notPersian(again)) t = again;
    }
    const forMeNow = items.some((i) => i.for_me);
    const unknown = () => { for (const it of items) if (it.priority === "pending") this.store.update(it.id, { priority: "unknown" }); };
    const bad = { claude_auth: "claude_auth", claude_limit: "claude_limit" }[t?.error];
    let notify = !quiet && forMeNow;
    if (bad) { this.setState({ ai: bad }); unknown(); }
    else if (!t || t.error) unknown();
    else {
      if (this.state.ai !== "on") this.setState({ ai: "on" });
      // a group chat where the only addressed messages @mention other people is not for this person, whatever
      // Claude thought ("@Siavash @Mahsa, DSG-86 is yours"), unless someone asks everyone
      if (last.is_group && t.for_me && !items.some((i) => i.for_me) && !this.store.convItems(key).some((i) => i.for_me)) {
        const names = this.myNames();
        const everyone = items.some((i) => /\b(everyone|everybody|all of you|guys|team)\b|همه|بچه‌ها|بچه ها/i.test(`${i.subject} ${i.body}`));
        if (!everyone && items.some((i) => ai.othersOnly(i, names))) { t.for_me = false; t.why = ""; }
      }
      // in a group that isn't for this person, nothing becomes their request or reminder
      if (last.is_group && !t.for_me && !items.some((i) => i.for_me)) { t.requests = []; t.reminders = []; }
      // the team meeting is everyone's and urgent until it's over; its alarm is the daily team reminder, not a second one
      const meetNow = (items.some((i) => i.meet) || this.store.convItems(key).some((i) => i.meet)) && this.now() < (meeting.today(this.now()) || 0) + 3600;
      if (meetNow) {
        t.for_me = true; t.needs_me = true; t.priority = "high"; t.why = t.why || "Team meeting";
        const team = meeting.today(this.now()) || meeting.next(this.now());
        t.reminders = t.reminders.filter((r) => !(r.kind === "meeting" && Math.abs(r.due - team) <= 3600));
      }

      // one summary per conversation: it goes on the newest message; the others just get the priority
      const known = this.planeProjects(), learned = t.tasks.map((x) => x.split("-")[0]).filter((p) => !known.includes(p));
      if (learned.length) this.store.set("plane_projects", [...this.store.get("plane_projects", []), ...new Set(learned)].slice(-40));
      const tasks = [...new Set([...t.tasks, ...items.flatMap((i) => i.tasks || []), ...ai.findTasks([t.headline, t.summary, ...t.points].join(" "), this.planeProjects())])].slice(0, 8);
      const sum = { summary: t.summary, headline: t.headline, points: t.points, ai_for_me: t.for_me, needs_me: t.needs_me, ai_why: t.why, target: t.target, tasks };
      for (const it of items) this.store.update(it.id, it === last ? { ...sum, priority: t.priority, category: t.category } : { priority: t.priority, category: t.category });
      this.store.set(`conv:${key}`, { headline: t.headline, summary: t.summary.slice(0, 400), points: t.points });
      if (redo) { t.reminders = []; t.requests = []; t.done = []; }
      // names the messages used for this person (only if really written in them, and not someone in the chat)
      const text = items.map((i) => `${i.subject} ${i.body}`).join(" ").toLowerCase(), senders = new Set(items.map((i) => i.sender.toLowerCase()));
      for (const n of t.called) if (text.includes(n.toLowerCase()) && !senders.has(n.toLowerCase()) && ![...senders].some((x) => x.split(/\s+/)[0] === n.toLowerCase())) this.addName(n, "chat");
      for (const r of t.reminders) this.store.addReminder({ item_id: last.id, ...r });
      // what people asked for → the People page; and asks the new messages show are finished
      for (const q0 of t.requests) {
        const q = { ...q0, from: q0.from.replace(/\s*\((to you|reply to [^)]*)\)\s*$/i, "") };
        const from = [...items].reverse().find((i) => i.sender.toLowerCase() === q.from.toLowerCase());
        this.store.addRequest({ person: from ? from.sender : q.from, text: q.ask, item_id: (from || last).id, conv: chat });
      }
      if (t.done.length) { const d = new Set(t.done.map((x) => x.toLowerCase())); this.store.closeRequests((r) => (r.conv === chat || r.conv === key) && d.has(r.text.toLowerCase())); }
      if (t.reminders.length) this.emit("reminders", {});
      // nothing needed (small talk, "ok", thanks): no notification, and it stays out of Open
      notify = !quiet && t.needs_me && (forMeNow || t.for_me);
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
  // the daily team meeting (workdays 17:00 Yerevan): one reminder per meeting that rings right at the start
  ensureTeamMeeting() {
    if (process.env.TEAMDOT_NO_TEAM_MEETING) return;
    const due = meeting.next(this.now() - 10 * 60);
    if (!due) return;
    const made = this.store.get("team_meetings", []);
    if (made.includes(due)) return;
    // the conversation with today's Meet link, if it came already, so the alarm can open it
    const link = [...this.store.d.items].reverse().find((i) => i.meet && Math.abs(i.created - due) < 12 * 3600);
    this.store.addReminder({ item_id: link ? link.id : null, title: meeting.TEAM.title, kind: "meeting", due, fire_at: due, team: 1 });
    this.store.set("team_meetings", [...made, due].slice(-20));
    this.emit("reminders", {});
  }
  // a Meet link arrived: today's team reminder opens that conversation
  linkTeamMeeting(itemId) {
    // the meeting this link is for: one that's on now or starts within 12 hours
    const now = this.now();
    const r = this.store.d.reminders.filter((x) => x.team && (x.status === "scheduled" || x.status === "fired") && x.due > now - 3600 && x.due < now + 12 * 3600).sort((a, b) => a.due - b.due)[0];
    if (r && !r.item_id) { this.store.setReminder(r.id, { item_id: itemId }); this.emit("reminders", {}); }
  }
  checkReminders() {
    try { this.store.expireParked(this.now()); } catch {}
    if (!this.tempo.signedIn) return;
    try { this.ensureTeamMeeting(); } catch {}
    for (const r of this.store.due(this.now())) {
      this.store.setReminder(r.id, { status: "fired" });
      this.emit("reminder", this.reminderEvent(r.id));
    }
  }
  reminderEvent(rid) {
    const r = this.store.reminder(rid) || {};
    const it = r.item_id ? this.store.item(r.item_id) : null;
    return { id: rid, item_id: r.item_id, title: r.title, kind: r.kind, team: !!r.team, due: r.due, sender: it?.sender || "", summary: it?.summary || "", item_created: it?.created || null };
  }
  firedReminders() { return this.store.upcoming().filter((r) => r.status === "fired").map((r) => this.reminderEvent(r.id)); }

  settingsChanged() { this._aiState(); this.emit("status", { ...this.state }); this.retryUnsummarized(); try { this.ensureNames(); } catch {} }
}

module.exports = { Engine };
