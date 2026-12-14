// The daily team meeting: workdays 17:00 Yerevan, one reminder per meeting that rings right at the start,
// shown in each person's own time zone; a Meet link in any chat is for everyone and urgent.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const meeting = require("../app/core/meeting");
const { Store } = require("../app/core/store");
const { Engine } = require("../app/core/engine");
let pass = 0, fail = 0;
const ok = (c, name) => { c ? pass++ : fail++; console.log(`  ${c ? "✓" : "✗"} ${name}`); };
const at = (iso) => Date.parse(iso) / 1000;
const iso = (s) => new Date(s * 1000).toISOString();

// times
ok(iso(meeting.next(at("2026-12-14T12:52:00Z"))) === "2026-12-14T13:00:00.000Z", "Monday 16:52 Yerevan → today 17:00 Yerevan (13:00 UTC)");
ok(iso(meeting.next(at("2026-12-14T13:10:00Z"))) === "2026-12-15T13:00:00.000Z", "after the meeting → tomorrow 17:00");
ok(iso(meeting.next(at("2026-12-18T14:00:00Z"))) === "2026-12-21T13:00:00.000Z", "Friday evening → Monday (no Saturday or Sunday meeting)");
ok(iso(meeting.next(at("2026-12-19T09:00:00Z"))) === "2026-12-21T13:00:00.000Z", "Saturday → Monday");
ok(iso(meeting.next(at("2026-12-20T19:30:00Z"))) === "2026-12-21T13:00:00.000Z", "Sunday 23:30 Yerevan → Monday 17:00");
ok(meeting.today(at("2026-12-19T09:00:00Z")) === null, "no meeting today on Saturday");
const local = (tz) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(meeting.next(at("2026-12-14T08:00:00Z")) * 1000));
ok(local("Asia/Tehran") === "16:30" && local("Europe/Berlin") === "14:00" && local("Asia/Yerevan") === "17:00", `same moment in each person's own time (Tehran ${local("Asia/Tehran")}, Berlin ${local("Europe/Berlin")})`);
ok(meeting.isMeetLink("link: https://meet.google.com/abc-defg-hij") && meeting.isMeetLink("https://us02web.zoom.us/j/123456") && !meeting.isMeetLink("let's meet at 5"), "Meet / Zoom links are recognised, the word 'meet' is not");

// engine
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jdot-meet-"));
let now = at("2026-12-14T12:40:00Z"); // Monday 16:40 Yerevan
const store = new Store(path.join(dir, "store.json"));
const settings = { get: () => ({ ai: { provider: "off" }, prefs: {} }) };
const eng = new Engine({ store, tempo: { signedIn: true }, settings, now: () => now });
eng.myNames = () => ["jahan"];
eng.ensureTeamMeeting();
let team = store.d.reminders.filter((r) => r.team);
ok(team.length === 1 && team[0].due === at("2026-12-14T13:00:00Z") && team[0].fire_at === team[0].due && team[0].kind === "meeting", "one team reminder, ringing right at 17:00 Yerevan");
eng.ensureTeamMeeting(); eng.ensureTeamMeeting();
ok(store.d.reminders.filter((r) => r.team).length === 1, "no duplicates on later checks");
const it = eng.ingest({ source: "telegram", conv: "tg:bb", is_group: true, place: "BB Design", sender: "Amir Baghian", body: "@bymoras https://meet.google.com/abc-defg-hij", mentions: ["bymoras"], created: now });
ok(it.for_me && it.why_me === "meeting" && it.priority === "high", "a Meet link sent to someone else is still for me, and urgent");
ok(store.d.reminders.find((r) => r.team).item_id === it.id, "the team reminder opens the conversation with the link");
const row = store.d.items.length && Store.convRow ? Store.convRow("tg:bb", [store.item(it.id)]) : null;
ok(row && row.why === "Team meeting" && row.for_me, "the card says 'Team meeting'");
now = at("2026-12-14T13:00:05Z"); eng.checkReminders();
ok(store.d.reminders.find((r) => r.team).status === "fired", "it rings at 17:00");
now = at("2026-12-14T13:20:00Z"); eng.ensureTeamMeeting();
const next = store.d.reminders.filter((r) => r.team).map((r) => iso(r.due));
ok(next.includes("2026-12-15T13:00:00.000Z"), "after the meeting, tomorrow's reminder is set");
now = at("2026-12-18T14:00:00Z"); eng.ensureTeamMeeting();
ok(store.d.reminders.filter((r) => r.team).map((r) => iso(r.due)).includes("2026-12-21T13:00:00.000Z"), "Friday evening: next one is Monday");
process.env.TEAMDOT_NO_TEAM_MEETING = "1"; const before = store.d.reminders.length; now = at("2026-12-22T09:00:00Z"); eng.ensureTeamMeeting();
ok(store.d.reminders.length === before, "can be turned off for tests");
// with Claude: whatever it says, the meeting conversation is mine, urgent, and gets no second meeting alarm
(async () => {
  delete process.env.TEAMDOT_NO_TEAM_MEETING;
  const st2 = new Store(path.join(dir, "store2.json"));
  let t2 = at("2026-12-15T10:00:00Z"); // Tuesday 14:00 Yerevan
  const reply = { headline: "Meet link for bymoras", summary: "Amir sent a Meet link to bymoras.", points: ["The Meet link is for @bymoras, not related to Jahan."], for_me: false, needs_me: false, why: "", priority: "low", category: "link",
    reminders: [{ title: "Team meeting", kind: "meeting", due: "2026-12-15T17:00:00+04:00", before_minutes: 10 }], requests: [], done: [], tasks: [], called: [] };
  const claude = { ask: async () => ({ text: JSON.stringify(reply) }) };
  const e2 = new Engine({ store: st2, tempo: { signedIn: true, secrets: { get: () => ({ user: { name: "Jahan" } }) } }, settings: { get: () => ({ ai: { provider: "claude" }, prefs: {} }) }, now: () => t2, claude });
  e2.myNames = () => ["jahan"]; e2.schedule = () => {};
  e2.ensureTeamMeeting();
  const m = e2.ingest({ source: "telegram", conv: "tg:bb", is_group: true, place: "BB Design", sender: "Amir Baghian", body: "@bymoras https://meet.google.com/abc-defg-hij", mentions: ["bymoras"], created: t2 });
  await e2.triage({ key: e2.convKey(m), ids: [m.id], quiet: false });
  const x = st2.item(m.id);
  ok(x.priority === "high" && x.ai_for_me === true && x.needs_me === true, "after Claude: urgent and for me, even though Claude said it wasn't");
  ok(st2.d.reminders.filter((r) => r.kind === "meeting").length === 1, "no second meeting alarm from Claude's reminder");
  const r2 = Store.convRow("k", [x]);
  ok(r2.points.length === 0, "the 'not related to Jahan' point is not shown");
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
