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
      status: "open", read: 0, notes: [],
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

  list(view, q) {
    q = String(q || "").trim().toLowerCase();
    let rows = this.d.items;
    if (view === "open") rows = rows.filter((i) => i.status === "open");
    else if (view === "urgent") rows = rows.filter((i) => i.status === "open" && i.priority === "high");
    else if (view === "direct") rows = rows.filter((i) => i.status === "open" && !i.is_group);
    else if (view === "done") rows = rows.filter((i) => i.status === "done");
    if (q) rows = rows.filter((i) => [i.sender, i.place, i.subject, i.body, i.summary].some((s) => String(s || "").toLowerCase().includes(q)));
    return [...rows].sort((a, b) => b.created - a.created).slice(0, 300).map(Store.row);
  }
  static row(i) {
    const { notes, ...rest } = i;
    return { ...rest, body: String(i.body).slice(0, 400) };
  }
  counts() {
    const open = this.d.items.filter((i) => i.status === "open");
    return {
      open: open.length,
      urgent: open.filter((i) => i.priority === "high").length,
      direct: open.filter((i) => !i.is_group).length,
      unread: open.filter((i) => !i.read && i.priority !== "low").length,
    };
  }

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
