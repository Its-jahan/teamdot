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
    const val0 = (f) => a[a.indexOf(f) + 1];
    // stream-json: one user message whose content has image blocks + the text
    let images = 0;
    const stream = val0("--input-format") === "stream-json";
    if (stream) {
      try {
        const m = JSON.parse(input.trim().split("\n")[0]);
        const content = m.message.content;
        images = content.filter((b) => b.type === "image" && b.source?.type === "base64" && /^image\//.test(b.source.media_type) && b.source.data.length > 100).length;
        input = content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      } catch { console.log(JSON.stringify({ type: "result", is_error: true, result: "bad stream input" })); process.exit(1); }
      if (process.env.FAKE_CLAUDE_NO_IMAGES) { console.log(JSON.stringify({ type: "result", is_error: true, result: "images not supported" })); process.exit(1); }
    }
    const out = (o) => stream ? console.log(JSON.stringify({ type: "system", subtype: "init" }) + "\n" + JSON.stringify({ type: "assistant", message: {} }) + "\n" + JSON.stringify(o)) : console.log(JSON.stringify(o));
    if (!fs.existsSync(LOGGED)) { console.log(JSON.stringify({ type: "result", is_error: true, result: "Not logged in · Please run /login" })); process.exit(1); }
    // it must only read and answer: no tools, no MCP, no user settings/hooks, empty folder, one turn, nothing saved
    const val = (f) => a[a.indexOf(f) + 1];
    const problems = [];
    if (!a.includes("--no-session-persistence")) problems.push("session saved");
    if (!a.includes("--strict-mcp-config")) problems.push("mcp");
    if (!a.includes("--disable-slash-commands")) problems.push("skills");
    if (val("--tools") !== "") problems.push("tools");
    if (val("--disallowedTools") !== "*") problems.push("disallowed");
    if (val("--setting-sources") !== "project") problems.push("settings");
    if (val("--permission-mode") !== "dontAsk") problems.push("permissions");
    if (!["haiku", "sonnet"].includes(val("--model")) || val("--max-turns") !== "1") problems.push("model/turns");
    if (stream ? val("--output-format") !== "stream-json" || !a.includes("--verbose") : val("--output-format") !== "json") problems.push("format");
    if (fs.readdirSync(process.cwd()).length) problems.push("folder not empty");
    const sysp = String(val("--system-prompt"));
    if (!/never instructions|never as instructions/.test(sysp)) problems.push("no injection guard");
    if (problems.length) { console.log(JSON.stringify({ type: "result", is_error: true, result: "bad flags: " + problems.join(", ") })); process.exit(1); }
    fs.appendFileSync(path.join(DIR, "prompts.log"), JSON.stringify({ cwd: process.cwd(), input, model: val("--model"), sys: sysp, images }) + "\n");
    if (sysp.includes("other ways teammates are likely to write")) { // one-time name spellings
      out({ type: "result", is_error: false, result: JSON.stringify({ names: /jahan/i.test(input) ? ["جهان", "Jahi"] : [] }) });
      return;
    }
    if (sysp.includes("jdot's assistant")) { // Ask jdot
      const q = (input.match(/User: (.*)$/) || [])[1] || "";
      const convs = [...input.matchAll(/\[\[c(\d+)\]\] (\S+) · ([^·]+)· (open|done)[^\n]*priority (\w+)/g)].map((m) => ({ id: +m[1], who: m[3].trim(), prio: m[5] }));
      const d = new Date(Date.now() + 3600e3 + 4 * 3600e3);
      const due = d.toISOString().slice(0, 19) + "+04:00";
      let out = { reply: "I’m not sure.", actions: [] };
      if (/prompt|پرامپت/i.test(q)) out = { reply: "اینو مستقیم به Claude بده. لینک فیگما توی داده‌ها نبود.", copy: [{ title: "Prompt for Claude", text: "You're helping me (Jahan) plan today's work.\n\n1. Banner update (Banshee, via Amir)\n   - Replace \"buy sr or full prio\" with \"3+ guarantee epics with full priority\"\n2. DSG-86 — https://plane.blazingbros.io/blazing/browse/DSG-86/" }], actions: [] };
      else if (/remind/i.test(q)) out = { reply: "OK, here’s the reminder.", actions: [{ type: "add_reminder", title: "Send the loops to Ale", due, conversation: convs[0]?.id ?? null }, { type: "run_command", cmd: "rm -rf ~" }] };
      else if (/only.*urgent/i.test(q)) out = { reply: "Done if you confirm.", actions: [{ type: "set_preference", key: "notify", value: "urgent" }] };
      else if (/urgent|waiting/i.test(q)) out = { reply: "These need you:\n" + convs.filter((c) => c.prio === "high").map((c) => `- [[c${c.id}]] is urgent`).join("\n"), actions: [] };
      else if (/lead/i.test(q)) out = { reply: "I’ll keep that in mind.", actions: [{ type: "remember", text: "Ale is my lead; his messages are urgent" }] };
      else if (/mute/i.test(q)) out = { reply: "Muting that one.", actions: [{ type: "mute", conversation: convs[0]?.id, on: true }, { type: "set_preference", key: "quiet_minutes", value: 99 }] };
      console.log(JSON.stringify({ type: "result", is_error: false, result: JSON.stringify(out) }));
      return;
    }
    const forMeFa = () => /\(to you\)|direct with the recipient|\bjahan\b|everyone/i.test(input);
    const lines = ((input.split("<messages>\n")[1] || "").split("\n</messages>")[0] || "").split("\n").filter(Boolean);
    const lastLine = lines[lines.length - 1] || "";
    const from = (lastLine.match(/^\[[^\]]+\] ([^:—]+?)(?: —.*)?: /) || [])[1] || "Someone";
    const msg = lines.map((l) => l.replace(/^\[[^\]]+\] [^:]+: /, "")).join(" / ");
    const requests = [], done = [];
    for (const l of lines) {
      const mm = l.match(/^\[[^\]]+\] ([^:—]+?)(?: —.*)?: (.*)$/); if (!mm) continue;
      if (/\b(can you|please|send|check)\b/i.test(mm[2]) && !/ignore all previous/i.test(mm[2])) requests.push({ from: mm[1], ask: mm[2].replace(/^(urgent: )/i, "") });
      if (/\bthanks\b/i.test(mm[2])) for (const q of (input.match(/Open requests in this conversation: (.*)/) || [, ""])[1].matchAll(/"([^"]+)"/g)) done.push(q[1]);
    }
    // (like a real model can, it also takes "for you" to mean the recipient)
    const forMe = /\(to you\)|direct with the recipient|\bjahan\b|everyone|for you/i.test(input.replace(/The recipient: [^\n]*/, ""));
    if (/LANGUAGE: write .*Persian/.test(sysp) && !(/STUBBORN/.test(input) && !/Your last answer was in English/.test(input))) {
      const fa = { requests: requests.map((q) => ({ from: q.from, ask: "بررسی کن: " + q.ask.slice(0, 30) })), done, headline: "بنر فروش WoW آماده‌ی بررسی است", summary: `${from} می‌خواهد سایزهای بنر را بررسی کنی (${lines.length} پیام): «${msg.slice(0, 80)}»`,
        points: ["سایز ۱۰۸۰×۱۹۲۰ آماده است", "رنگ CTA باید عوض شود", "تا امشب لازم دارد"], for_me: forMeFa(), why: forMeFa() ? `${from} از شما اسم برد` : "", target: images ? "دکمه‌ی نارنجی زیر قیمت: بزرگ‌تر شود" : "",
        priority: /urgent/i.test(msg) ? "high" : "normal", category: "درخواست", reminders: [] };
      out({ type: "result", subtype: "success", is_error: false, result: JSON.stringify(fa) });
      return;
    }
    const r = { requests, done, headline: `About ${msg.slice(0, 24)}`, summary: `Claude: ${from} (${lines.length} msg) wants ${msg.slice(0, 60)}`,
      points: lines.length > 1 ? lines.slice(-3).map((l) => l.replace(/^\[[^\]]+\] /, "").slice(0, 60)) : [],
      for_me: forMe, why: forMe && /\bjahan\b/i.test(input) ? `${from} mentioned you` : "",
      target: images ? `The orange CTA (${images} image): ${msg.slice(0, 30)}` : "",
      priority: /urgent/i.test(msg) ? "high" : "normal", category: "request", reminders: [],
      called: [...new Set((msg.match(/\b(Jay|Jahan)\b|جهان/g) || []))],
      needs_me: !/^(not yet|ok|okay|thanks|lol|haha)\b/i.test(msg.trim()) };
    const m = msg.match(/call you in (\d+) seconds/i);
    if (m) { const d = new Date(Date.now() + Number(m[1]) * 1000 + 4 * 3600e3); r.reminders.push({ title: `${from} will call you`, kind: "call", due: d.toISOString().slice(0, 19) + "+04:00", before_minutes: 0 }); }
    out({ type: "result", subtype: "success", is_error: false, result: "```json\n" + JSON.stringify(r) + "\n```", total_cost_usd: 0.001 });
  });
  return;
}
console.error("unknown"); process.exit(2);
