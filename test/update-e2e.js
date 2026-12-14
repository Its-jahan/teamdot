// Updater end to end on Linux: a packaged jdot 2.1.0 finds release 2.2.0, blocks the app with
// "Update to new version", downloads, swaps itself on disk and restarts as 2.2.0.
"use strict";
const path = require("path");
const fs = require("fs");
const { execFileSync, spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", WORK = "/tmp/td-upd", SHOTS = path.join(__dirname, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
async function until(fn, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const post = (p, b) => fetch(MOCK + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

async function pack(version, out) {
  const { packager } = await import(require("url").pathToFileURL(path.join(APP, "node_modules/@electron/packager/dist/index.js")).href);
  const pkgFile = path.join(APP, "package.json"), orig = fs.readFileSync(pkgFile, "utf8");
  fs.writeFileSync(pkgFile, JSON.stringify({ ...JSON.parse(orig), version }, null, 2));
  try {
    const [dir] = await packager({ dir: APP, name: "jdot", out, overwrite: true, asar: true, platform: "linux", arch: "x64", quiet: true,
      ignore: (p) => /^[\\/](node_modules[\\/].|test|README\.md|TEMPO-CONTRACT\.md)/.test(p),
      electronVersion: require(path.join(APP, "node_modules/electron/package.json")).version });
    return dir;
  } finally { fs.writeFileSync(pkgFile, orig); }
}
const asarVersion = (dir) => JSON.parse(execFileSync(path.join(APP, "node_modules/.bin/asar"), ["extract-file", path.join(dir, "resources/app.asar"), "package.json"], { cwd: "/tmp" }) && fs.readFileSync("/tmp/package.json", "utf8")).version;

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(WORK + "/dl", { recursive: true }); fs.mkdirSync(SHOTS, { recursive: true });
  console.log("Packaging 2.1.0 and 2.2.0 for Linux…");
  const old = await pack("2.1.0", WORK + "/b1"), neu = await pack("2.2.0", WORK + "/b2");
  fs.renameSync(old, WORK + "/install"); // where the "installed" app lives
  fs.renameSync(neu, WORK + "/jdot");
  execFileSync("zip", ["-qry", WORK + "/dl/jdot-linux-test.zip", "jdot"], { cwd: WORK });
  const size = fs.statSync(WORK + "/dl/jdot-linux-test.zip").size;
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore", env: { ...process.env, MOCK_DL_DIR: WORK + "/dl" } });
  await sleep(600);

  const env = { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: WORK + "/data", TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_UPDATE_ASSET: "jdot-linux-test.zip", TEAMDOT_UPDATE_EVERY_MS: "2000" };
  console.log("No release yet");
  let app = await _electron.launch({ executablePath: WORK + "/install/jdot", args: ["--no-sandbox"], env });
  let win = await app.firstWindow();
  await sleep(4500);
  ok(await win.isHidden("#update"), "no update screen when GitHub has no release (404)");
  ok((await win.evaluate(() => fetch("/api/me").then((r) => r.json()))).version === "2.1.0", "running 2.1.0");

  console.log("Release 2.2.0 published");
  await post("/mock/release", { tag_name: "v2.2.0", body: "Faster sync\nNew icon", assets: [{ name: "jdot-linux-test.zip", size, browser_download_url: `${MOCK}/dl/jdot-linux-test.zip` }, { name: "jdot-mac-arm64.zip", size: 1, browser_download_url: "x" }] });
  // no restart, no click: the running app finds it by itself
  ok(await until(() => win.isVisible("#update"), 15000), "update screen pops up by itself while the app is open");
  const st = await (await fetch(MOCK + "/mock/release-stats")).json();
  ok((await win.textContent("#up-to")) === "2.2.0" && (await win.textContent("#up-from")) === "2.1.0", "shows 2.1.0 → 2.2.0");
  ok((await win.textContent("#up-notes")).includes("Faster sync"), "shows what changed");
  ok(await win.evaluate(() => document.getElementById("login").inert && document.getElementById("app").inert), "the rest of the app can't be used");
  await win.keyboard.press("Escape");
  ok(await win.isVisible("#update"), "Esc doesn't close it");
  await win.screenshot({ path: `${SHOTS}/10-update-required.png` });
  await sleep(4500);
  const st2 = await (await fetch(MOCK + "/mock/release-stats")).json();
  ok(st2.notModified > st.notModified, "repeat checks are cheap (ETag → 304 Not Modified)", JSON.stringify([st, st2]));

  console.log("Bad download → error + retry");
  fs.renameSync(WORK + "/dl/jdot-linux-test.zip", WORK + "/dl/hold.zip");
  await win.click("#up-go");
  ok(await until(async () => (await win.textContent("#up-go")) === "Try again"), "failed download shows Try again");
  ok((await win.textContent("#up-error")).includes("Download failed"), "and says why");
  await win.screenshot({ path: `${SHOTS}/11-update-error.png` });
  fs.renameSync(WORK + "/dl/hold.zip", WORK + "/dl/jdot-linux-test.zip");

  console.log("Update to new version");
  const oldPid = app.process().pid;
  await win.click("#up-go");
  // the app quits, the script swaps the folder and starts the new version
  ok(await until(() => { try { process.kill(oldPid, 0); return false; } catch { return true; } }, 60000), "old app quits by itself");
  ok(await until(() => fs.existsSync(WORK + "/install/resources/app.asar") && asarVersion(WORK + "/install") === "2.2.0", 30000), "installed copy is now 2.2.0");
  const running = await until(() => { const o = execFileSync("pgrep", ["-f", WORK + "/install/jdot"]).toString().trim(); return o || null; }, 20000);
  ok(!!running, "new version started by itself");
  ok(!fs.existsSync(WORK + "/install.old"), "old copy cleaned up");
  try { execFileSync("pkill", ["-f", WORK + "/install/jdot"]); } catch {}
  await sleep(1500);

  console.log("2.2.0 with 2.2.0 released");
  app = await _electron.launch({ executablePath: WORK + "/install/jdot", args: ["--no-sandbox"], env });
  win = await app.firstWindow();
  await sleep(4500);
  const me = await win.evaluate(() => fetch("/api/me").then((r) => r.json()));
  ok(me.version === "2.2.0" && (await win.isHidden("#update")), "no update screen once up to date");
  await app.close();
  mock.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
