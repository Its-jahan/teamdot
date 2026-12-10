// Local data for one person, on their own computer: the events Tempo gave us, read/done state,
// private notes and reminders. Nothing here ever leaves the machine.
"use strict";
const fs = require("fs");
const path = require("path");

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
  }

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

  // One conversation = one chat (or Figma file / Plane task). Tempo's chat id when there is one.
  static convKey(it) { return it.conv ? `${it.source}:${it.conv}` : `${it.source}:${it.place || ""}:${it.is_group ? "" : it.sender}`; }
  convItems(key) { return this.d.items.filter((i) => Store.convKey(i) === key).sort((a, b) => a.created - b.created); }
  groups() {
    const m = new Map();
    for (const it of this.d.items) { const k = Store.convKey(it); (m.get(k) || m.set(k, []).get(k)).push(it); }
    for (const list of m.values()) list.sort((a, b) => a.created - b.created);
    return m;
  }
  // the conversation's current state, shown as ONE card: latest message, its summary, how many messages
  static convRow(key, all) {
    const open = all.filter((i) => i.status === "open");
    const latest = all[all.length - 1];
    const known = [...all].reverse().find((i) => ["high", "normal", "low"].includes(i.priority));
    const pend = all.some((i) => i.status === "open" && i.priority === "pending");
    const summarised = [...all].reverse().find((i) => i.summary);
    return {
      ...Store.row(latest), conv: key, status: open.length ? "open" : "done",
      priority: pend && (!known || known.created < latest.created) ? "pending" : known ? known.priority : latest.priority,
      summary: summarised ? summarised.summary : "",
      count: open.length || all.length, total: all.length,
      unread: open.filter((i) => !i.read).length, read: open.some((i) => !i.read) ? 0 : 1,
    };
  }
  list(view, q) {
    q = String(q || "").trim().toLowerCase();
    let rows = [];
    const muted = this.mutedSet();
    for (const [key, all] of this.groups()) {
      if (q && !all.some((i) => [i.sender, i.place, i.subject, i.body, i.summary].some((s) => String(s || "").toLowerCase().includes(q)))) continue;
      const r = { ...Store.convRow(key, all), muted: muted.has(key) };
      if (view === "open" && r.status !== "open") continue;
      if (view === "urgent" && !(r.status === "open" && r.priority === "high")) continue;
      if (view === "direct" && !(r.status === "open" && !r.is_group)) continue;
      if (view === "done" && r.status !== "done") continue;
      if (view === "comments" && !(r.status === "open" && r.source === "figma")) continue;
      rows.push(r);
    }
    return rows.sort((a, b) => b.created - a.created).slice(0, 300);
  }
  static row(i) {
    const { notes, ...rest } = i;
    return { ...rest, body: String(i.body).slice(0, 400) };
  }
  counts() {
    const rows = [...this.groups()].map(([k, all]) => Store.convRow(k, all)).filter((r) => r.status === "open");
    return {
      open: rows.length,
      urgent: rows.filter((r) => r.priority === "high").length,
      direct: rows.filter((r) => !r.is_group).length,
      unread: rows.filter((r) => r.unread && r.priority !== "low").length,
      comments: rows.filter((r) => r.source === "figma").length,
      people: new Set(this.requests().filter((r) => r.status === "open").map((r) => r.person)).size,
    };
  }
  // the whole conversation an item belongs to: card + its messages (newest 100) + reminders
  conversation(id) {
    const it = this.item(id); if (!it) return null;
    const key = Store.convKey(it), all = this.convItems(key);
    const ids = new Set(all.map((i) => i.id));
    return {
      ...Store.convRow(key, all), id: all[all.length - 1].id, muted: this.mutedSet().has(key),
      messages: all.slice(-100).map((i) => ({ id: i.id, sender: i.sender, subject: i.subject, body: i.body, created: i.created, url: i.url, status: i.status })),
      notes: all.flatMap((i) => i.notes || []).sort((a, b) => a.created - b.created),
      reminders: this.d.reminders.filter((r) => ids.has(r.item_id) && (r.status === "scheduled" || r.status === "fired")).sort((a, b) => a.due - b.due),
    };
  }
  setConv(id, patch) {
    const it = this.item(id); if (!it) return;
    const key = Store.convKey(it);
    for (const i of this.convItems(key)) Object.assign(i, patch, { updated: Date.now() / 1000 });
    if (patch.status === "done") this.closeRequests((r) => r.conv === key);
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
  isMuted(it) { return !!it && this.mutedSet().has(Store.convKey(it)); }
  setMuted(id, on) {
    const it = this.item(id); if (!it) return;
    const m = this.mutedSet(), k = Store.convKey(it);
    on ? m.add(k) : m.delete(k);
    this.set("muted", [...m]);
  }
  chat() { return this.get("chat", []); }
  pushChat(entry) { const c = [...this.chat(), { at: Date.now() / 1000, ...entry }].slice(-60); this.set("chat", c); return c.length - 1; }
  updateChat(i, patch) { const c = this.chat(); if (c[i]) { c[i] = { ...c[i], ...patch }; this.set("chat", c); } return c[i]; }

  // ── reminders: scheduled -> fired (ringing until dismissed) -> done | cancelled ──
  addReminder({ item_id, title, kind = "other", due, fire_at, auto = 1 }) {
    const r = { id: this.d.nextRid++, item_id: item_id || null, title, kind, due, fire_at: fire_at ?? due, status: "scheduled", auto, created: Date.now() / 1000 };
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
  wipe() { this.d = EMPTY(); this.byTempo = new Map(); this.save(true); }
}

module.exports = { Store };
