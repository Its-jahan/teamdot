// "Ask jdot" end to end with a fake Claude Code: answers with links, proposed actions that only happen on click,
// notes that feed the AI, preferences, mute.
"use strict";
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", DATA = "/tmp/td-ask-data", FC = "/tmp/fake-claude-ask", BIN = "/tmp/fc-bin-ask/claude", SHOTS = path.join(__dirname, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
async function until(fn, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const post = (p, b) => fetch(MOCK + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const rows = (win) => win.$$eval("#list .row", (rs) => rs.map((r) => r.textContent));
const prompts = () => fs.readFileSync(path.join(FC, "prompts.log"), "utf8").trim().split("\n").map(JSON.parse);

(async () => {
  for (const d of [DATA, FC, path.dirname(BIN)]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), BIN); fs.chmodSync(BIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
  fs.mkdirSync(SHOTS, { recursive: true });
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); await sleep(600);
  const app = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"],
    env: { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC } });
  await app.evaluate(({ Notification }) => { global.__notes = []; Notification.isSupported = () => true; const show = Notification.prototype.show; Notification.prototype.show = function () { global.__notes.push(this.title); return show.call(this); }; });
  const win = await app.firstWindow(); await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await until(() => win.isVisible("#login")); await win.click("#l-start"); await until(() => win.isVisible("#app"));

  console.log("Before Claude is connected");
  await win.click("#ask-side");
  ok(await until(async () => (await win.textContent("#ask-log")).includes("uses your own Claude")), "Ask asks you to connect Claude first");
  await win.click('#ask-log button:has-text("Connect Claude")');
  await until(async () => (await win.textContent("#cl-go")) === "Use Claude"); await win.click("#cl-go");
  await until(async () => (await win.textContent("#cl-status")).includes("Connected")); await win.keyboard.press("Escape");

  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 1, type: "private", title: "Mahsa" }, sender: { name: "Mahsa" }, text: "urgent: the 300x250 banner is broken" } });
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 2, type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "can you send me the loops?" } });
  await until(async () => (await rows(win)).filter((t) => t.includes("Claude: ")).length === 2, 15000);

  console.log("Ask a question");
  await win.click("#ask-side"); await win.click("#ask-side");
  ok(await until(async () => (await win.$$("#ask-log .chip-btn")).length === 4), "empty chat shows suggestions");
  await win.fill("#ask-q", "Which conversations are waiting on me?"); await win.keyboard.press("Enter");
  ok(await until(async () => (await win.$$("#ask-log .bubble.bot:not(.typing)")).length === 1), "answer arrives");
  ok(prompts().pop().model === "sonnet", "Ask uses Claude Sonnet, read-only flags (fake checks them)");
  const link = await win.$("#ask-log .conv-link");
  ok(link && (await link.textContent()) === "Mahsa", "the answer links the urgent conversation by name");
  await link.click();
  ok(await until(async () => (await win.textContent("#detail h2")) === "Mahsa"), "the link opens that conversation");
  await win.screenshot({ path: `${SHOTS}/30-ask-answer.png` });

  console.log("Set a reminder (only after a click)");
  await win.fill("#ask-q", "Remind me to send the loops to Ale in an hour"); await win.keyboard.press("Enter");
  ok(await until(async () => (await win.$$("#ask-log .bubble.bot:not(.typing)")).length === 2), "answer arrives");
  const acts = await win.$$eval("#ask-log .bubble.bot:not(.typing):last-child .act", (a) => a.map((x) => x.textContent));
  ok(acts.length === 1 && acts[0].includes("Send the loops to Ale"), "one reminder proposed; the unknown 'run_command' was dropped", JSON.stringify(acts));
  ok((await (await win.evaluate(() => fetch("/api/reminders").then((r) => r.json()))).reminders.length) === 0, "nothing happens before you confirm");
  await win.screenshot({ path: `${SHOTS}/31-ask-action.png` });
  await win.click('#ask-log .bubble.bot:not(.typing):last-child .act button:has-text("Add")');
  ok(await until(async () => (await win.textContent("#rem-count")) === "1"), "clicking Add creates the reminder");
  ok(await until(async () => (await win.textContent("#ask-log .bubble.bot:not(.typing):last-child .act")).includes("✓ Done")), "card shows Done");
  const again = await win.evaluate(() => fetch("/api/ask/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ msg: 3, action: 0 }) }).then((r) => r.status));
  ok(again === 409, "the same action can't be applied twice");

  console.log("Teach jdot something");
  await win.fill("#ask-q", "Ale is my lead"); await win.keyboard.press("Enter");
  await until(async () => (await win.$$("#ask-log .bubble.bot:not(.typing)")).length === 3);
  await win.click('#ask-log .bubble.bot:not(.typing):last-child .act button:has-text("Apply")');
  ok(await until(async () => (await win.evaluate(() => fetch("/api/notes").then((r) => r.json()))).notes.some((n) => n.text.includes("Ale is my lead"))), "note saved");
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 2, type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "and the logo please" } });
  ok(await until(() => prompts().some((p) => p.model === "haiku" && p.sys.includes("Ale is my lead")), 15000), "the note is used when summarising new messages");

  console.log("Change a preference");
  await win.fill("#ask-q", "notify me only about urgent things"); await win.keyboard.press("Enter");
  await until(async () => (await win.$$("#ask-log .bubble.bot:not(.typing)")).length === 4);
  await win.click('#ask-log .bubble.bot:not(.typing):last-child .act button:has-text("Apply")');
  ok(await until(() => win.evaluate(() => JSON.parse(localStorage.getItem("td_prefs")).notify === "urgent")), "notifications set to urgent only");

  console.log("Mute a conversation");
  await win.fill("#ask-q", "mute that chat"); await win.keyboard.press("Enter");
  await until(async () => (await win.$$("#ask-log .bubble.bot:not(.typing)")).length === 5);
  const muteActs = await win.$$eval("#ask-log .bubble.bot:not(.typing):last-child .act", (a) => a.map((x) => x.textContent));
  ok(muteActs.length === 1, "invalid quiet_minutes 99 was dropped", JSON.stringify(muteActs));
  await win.click('#ask-log .bubble.bot:not(.typing):last-child .act button:has-text("Apply")');
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Muted"))), "conversation shows Muted");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  await app.evaluate(() => global.__notes.splice(0));
  const mutedConv = (await win.evaluate(() => fetch("/api/items?view=all").then((r) => r.json()))).items.find((i) => i.muted);
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: mutedConv.conv.split(":")[1].split("@")[0], type: "private", title: mutedConv.place }, sender: { name: mutedConv.sender }, text: "urgent: one more thing" } });
  await sleep(6000);
  ok((await app.evaluate(() => global.__notes.splice(0))).length === 0, "no notification from a muted conversation");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());

  console.log("Text to copy comes in its own block");
  const nBot = (await win.$$("#ask-log .bubble.bot:not(.typing)")).length;
  await win.fill("#ask-q", "برای کارای امروز یه پرامپت بنویس که بدم کلاد"); await win.keyboard.press("Enter");
  ok(await until(async () => (await win.$$("#ask-log .bubble.bot:not(.typing)")).length === nBot + 1 && (await win.$$("#ask-log .copy-block")).length === 1, 15000), "the prompt is in a copy block");
  const blk = await win.evaluate(() => { const b = document.querySelector("#ask-log .copy-block"); return { title: b.querySelector(".copy-title").textContent, text: b.querySelector(".copy-text").textContent, bubble: b.closest(".bubble").querySelector(".bot-text").textContent }; });
  ok(blk.title === "Prompt for Claude" && blk.text.startsWith("You're helping me") && !blk.bubble.includes("You're helping me"), "with its title, and not repeated in the answer");
  ok((await win.getAttribute("#ask-log .bot-text .ln", "dir")) === "auto", "each line of the answer gets its own direction");
  await win.click("#ask-log .copy-block .copy-btn");
  ok(await until(async () => (await win.textContent("#ask-log .copy-btn")).includes("Copied")), "Copy button confirms");
  ok((await app.evaluate(({ clipboard }) => clipboard.readText())) === blk.text, "the full prompt is on the clipboard");
  await sleep(500); await win.screenshot({ path: `${SHOTS}/33-ask-copy.png` });

  console.log("History stays");
  await win.click("#ask-close"); await win.click("#ask-side");
  ok(await until(async () => (await win.$$("#ask-log .bubble")).length >= 12), "chat history is kept");
  await win.click("#open-accounts");
  ok(await until(async () => (await win.textContent("#notes-list")).includes("Ale is my lead")), "notes are listed in Tempo & AI");
  await win.screenshot({ path: `${SHOTS}/32-notes-settings.png` });
  await app.close(); mock.kill();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
