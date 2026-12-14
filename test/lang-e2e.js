// Language toggles: summaries in Persian with the app in English, then the app in Persian (right to left).
"use strict";
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", DATA = "/tmp/td-lang-data", FC = "/tmp/fake-claude-lang", BIN = "/tmp/fc-bin-lang/claude", SHOTS = path.join(__dirname, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
async function until(fn, ms = 12000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const post = (p, b) => fetch(MOCK + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const push = (event) => post("/mock/push", { user: "jahan", event });
const rows = (win) => win.$$eval("#list .row", (rs) => rs.map((r) => r.textContent));
const FA = /[؀-ۿ]/;

(async () => {
  for (const d of [DATA, FC, path.dirname(BIN)]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), BIN); fs.chmodSync(BIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
  fs.mkdirSync(SHOTS, { recursive: true });
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); await sleep(600);
  const app = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"],
    env: { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC } });
  const win = await app.firstWindow(); await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await until(() => win.isVisible("#login")); await win.click("#l-start"); await until(() => win.isVisible("#app"));
  await win.click("#open-accounts"); await until(async () => (await win.textContent("#cl-go")) === "Use Claude"); await win.click("#cl-go");
  await until(async () => (await win.textContent("#cl-status")).includes("Connected"));

  console.log("Summaries in Persian, app in English");
  ok((await win.getAttribute('[data-sum-lang="en"]', "aria-pressed")) === "true" && (await win.getAttribute('[data-app-lang="en"]', "aria-pressed")) === "true", "starts English / English");
  await push({ source: "telegram", chat: { id: "amir", type: "private", title: "Amir Baqian" }, sender: { name: "Amir Baqian" }, text: "can you check the banner sizes" });
  await win.keyboard.press("Escape");
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Claude: Amir"))), "first summary is English");
  await win.click("#open-accounts");
  await win.click('[data-sum-lang="fa"]');
  ok(await until(async () => (await win.getAttribute('[data-sum-lang="fa"]', "aria-pressed")) === "true"), "summary language set to Persian");
  await win.keyboard.press("Escape");
  ok(await until(async () => (await rows(win)).some((t) => t.includes("بنر فروش WoW"))), "today's open chat is summarized again, in Persian");
  const pr = fs.readFileSync(path.join(FC, "prompts.log"), "utf8").trim().split("\n").map(JSON.parse).pop();
  ok(/LANGUAGE: write .*Persian/.test(pr.sys) && pr.input.includes("can you check the banner sizes"), "Claude was asked for Persian and re-read the messages");
  ok((await win.textContent(".list-title")) === "Open" && (await win.getAttribute("html", "dir")) === "ltr", "the app itself is still English");
  await push({ source: "telegram", chat: { id: "ale", type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "STUBBORN english chat about the loops" });
  ok(await until(async () => (await rows(win)).some((t) => t.startsWith("Ale") && FA.test(t)), 15000), "when Claude answers in English anyway, it is asked again and the summary is Persian");
  ok(fs.readFileSync(path.join(FC, "prompts.log"), "utf8").includes("Your last answer was in English"), "(the retry said so)");
  await push({ source: "telegram", chat: { id: "ban", type: "supergroup", title: "Blazing BANNERS with Iran 3d artists" }, sender: { name: "Banshee" }, text: "Jahan change it to «+3 guaranteed epics with full priority» https://www.figma.com/design/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/Advertising?node-id=12345-67890&t=averyveryverylongtokenwithoutanyspaces" });
  ok(await until(async () => (await rows(win)).some((t) => t.startsWith("Blazing BANNERS")), 15000), "a chat with a long link and mixed Persian/English arrives");
  const n = (await win.$$("#list .row")).length;
  for (let k = 0; k < n; k++) { await win.click(`#list li:nth-child(${k + 1}) .row`); await sleep(300); }
  const lst = await win.evaluate(() => { const l = document.querySelector("#list"); return { sl: l.scrollLeft, sw: l.scrollWidth, cw: l.clientWidth }; });
  ok(lst.sl === 0 && lst.sw <= lst.cw + 1, "the list never shifts sideways when cards are selected", JSON.stringify(lst));
  const sumTxt = await win.textContent('#list .row:has-text("Blazing BANNERS") .row-summary');
  ok(sumTxt.endsWith("…") && sumTxt.length <= 106, "long mixed summaries are shortened at a word, with …", sumTxt);
  await sleep(600); const bx = await (await win.$('#list .row:has-text("Blazing BANNERS")')).boundingBox();
  await win.screenshot({ path: `${SHOTS}/13-row-mixed.png`, clip: { x: bx.x - 8, y: bx.y - 8, width: bx.width + 16, height: bx.height + 16 } });
  await win.click('#list .row:has-text("Amir")');
  ok(await until(async () => FA.test(await win.textContent("#detail .sum-headline"))), "the summary opens in Persian");
  ok((await win.getAttribute("#detail .sum-headline", "dir")) === "rtl", "Persian summaries read right to left inside the English app");
  await sleep(1200);
  await win.screenshot({ path: `${SHOTS}/10-summary-fa-app-en.png` });

  console.log("App in Persian");
  await win.click("#open-accounts");
  await Promise.all([win.waitForEvent("load").catch(() => {}), win.click('[data-app-lang="fa"]')]);
  ok(await until(async () => (await win.getAttribute("html", "dir")) === "rtl"), "the app switches to right to left");
  ok(await until(async () => (await win.textContent(".list-title")) === "باز"), "menus are in Persian");
  ok(await until(async () => (await win.textContent("#list .row .chip.src")) === "Telegram"), "product names stay as they are");
  ok(await until(async () => (await rows(win)).some((t) => t.includes("بنر فروش WoW"))), "summaries are still there");
  await win.click("#list .row");
  ok(await until(async () => /پیام/.test(await win.textContent("#detail .sum-foot"))), "counts and dates are in Persian");
  await sleep(1200);
  await win.screenshot({ path: `${SHOTS}/11-app-fa.png` });
  ok(!/\b(Open|Done|Mute)\b/.test(await win.textContent("#detail .d-actions")), "buttons are in Persian", await win.textContent("#detail .d-actions"));
  await win.click("#open-accounts"); await sleep(800);
  await win.screenshot({ path: `${SHOTS}/12-settings-fa.png` });

  console.log("Summaries back to English, app stays Persian; and restart keeps it");
  await win.click('[data-sum-lang="en"]');
  await win.keyboard.press("Escape");
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Claude: Amir"))), "summary is English again");
  ok((await win.textContent(".list-title")) === "باز", "app still Persian");
  await app.close();
  const app2 = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"],
    env: { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC } });
  const w2 = await app2.firstWindow();
  ok(await until(async () => (await w2.getAttribute("html", "dir")) === "rtl" && (await w2.textContent(".list-title")) === "باز"), "after a restart the app is still Persian");
  await app2.close(); mock.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
