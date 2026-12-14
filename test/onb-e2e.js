// First-run setup end to end: language, Claude, names, questions, notifications, look — and it shows only once.
"use strict";
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", DATA = "/tmp/td-onb-data", FC = "/tmp/fake-claude-onb", BIN = "/tmp/fc-bin-onb/claude", SHOTS = path.join(__dirname, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
async function until(fn, ms = 12000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const env = { ...process.env, TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC };
const launch = async () => { const app = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"], env }); const win = await app.firstWindow(); await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {}); return { app, win }; };
const api = (win, p) => win.evaluate((p) => fetch(p).then((r) => r.json()), p);
const shot = async (win, name) => { await sleep(900); await win.screenshot({ path: `${SHOTS}/${name}.png` }); };
const step = (win) => win.evaluate(() => document.querySelector("#onb-steps [aria-current=step]") ? [...document.querySelectorAll("#onb-steps li")].findIndex((l) => l.getAttribute("aria-current") === "step") : -1);

(async () => {
  for (const d of [DATA, FC, path.dirname(BIN)]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), BIN); fs.chmodSync(BIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
  fs.mkdirSync(SHOTS, { recursive: true });
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); await sleep(600);
  let { app, win } = await launch();
  await until(() => win.isVisible("#login")); await win.click("#l-start");

  console.log("Language");
  ok(await until(() => win.isVisible("#onb")), "setup opens after the first sign-in");
  ok((await step(win)) === 0 && (await win.textContent("#onb-title")) === "Welcome to jdot", "starts at the language step");
  await shot(win, "50-onb-language");
  await win.click('#onb [data-sum-lang="fa"]');
  ok(await until(async () => (await win.getAttribute('#onb [data-sum-lang="fa"]', "aria-checked")) === "true"), "summary language: Persian");
  ok(await until(async () => /[؀-ۿ]/.test(await win.textContent(".onb-card-h"))), "the preview card switches to a Persian summary");
  await shot(win, "51-onb-language-fa-summary");
  await Promise.all([win.waitForEvent("load").catch(() => {}), win.click('#onb [data-app-lang="fa"]')]);
  ok(await until(async () => (await win.getAttribute("html", "dir")) === "rtl" && (await win.isVisible("#onb")) && (await win.textContent("#onb-title")) === "به jdot خوش آمدید"), "app language Persian: the setup comes back right to left, same step");
  await shot(win, "52-onb-fa");
  await Promise.all([win.waitForEvent("load").catch(() => {}), win.click('#onb [data-app-lang="en"]')]);
  ok(await until(async () => (await win.getAttribute("html", "dir")) === "ltr" && (await win.isVisible("#onb"))), "and back to English");

  console.log("Claude");
  await win.click("#onb-next");
  ok(await until(async () => (await win.textContent("#onb-title")) === "Connect your Claude"), "Claude step");
  ok((await win.textContent(".onb-pv-cap")) === "Without Claude", "preview shows the chat without Claude first");
  await shot(win, "53-onb-claude");
  await win.click("#onb-claude-go");
  ok(await until(async () => (await win.textContent("#onb-body .cl-status")).includes("Connected to Claude")), "one click connects Claude");
  ok(await until(async () => (await win.textContent(".onb-pv-cap")) === "With Claude"), "the preview now shows the summary");
  await shot(win, "54-onb-claude-on");

  console.log("Names");
  await win.click("#onb-next");
  ok(await until(async () => { const t = await win.textContent(".onb-names"); return t.includes("Jahan") && t.includes("جهان"); }), "names are already filled in (Tempo + Claude)", await win.textContent(".onb-names").catch(() => ""));
  await win.click('.onb-names .name-chip:has-text("Jahi") .name-x');
  ok(await until(async () => !(await win.textContent(".onb-names")).includes("Jahi")), "a wrong one can be removed");
  await win.fill("#onb-name", "Jojo"); await win.press("#onb-name", "Enter");
  ok(await until(async () => (await win.textContent(".onb-names")).includes("Jojo")), "a nickname can be added");
  ok((await win.textContent(".onb-bubble mark")).length > 0, "the preview highlights the name in a group message");
  await shot(win, "55-onb-names");

  console.log("Questions about work");
  await win.click("#onb-next");
  await win.fill("#onb-lead", "Ale");
  await win.click('.onb-tag:has-text("Calls and meetings")');
  await win.fill(".onb-proj-in", "ops"); await win.press(".onb-proj-in", "Enter");
  await win.fill("#onb-extra", "DSG tasks come first");
  ok(await until(async () => { const t = await win.textContent(".onb-notes"); return t.includes("Ale is my lead") && t.includes("calls and meetings") && t.includes("OPS") && t.includes("DSG tasks come first"); }), "the preview shows what Claude will know");
  await shot(win, "56-onb-work");
  await win.click("#onb-next");
  ok(await until(async () => (await api(win, "/api/notes")).notes.some((n) => n.text.startsWith("Ale is my lead"))), "answers saved as notes");
  ok((await api(win, "/api/me")).plane.projects.includes("OPS"), "Plane projects saved (OPS links now)");

  console.log("Notifications and look");
  ok(await until(async () => (await win.textContent("#onb-title")) === "Notifications"), "notifications step");
  await win.click('#onb [data-notify="urgent"]');
  ok(await until(async () => (await win.textContent(".onb-note strong")).startsWith("Urgent — UI Team")), "the sample notification follows the choice");
  await win.evaluate(() => { const r = document.querySelector("#onb-quiet"); r.value = "3"; r.dispatchEvent(new Event("input")); r.dispatchEvent(new Event("change")); });
  ok(await until(async () => (await api(win, "/api/me")).prefs.quietMinutes === 3), "quiet minutes saved");
  await shot(win, "57-onb-notify");
  await win.click("#onb-next");
  await win.click('#onb [data-theme="light"]');
  ok(await until(async () => (await win.getAttribute("html", "data-theme")) === "light"), "light theme applies right away");
  await shot(win, "58-onb-look");
  await win.click("#onb-next");
  ok(await until(async () => (await win.textContent("#onb-title")) === "You’re all set"), "recap");
  ok((await win.textContent(".onb-recap")).includes("Claude connected") && (await win.textContent(".onb-recap")).includes("Jojo"), "recap lists the choices");
  await shot(win, "59-onb-done");
  await win.click("#onb-next");
  ok(await until(async () => !(await win.isVisible("#onb"))), "Open jdot closes the setup");
  ok((await api(win, "/api/me")).onboarded === true, "setup marked done for this account");
  ok((await win.evaluate(() => JSON.parse(localStorage.getItem("td_prefs")).notify)) === "urgent", "notification choice kept");

  console.log("Only once; can be run again");
  await app.close(); ({ app, win } = await launch());
  await until(() => win.isVisible("#app")); await sleep(1500);
  ok(!(await win.isVisible("#onb")), "not shown again after a restart");
  await win.click("#open-accounts"); await win.click("#acc-setup");
  ok(await until(() => win.isVisible("#onb")) && (await step(win)) === 0, "Run setup again opens it from the start");
  await win.click("#onb-next"); await win.click("#onb-next"); await win.click("#onb-next");
  await win.fill("#onb-lead", "Gerry"); await win.click("#onb-next");
  ok(await until(async () => { const n = (await api(win, "/api/notes")).notes; return n.some((x) => x.text.startsWith("Gerry is my lead")) && !n.some((x) => x.text.startsWith("Ale is my lead")); }), "answering again replaces the earlier answers");
  await win.click("#onb-skip");
  ok(await until(async () => !(await win.isVisible("#onb"))), "Skip closes it");

  await app.close(); mock.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
