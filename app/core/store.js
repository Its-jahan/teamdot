// Local data for one person, on their own computer: the events Tempo gave us, read/done state,
// private notes and reminders. Nothing here ever leaves the machine.
"use strict";
const fs = require("fs");
const path = require("path");
const { unrelated } = require("./ai");

const PARK_SECONDS = Number(process.env.TEAMDOT_PARK_SECONDS) || 24 * 3600;
const EMPTY = () => ({ v: 1, nextId: 1, nextRid: 1, items: [], reminders: [], kv: {} });
const MAX_ITEMS = 5000;

class Store {
  constructor(file) {
    this.file = file;
    this.d = EMPTY();
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      if (raw && Array.isArray(raw.items)) this.d = Object.assign(EMPTY(), raw);
    } catch { /* first run or unreadable: start empty */ }
    this.byTempo = new Map(this.d.items.filter((i) => i.tempo_id).map((i) => [i.tempo_id, i]));
    this._t = null;
    // signed out less than a day ago: that person's data is set aside in a separate file (see park)
    this.parkedAt = null;
    try { this.parkedAt = JSON.parse(fs.readFileSync(this.parkFile, "utf8")).at || null; } catch {}
  }
  get parkFile() { return this.file.replace(/\.json$/, "") + ".parked.json"; }

  // writes are batched and atomic (tmp file + rename) so a crash never leaves half a file
  save(now = false) {
    clearTimeout(this._t);
    const write = () => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.d));
      fs.renameSync(tmp, this.file);
    };
    if (now) write(); else this._t = setTimeout(write, 300);
  }
  flush() { if (this._t) { clearTimeout(this._t); this.save(true); } }

  get(k, def = null) { return k in this.d.kv ? this.d.kv[k] : def; }
  set(k, v) { this.d.kv[k] = v; this.save(); }

  // ── items ──
  hasTempo(tempoId) { return this.byTempo.has(String(tempoId)); }
  addItem(f) {
    const now = Date.now() / 1000;
    const it = {
      id: this.d.nextId++, tempo_id: f.tempo_id ? String(f.tempo_id) : "", source: f.source || "other", conv: f.conv || "",
      sender: f.sender || "", place: f.place || "", is_group: !!f.is_group, subject: f.subject || "",
      body: f.body || "", url: f.url || "", created: f.created || now, updated: now,
      summary: f.summary || "", priority: f.priority || "pending", category: f.category || "",
      status: f.resolved ? "done" : "open", read: f.resolved ? 1 : 0, notes: [],
      comment_id: f.comment_id || "", resolved: !!f.resolved,
      // is it aimed at this person: a direct chat, or a group message that names, @mentions or replies to them
      for_me: !!f.for_me, why_me: f.why_me || "", reply_to: f.reply_to || "", tasks: f.tasks || [], meet: f.meet ? 1 : 0,
      // Figma: render of the frame the comment is pinned on (cropped around the pin once downloaded → shot)
      image_url: f.image_url || "", pin: f.pin || null, image_scale: f.image_scale || 1, node_id: f.node_id || "", shot: null,
    };
    this.d.items.push(it);
    if (it.tempo_id) this.byTempo.set(it.tempo_id, it);
    if (this.d.items.length > MAX_ITEMS) this._trim();
    this.save();
    return it;
  }
  _trim() {
    // drop the oldest closed items first, never anything with a live reminder
    const live = new Set(this.d.reminders.filter((r) => r.status === "scheduled" || r.status === "fired").map((r) => r.item_id));
    const sorted = [...this.d.items].sort((a, b) => a.created - b.created);
    const drop = new Set();
    for (const it of sorted) {
      if (this.d.items.length - drop.size <= MAX_ITEMS) break;
      if (it.status === "done" && !live.has(it.id)) drop.add(it.id);
    }
    for (const it of sorted) {
      if (this.d.items.length - drop.size <= MAX_ITEMS) break;
      if (!live.has(it.id)) drop.add(it.id);
    }
    this.d.items = this.d.items.filter((i) => !drop.has(i.id));
    for (const id of drop) for (const [k, v] of this.byTempo) if (v.id === id) this.byTempo.delete(k);
  }
  item(id) { return this.d.items.find((i) => i.id === Number(id)) || null; }
  update(id, f) { const it = this.item(id); if (it) { Object.assign(it, f, { updated: Date.now() / 1000 }); this.save(); } return it; }

  // A chat (Tempo's chat id when there is one) across all days: used for mute and for open requests.
  static chatKey(it) { return it.conv ? `${it.source}:${it.conv}` : `${it.source}:${it.place || ""}:${it.is_group ? "" : it.sender}`; }
  // the person's local calendar day of a message
  static day(ts) { const d = new Date(ts * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
  // One conversation = one chat on one day (one card, one summary). A Figma comment thread stays one conversation.
  static convKey(it) { const k = Store.chatKey(it); return it.source === "figma" ? k : `${k}@${Store.day(it.created)}`; }
  convItems(key) { return this.d.items.filter((i) => Store.convKey(i) === key).sort((a, b) => a.created - b.created); }
  groups() {
    const m = new Map();
    for (const it of this.d.items) { const k = Store.convKey(it); (m.get(k) || m.set(k, []).get(k)).push(it); }
    for (const list of m.values()) list.sort((a, b) => a.created - b.created);
    return m;
  }
  // the conversation's current state, shown as ONE card: its summary, who took part, when, how many messages.
  // ready: it has been summarised (or there is no AI). Until then the card isn't shown at all.
  static convRow(key, all) {
    const open = all.filter((i) => i.status === "open");
    const latest = all[all.length - 1];
    const known = [...all].reverse().find((i) => ["high", "normal", "low"].includes(i.priority));
    const ready = all.some((i) => i.priority !== "pending");
    const s = [...all].reverse().find((i) => i.summary);
    const direct = !latest.is_group || latest.source === "figma";
    const hit = all.find((i) => i.why_me && i.why_me !== "direct");
    const people = [...new Set(all.map((i) => i.sender).filter((x) => x && x !== "Unknown"))];
    return {
      ...Store.row(latest), conv: key, status: open.length ? "open" : "done",
      ready, updating: ready && all.some((i) => i.priority === "pending"),
      priority: known ? known.priority : ready ? (all.find((i) => i.priority !== "pending") || latest).priority : "pending",
      summary: s ? s.summary : "", headline: s?.headline || "", points: (s?.points || []).filter((p) => !unrelated(p)),
      for_me: direct || !!hit || !!s?.ai_for_me,
      why: direct ? "" : hit ? (hit.why_me === "meeting" ? "Team meeting" : hit.why_me === "reply" ? `${hit.sender} replied to you` : `${hit.sender} mentioned you`) : s?.ai_for_me ? s.ai_why || "" : "",
      why_ai: !direct && !hit && !!s?.ai_for_me && !!s.ai_why,
      // Claude found nothing the person needs to do or know (small talk, "ok", thanks): kept in All, not in Open
      // (summaries from before 2.9.4 have no needs_me: low-priority small talk counts as nothing)
      nothing: !!s && (s.needs_me === false || (s.needs_me == null && s.priority === "low" && /chit.?chat|small talk|reaction|greeting|thanks|social/i.test(s.category || ""))),
      people, first: all[0].created, day: Store.day(latest.created),
      tasks: [...new Set([...(s?.tasks || []), ...all.flatMap((i) => i.tasks || [])])].slice(0, 8),
      count: open.length || all.length, total: all.length,
      unread: open.filter((i) => !i.read).length, read: open.some((i) => !i.read) ? 0 : 1,
    };
  }
  rows() { const muted = this.mutedSet(); return [...this.groups()].map(([k, all]) => ({ ...Store.convRow(k, all), muted: muted.has(Store.chatKey(all[0])) })); }
  list(view, q) {
    q = String(q || "").trim().toLowerCase();
    const rows = [];
    for (const r of this.rows()) {
      if (!r.ready) continue; // still waiting for its summary
      if (q && ![r.sender, r.place, r.subject, r.body, r.summary, r.headline, ...r.points, ...r.people].some((s) => String(s || "").toLowerCase().includes(q))) continue;
      const open = r.status === "open";
      if (view === "open" && !(open && r.for_me && !r.nothing)) continue;
      if (view === "urgent" && !(open && r.for_me && !r.nothing && r.priority === "high")) continue;
      if (view === "direct" && !(open && !r.is_group && !r.nothing)) continue;
      if (view === "done" && open) continue;
      if (view === "comments" && !(open && r.source === "figma" && !r.nothing)) continue;
      rows.push(r);
    }
    return rows.sort((a, b) => b.created - a.created).slice(0, 300);
  }
  static row(i) {
    const { notes, ...rest } = i;
    return { ...rest, body: String(i.body).slice(0, 400) };
  }
  counts() {
    const every = [...this.groups()].map(([k, all]) => Store.convRow(k, all));
    const rows = every.filter((r) => r.ready && r.status === "open" && !r.nothing), mine = rows.filter((r) => r.for_me);
    return {
      open: mine.length,
      urgent: mine.filter((r) => r.priority === "high").length,
      direct: rows.filter((r) => !r.is_group).length,
      unread: mine.filter((r) => r.unread && r.priority !== "low").length,
      comments: rows.filter((r) => r.source === "figma").length,
      summarizing: every.filter((r) => !r.ready).length,
      people: new Set(this.requests().filter((r) => r.status === "open").map((r) => r.person)).size,
    };
  }
  // the whole conversation an item belongs to: card + its messages (newest 100) + reminders
  conversation(id) {
    const it = this.item(id); if (!it) return null;
    const key = Store.convKey(it), all = this.convItems(key);
    const ids = new Set(all.map((i) => i.id));
    return {
      ...Store.convRow(key, all), id: all[all.length - 1].id, muted: this.mutedSet().has(Store.chatKey(it)),
      requests: this.requests().filter((r) => r.status === "open" && ids.has(r.item_id)).sort((a, b) => a.created - b.created),
      shot: (() => { const i = all.find((x) => x.shot); return i ? { id: i.id, ...i.shot } : null; })(),
      messages: all.slice(-100).map((i) => ({ id: i.id, sender: i.sender, subject: i.subject, body: i.body, created: i.created, url: i.url, status: i.status })),
      notes: all.flatMap((i) => i.notes || []).sort((a, b) => a.created - b.created),
      reminders: this.d.reminders.filter((r) => ids.has(r.item_id) && (r.status === "scheduled" || r.status === "fired")).sort((a, b) => a.due - b.due),
    };
  }
  setConv(id, patch) {
    const it = this.item(id); if (!it) return;
    const key = Store.convKey(it);
    const now = Date.now() / 1000;
    // when it was marked done (Ask jdot uses it: a task finished here isn't a to-do any more)
    const extra = patch.status === "done" ? { done_at: now } : patch.status === "open" ? { done_at: 0 } : {};
    for (const i of this.convItems(key)) Object.assign(i, patch, extra, { updated: now });
    if (patch.status === "done") { const ids = new Set(this.convItems(key).map((i) => i.id)); this.closeRequests((r) => ids.has(r.item_id)); }
    this.save();
  }

  // ── requests: what each person asked you for (found by the AI), grouped into the People page ──
  requests() { return this.get("requests", []); }
  addRequest({ person, text, item_id, conv }) {
    const list = this.requests();
    if (list.some((r) => r.conv === conv && r.status === "open" && r.text.toLowerCase() === text.toLowerCase())) return null;
    const r = { id: this.get("reqSeq", 0) + 1, person, text, item_id, conv, status: "open", created: Date.now() / 1000, done_at: 0 };
    this.set("reqSeq", r.id); this.set("requests", [...list, r].slice(-2000)); return r;
  }
  setRequest(id, status) {
    const list = this.requests().map((r) => (r.id === Number(id) ? { ...r, status, done_at: status === "done" ? Date.now() / 1000 : 0 } : r));
    this.set("requests", list); return list.find((r) => r.id === Number(id));
  }
  closeRequests(pred) { const now = Date.now() / 1000; let n = 0; this.set("requests", this.requests().map((r) => (r.status === "open" && pred(r) ? (n++, { ...r, status: "done", done_at: now }) : r))); return n; }
  people(me) {
    const m = new Map();
    const add = (name) => { const k = String(name || "").trim(); if (!k || k === "Unknown" || (me && k === me)) return null; if (!m.has(k)) m.set(k, { name: k, open: 0, done: 0, last: 0, messages: 0 }); return m.get(k); };
    for (const it of this.d.items) { const p = add(it.sender); if (p) { p.messages++; p.last = Math.max(p.last, it.created); } }
    for (const r of this.requests()) { const p = add(r.person); if (p) { r.status === "open" ? p.open++ : p.done++; p.last = Math.max(p.last, r.created); } }
    return [...m.values()].sort((a, b) => (b.open > 0) - (a.open > 0) || b.last - a.last);
  }
  person(name) {
    const reqs = this.requests().filter((r) => r.person === name);
    const label = (r) => { const it = this.item(r.item_id); return it ? (it.is_group ? it.place : it.source === "telegram" ? "Direct" : it.place || it.source) : ""; };
    const weekAgo = Date.now() / 1000 - 14 * 86400;
    // without AI there are no extracted requests: show their open messages instead
    const waiting = this.d.items.filter((i) => i.sender === name && i.status === "open").sort((a, b) => b.created - a.created).slice(0, 20)
      .map((i) => ({ id: i.id, text: i.subject || i.body, created: i.created, where: i.is_group ? i.place : i.source === "telegram" ? "Direct" : i.place || i.source, source: i.source }));
    return {
      name,
      open: reqs.filter((r) => r.status === "open").sort((a, b) => b.created - a.created).map((r) => ({ ...r, where: label(r) })),
      done: reqs.filter((r) => r.status === "done" && r.done_at > weekAgo).sort((a, b) => b.done_at - a.done_at).slice(0, 30).map((r) => ({ ...r, where: label(r) })),
      waiting,
    };
  }

  // ── what the person asked jdot to remember (used by the AI), muted conversations, the Ask chat ──
  notes() { return this.get("notes", []); }
  addNote(text) { const n = { id: (this.get("noteSeq", 0) + 1), text: String(text).trim().slice(0, 300), created: Date.now() / 1000 }; this.set("noteSeq", n.id); this.set("notes", [...this.notes(), n].slice(-100)); return n; }
  deleteNote(id) { this.set("notes", this.notes().filter((n) => n.id !== Number(id))); }
  mutedSet() { return new Set(this.get("muted", [])); }
  isMuted(it) { return !!it && this.mutedSet().has(Store.chatKey(it)); }
  setMuted(id, on) {
    const it = this.item(id); if (!it) return;
    const m = this.mutedSet(), k = Store.chatKey(it);
    on ? m.add(k) : m.delete(k);
    this.set("muted", [...m]);
  }
  chat() { return this.get("chat", []); }
  pushChat(entry) { const c = [...this.chat(), { at: Date.now() / 1000, ...entry }].slice(-60); this.set("chat", c); return c.length - 1; }
  updateChat(i, patch) { const c = this.chat(); if (c[i]) { c[i] = { ...c[i], ...patch }; this.set("chat", c); } return c[i]; }

  // ── reminders: scheduled -> fired (ringing until dismissed) -> done | cancelled ──
  addReminder({ item_id, title, kind = "other", due, fire_at, auto = 1, team = 0 }) {
    const r = { id: this.d.nextRid++, item_id: item_id || null, title, kind, due, fire_at: fire_at ?? due, status: "scheduled", auto, created: Date.now() / 1000, ...(team ? { team: 1 } : {}) };
    this.d.reminders.push(r);
    this.save();
    return r;
  }
  reminder(id) { return this.d.reminders.find((r) => r.id === Number(id)) || null; }
  setReminder(id, f) { const r = this.reminder(id); if (r) { Object.assign(r, f); this.save(); } return r; }
  remindersFor(itemId) { return this.d.reminders.filter((r) => r.item_id === Number(itemId) && (r.status === "scheduled" || r.status === "fired")).sort((a, b) => a.due - b.due); }
  upcoming() {
    return this.d.reminders.filter((r) => r.status === "scheduled" || r.status === "fired").sort((a, b) => a.fire_at - b.fire_at)
      .map((r) => { const it = r.item_id ? this.item(r.item_id) : null; return { ...r, sender: it?.sender || "", summary: it?.summary || "" }; });
  }
  due(now) { return this.d.reminders.filter((r) => r.status === "scheduled" && r.fire_at <= now); }

  // signing out or into a different Tempo account must never show the previous person's data
  wipe() { this.d = EMPTY(); this.byTempo = new Map(); this.save(true); this.onWipe?.(); }

  // ── sign-out keeps a person's data for a day: if they sign back in by then, it's all there again ──
  // The data moves out of the live store (nothing is shown, nothing rings while signed out) into a side file.
  park(now = Date.now() / 1000) {
    clearTimeout(this._t);
    if (this.d.items.length || this.d.reminders.length || Object.keys(this.d.kv).length) {
      const tmp = this.parkFile + ".tmp";
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ at: now, account: this.get("account") || "", d: this.d }));
      fs.renameSync(tmp, this.parkFile);
      this.parkedAt = now;
    }
    this.d = EMPTY(); this.byTempo = new Map(); this.save(true);
  }
  // signing in: the same account within the day gets its data back; anyone else (or later) never sees it
  unpark(account, now = Date.now() / 1000, maxAge = PARK_SECONDS) {
    let p = null;
    try { p = JSON.parse(fs.readFileSync(this.parkFile, "utf8")); } catch {}
    if (!p) return false;
    const mine = account && p.account && p.account === account && now - p.at < maxAge && p.d && Array.isArray(p.d.items);
    if (!mine) { this.dropParked(); return false; }
    // anything that arrived since sign-in (normally nothing) is kept on top
    const fresh = this.d; this.d = Object.assign(EMPTY(), p.d);
    for (const it of fresh.items) if (!it.tempo_id || !this.d.items.some((x) => x.tempo_id === it.tempo_id)) this.d.items.push({ ...it, id: this.d.nextId++ });
    this.byTempo = new Map(this.d.items.filter((i) => i.tempo_id).map((i) => [i.tempo_id, i]));
    this.save(true);
    try { fs.unlinkSync(this.parkFile); } catch {}
    this.parkedAt = null;
    return true;
  }
  dropParked() {
    const had = this.parkedAt != null || fs.existsSync(this.parkFile);
    try { fs.unlinkSync(this.parkFile); } catch {}
    this.parkedAt = null;
    // the Figma crops belong to the parked data; only clear them when nobody's data is live
    if (had && !this.d.items.length) this.onWipe?.();
  }
  // a day after sign-out the set-aside data is deleted for good
  expireParked(now = Date.now() / 1000, maxAge = PARK_SECONDS) {
    if (this.parkedAt != null && now - this.parkedAt >= maxAge) { this.dropParked(); return true; }
    return false;
  }
}

module.exports = { Store };
