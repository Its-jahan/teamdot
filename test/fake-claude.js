#!/usr/bin/env node
// Stand-in for Claude Code in tests: auth status/login and `-p` triage. State lives next to this file.
const fs = require("fs"), path = require("path");
const DIR = process.env.FAKE_CLAUDE_DIR || "/tmp/fake-claude";
fs.mkdirSync(DIR, { recursive: true });
const LOGGED = path.join(DIR, "logged-in"), CALLS = path.join(DIR, "calls.log");
const a = process.argv.slice(2);
fs.appendFileSync(CALLS, JSON.stringify(a) + "\n");
if (a[0] === "--version") { console.log("2.1.999 (Claude Code)"); process.exit(0); }
if (a[0] === "auth" && a[1] === "status") {
  const ok = fs.existsSync(LOGGED);
  console.log(JSON.stringify(ok ? { loggedIn: true, authMethod: "claude.ai", email: "jahan@blazing.market", subscriptionType: "pro" } : { loggedIn: false, authMethod: "none" }));
  process.exit(ok ? 0 : 1);
}
if (a[0] === "auth" && a[1] === "login") { setTimeout(() => { fs.writeFileSync(LOGGED, "1"); process.exit(0); }, 1500); return; }
if (a.includes("-p")) {
  let input = ""; process.stdin.on("data", (c) => (input += c)); process.stdin.on("end", () => {
    if (!fs.existsSync(LOGGED)) { console.log(JSON.stringify({ type: "result", is_error: true, result: "Not logged in · Please run /login" })); process.exit(1); }
    if (!a.includes("--no-session-persistence")) { console.log(JSON.stringify({ type: "result", is_error: true, result: "bad flags: session" })); process.exit(1); }
    const need = ["--model", "haiku", "--tools", "", "--max-turns", "1", "--output-format", "json"];
    for (let i = 0; i < need.length; i += 2) if (a[a.indexOf(need[i]) + 1] !== need[i + 1]) { console.log(JSON.stringify({ type: "result", is_error: true, result: "bad flags " + need[i] })); process.exit(1); }
    const sys = fs.readFileSync(a[a.indexOf("--system-prompt-file") + 1], "utf8");
    if (!sys.includes("JSON object")) { console.log(JSON.stringify({ is_error: true, result: "no prompt" })); process.exit(1); }
    const from = (input.match(/From: (.*)/) || [])[1] || "Someone";
    const msg = (input.split("Message:\n")[1] || "").trim();
    const r = { summary: `Claude: ${from} wants ${msg.slice(0, 60)}`, priority: /urgent/i.test(msg) ? "high" : "normal", category: "request", reminders: [] };
    const m = msg.match(/call you in (\d+) seconds/i);
    if (m) { const d = new Date(Date.now() + Number(m[1]) * 1000 + 4 * 3600e3); r.reminders.push({ title: `${from} will call you`, kind: "call", due: d.toISOString().slice(0, 19) + "+04:00", before_minutes: 0 }); }
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "```json\n" + JSON.stringify(r) + "\n```", total_cost_usd: 0.001 }));
  });
  return;
}
console.error("unknown"); process.exit(2);
