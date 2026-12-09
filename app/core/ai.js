// Cheap-LLM triage for one person's messages: short summary, priority, and time-bound reminders
// ("I'll call you in an hour", "send it by tonight"). Any OpenAI-compatible API; DeepSeek by default.
"use strict";

const PRIORITIES = new Set(["high", "normal", "low"]);
const KINDS = new Set(["call", "deadline", "meeting", "followup", "other"]);

function prompt(me) {
  return [
    `You help ${me || "the recipient"} triage messages they received at work (Telegram chats, Figma comments, Plane tasks). Reply with ONLY a JSON object:`,
    '{"summary": string, "priority": "high"|"normal"|"low", "category": string, "reminders": [{"title": string, "kind": "call"|"deadline"|"meeting"|"followup"|"other", "due": string, "before_minutes": number}]}',
    "- summary: one or two short sentences in English: who wants what from the recipient.",
    "- category: 1-3 words in English (e.g. design review, task, question, call, chit-chat).",
    "- priority high: needs the recipient soon: a deadline today, a call or meeting soon, a blocker, a direct request marked urgent, money or production problems. low: chit-chat, reactions, automated notices, messages not aimed at the recipient. Otherwise normal.",
    "- reminders: time-bound things the RECIPIENT must not miss that the message states or asks for, e.g. 'I'll call you in an hour' (kind call: the sender will call), 'call me at 6' (call: recipient must call), 'send the task by tonight' (deadline), 'meeting tomorrow 10:00' (meeting).",
    "  title: short, in English, says who/what, e.g. 'Ale will call you' or 'Send task X to Ale'.",
    "  due: ISO 8601 with UTC offset, resolved from the message's received time and timezone given below; vague times: 'tonight' = 21:00, 'end of day' = 18:00, 'tomorrow' without a time = 10:00, 'soon'/'asap' = no reminder.",
    "  before_minutes: when to alert ahead of due (calls 5, meetings 10, deadlines 60). No time stated or nothing actionable -> []. Never invent a time.",
    "- In a group chat, only add reminders when the message is clearly aimed at the recipient (by name or by replying to them).",
  ].join("\n");
}

function parseReminders(raw, now = Date.now() / 1000) {
  const out = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== "object") continue;
    const s = String(r.due || "").trim();
    if (!/([+-]\d{2}:?\d{2}|Z)$/i.test(s)) continue; // must carry an offset
    const t = Date.parse(s);
    if (!Number.isFinite(t)) continue;
    const due = t / 1000;
    if (!(now - 300 <= due && due <= now + 60 * 86400)) continue;
    let before = Number(r.before_minutes); before = Number.isFinite(before) ? Math.max(0, Math.min(Math.round(before), 1440)) : 0;
    const title = String(r.title || "").trim().slice(0, 140);
    const kind = String(r.kind || "other").toLowerCase();
    if (title) out.push({ title, kind: KINDS.has(kind) ? kind : "other", due, fire_at: Math.max(now, due - before * 60) });
  }
  return out.slice(0, 5);
}

function parse(content) {
  const m = String(content || "").trim().match(/\{[\s\S]*\}/);
  if (!m) return null;
  let d; try { d = JSON.parse(m[0]); } catch { return null; }
  const pr = String(d.priority || "normal").toLowerCase();
  return {
    summary: String(d.summary || "").trim(),
    priority: PRIORITIES.has(pr) ? pr : "normal",
    category: String(d.category || "").trim().slice(0, 40),
    reminders: parseReminders(d.reminders),
  };
}

function offsetISO(ts, tz) {
  // e.g. 2026-12-09T17:40+04:00 (Tuesday) in the person's own timezone
  const d = new Date(ts * 1000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "long", hourCycle: "h23" }).formatToParts(d).map((p) => [p.type, p.value]));
  const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  const off = Math.round((local - Math.floor(d.getTime() / 60000) * 60000) / 60000);
  const sign = off >= 0 ? "+" : "-", a = Math.abs(off);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")} (${parts.weekday})`;
}

function messages(it, me) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const user = [
    `Source: ${it.source}`, `From: ${it.sender}`, `Where: ${it.place || "-"} (${it.is_group ? "group chat" : "direct to the recipient"})`,
    it.subject ? `Subject: ${it.subject}` : "", `Received: ${offsetISO(it.created, tz)}, timezone ${tz}`, "", "Message:", String(it.body).slice(0, 6000),
  ].filter((x) => x !== "").join("\n");
  return { system: prompt(me), user };
}

// through the person's own Claude Code (their Claude subscription)
async function triageClaude(claude, it, { me } = {}) {
  const { system, user } = messages(it, me);
  const r = await claude.ask(system + "\nReply with the JSON object only, no other text.", user);
  if (r.error) return { error: r.error === "auth" || r.error === "missing" ? "claude_auth" : r.error === "limit" ? "claude_limit" : "failed" };
  return parse(r.text);
}

async function triage(cfg, it, { me, fetchImpl = fetch } = {}) {
  if (!cfg?.key) return null;
  const { system, user } = messages(it, me);
  const payload = {
    model: cfg.model || "deepseek-flash", temperature: 0.2, max_tokens: 700, response_format: { type: "json_object" },
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  };
  const base = String(cfg.base || "https://api.deepseek.com").replace(/\/+$/, "");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetchImpl(`${base}/chat/completions`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(30000),
      });
      if (r.status === 400 && payload.response_format) { delete payload.response_format; continue; }
      if (r.status === 401 || r.status === 403) return { error: "key" };
      if ([429, 500, 502, 503, 504].includes(r.status)) { await new Promise((s) => setTimeout(s, 1000 * 2 ** attempt)); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      return parse(j.choices?.[0]?.message?.content);
    } catch { await new Promise((s) => setTimeout(s, 1000 * 2 ** attempt)); }
  }
  return null;
}

module.exports = { triage, triageClaude, messages, parse, parseReminders, offsetISO };
