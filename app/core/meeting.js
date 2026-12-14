"use strict";
// The team's daily meeting: every workday (Monday to Friday) at 17:00 Yerevan time. It concerns everyone:
// each person gets a reminder that rings right at the start, shown in their own time zone, and a Meet link
// posted in any chat is for them too (urgent).
const TEAM = { tz: "Asia/Yerevan", hour: 17, minute: 0, days: [1, 2, 3, 4, 5], title: "Team meeting" };
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function partsIn(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, wd: WD[p.weekday] };
}
// a wall-clock time in a time zone -> epoch ms
function zoned(y, m, d, h, mi, tz) {
  let t = Date.UTC(y, m - 1, d, h, mi);
  for (let i = 0; i < 2; i++) { const p = partsIn(t, tz); t -= Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Date.UTC(y, m - 1, d, h, mi); }
  return t;
}
// the next meeting start (epoch seconds) at or after `fromSec`
function next(fromSec, team = TEAM) {
  for (let k = 0; k < 9; k++) {
    const p = partsIn((fromSec + k * 86400) * 1000, team.tz);
    if (!team.days.includes(p.wd)) continue;
    const t = zoned(p.y, p.m, p.d, team.hour, team.minute, team.tz) / 1000;
    if (t >= fromSec) return t;
  }
  return null;
}
// today's meeting start in Yerevan (seconds), or null on a weekend
function today(nowSec, team = TEAM) {
  const p = partsIn(nowSec * 1000, team.tz);
  return team.days.includes(p.wd) ? zoned(p.y, p.m, p.d, team.hour, team.minute, team.tz) / 1000 : null;
}
// a link counts as the daily team meeting only around its time: on a workday, from 2 hours before until 1 hour after
function isTeamTime(sec, team = TEAM) {
  const t = today(sec, team);
  return t != null && sec >= t - 2 * 3600 && sec <= t + 3600;
}
const MEET = /\bmeet\.google\.com\/[a-z0-9-]{3,}|\b[a-z0-9-]*\.?zoom\.us\/(j|my)\/\S+|\bteams\.microsoft\.com\/l\/meetup-join\//i;
function isMeetLink(text) { return MEET.test(String(text || "")); }

module.exports = { TEAM, next, today, isTeamTime, isMeetLink, partsIn, zoned };
