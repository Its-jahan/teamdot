// Mandatory self-update from GitHub Releases.
// Checks the latest release; if it's newer than this app, the window shows a blocking "Update to new version"
// screen. Updating downloads this platform's zip, unpacks it, swaps it in place of the running app and restarts.
"use strict";
const { EventEmitter } = require("events");
const fs = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");

const ASSETS = { "darwin-arm64": "jdot-mac-arm64.zip", "darwin-x64": "jdot-mac-x64.zip", "win32-x64": "jdot-windows-x64.zip", "win32-arm64": "jdot-windows-x64.zip" };

function cmpVersion(a, b) {
  const pa = String(a).replace(/^v/, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1; }
  return 0;
}
const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { windowsHide: true, maxBuffer: 1 << 24 }, (e, so, se) => (e ? rej(new Error(String(se || e.message).slice(0, 300))) : res(so))));

class Updater extends EventEmitter {
  constructor({ repo, api, version, platform = process.platform, arch = process.arch, execPath = process.execPath, workDir, fetchImpl, assetName, quit }) {
    super();
    this.repo = repo; this.api = (api || "https://api.github.com").replace(/\/+$/, "");
    this.version = version; this.platform = platform; this.arch = arch; this.execPath = execPath;
    this.workDir = workDir; this.fetch = fetchImpl || fetch; this.quit = quit;
    this.assetName = assetName || ASSETS[`${platform}-${arch}`] || null;
    this.state = { status: "idle", current: version, latest: null, notes: "", progress: 0, error: "", checked_at: 0 };
    this.release = null; this.busy = false;
  }
  set(patch) { Object.assign(this.state, patch); this.emit("update", { ...this.state }); }
  get required() { return ["available", "downloading", "installing", "error"].includes(this.state.status) && !!this.state.latest; }

  async check() {
    if (!this.repo || this.busy || this.state.status === "downloading" || this.state.status === "installing") return this.state;
    try {
      // ETag: when nothing changed GitHub answers 304, which is quick and doesn't count against its rate limit
      const r = await this.fetch(`${this.api}/repos/${this.repo}/releases/latest`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": `jdot/${this.version}`, ...(this.etag ? { "If-None-Match": this.etag } : {}) }, signal: AbortSignal.timeout(20000),
      });
      if (r.status === 304) { this.set({ checked_at: Date.now() / 1000 }); return this.state; }
      if (r.ok && r.headers.get("etag")) this.etag = r.headers.get("etag");
      if (r.status === 404) { this.set({ checked_at: Date.now() / 1000, error: "" }); return this.state; } // no release yet, or the repo isn't public
      if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status}`);
      const rel = await r.json();
      const latest = String(rel.tag_name || rel.name || "").replace(/^v/, "");
      const asset = (rel.assets || []).find((a) => a.name === this.assetName);
      this.set({ checked_at: Date.now() / 1000 });
      if (latest && cmpVersion(latest, this.version) > 0 && asset) {
        this.release = { latest, asset };
        if (this.state.status !== "error") this.set({ status: "available", latest, notes: String(rel.body || "").slice(0, 1500), error: "" });
      }
    } catch (e) { this.emit("log", `update check failed: ${e.message}`); }
    return this.state;
  }

  async install() {
    if (!this.release || this.busy) return;
    this.busy = true;
    try {
      const dir = path.join(this.workDir, `update-${this.release.latest}`);
      fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      const zip = path.join(dir, this.release.asset.name);
      await this._download(this.release.asset.browser_download_url, zip, this.release.asset.size);
      this.set({ status: "installing", progress: 1 });
      const out = path.join(dir, "new"); fs.mkdirSync(out);
      await this._extract(zip, out);
      const script = this._swapScript(out, dir);
      if (process.env.TEAMDOT_TEST_NO_RESTART) { this.emit("ready", { script, out }); return; }
      const child = this.platform === "win32"
        ? spawn("cmd.exe", ["/c", script], { detached: true, stdio: "ignore", windowsHide: true })
        : spawn("/bin/sh", [script], { detached: true, stdio: "ignore" });
      child.unref();
      setTimeout(() => this.quit?.(), 300);
    } catch (e) {
      this.set({ status: "error", error: String(e.message || e).slice(0, 300), progress: 0 });
    } finally { this.busy = false; }
  }

  async _download(url, file, size) {
    this.set({ status: "downloading", progress: 0, error: "" });
    const r = await this.fetch(url, { headers: { "User-Agent": `jdot/${this.version}`, Accept: "application/octet-stream" }, signal: AbortSignal.timeout(15 * 60 * 1000) });
    if (!r.ok || !r.body) throw new Error(`Download failed (HTTP ${r.status}).`);
    const total = Number(r.headers.get("content-length")) || size || 0;
    const ws = fs.createWriteStream(file);
    let got = 0, last = 0;
    for await (const chunk of r.body) {
      got += chunk.length;
      if (!ws.write(chunk)) await new Promise((res) => ws.once("drain", res));
      if (total && Date.now() - last > 250) { last = Date.now(); this.set({ progress: Math.min(0.99, got / total) }); }
    }
    await new Promise((res, rej) => ws.end((e) => (e ? rej(e) : res())));
    if (total && got !== total) throw new Error("The download was cut off. Try again.");
  }

  async _extract(zip, out) {
    if (this.platform === "darwin") await run("/usr/bin/ditto", ["-x", "-k", zip, out]);   // keeps the app bundle's symlinks
    else if (this.platform === "win32") await run("tar.exe", ["-xf", zip, "-C", out]);    // built into Windows 10+
    else await run("unzip", ["-q", zip, "-d", out]);
  }

  // where the running app lives, and the new copy to put there
  targets(out) {
    if (this.platform === "darwin") {
      const m = this.execPath.match(/^(.*?\.app)\/Contents\/MacOS\//);
      if (!m) throw new Error("Can't find where jdot is installed.");
      const app = fs.readdirSync(out).find((n) => n.endsWith(".app"));
      if (!app) throw new Error("The update doesn't contain jdot.app.");
      // the new app keeps its own name (teamdot.app → jdot.app) in the same folder
      return { from: path.join(out, app), to: m[1], dest: path.join(path.dirname(m[1]), app) };
    }
    const to = path.dirname(this.execPath);
    if (!fs.existsSync(path.join(to, "resources", "app.asar"))) throw new Error("Can't find where jdot is installed.");
    const sub = fs.readdirSync(out).find((n) => fs.existsSync(path.join(out, n, "resources", "app.asar")));
    const from = sub ? path.join(out, sub) : out;
    if (!fs.existsSync(path.join(from, "resources", "app.asar"))) throw new Error("The update doesn't contain jdot.");
    const exe = fs.existsSync(path.join(from, "jdot.exe")) ? "jdot.exe" : path.basename(this.execPath);
    return { from, to, dest: to, exe };
  }

  _swapScript(out, dir) {
    const { from, to, dest, exe: exeName } = this.targets(out);
    try { fs.accessSync(path.dirname(to), fs.constants.W_OK); fs.accessSync(to, fs.constants.W_OK); }
    catch { throw new Error(`jdot can't replace itself in ${path.dirname(to)}. Move jdot to a folder you can write to (on Mac: Applications) and open it again.`); }
    const pid = process.pid;
    if (this.platform === "win32") {
      const exe = path.join(to, exeName || path.basename(this.execPath));
      const file = path.join(dir, "swap.cmd");
      fs.writeFileSync(file, [
        "@echo off",
        ":wait",
        `tasklist /FI "PID eq ${pid}" 2>NUL | find "${pid}" >NUL && (timeout /t 1 /nobreak >NUL & goto wait)`,
        "timeout /t 1 /nobreak >NUL",
        `robocopy "${from}" "${to}" /MIR /R:5 /W:1 /NFL /NDL /NJH /NJS /NP >NUL`,
        `start "" "${exe}"`,
        `rmdir /s /q "${dir}"`,
        "",
      ].join("\r\n"));
      return file;
    }
    const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
    const file = path.join(dir, "swap.sh");
    fs.writeFileSync(file, [
      "#!/bin/sh",
      `PID=${pid}; FROM=${q(from)}; TO=${q(to)}; DEST=${q(dest || to)}; DIR=${q(dir)}`,
      'while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done',
      'rm -rf "$TO.old"',
      // only ever delete the old copy once the new one is in place; on any failure the old app stays and reopens
      'if [ "$DEST" != "$TO" ] && [ -e "$DEST" ]; then rm -rf "$DEST.old"; mv "$DEST" "$DEST.old"; fi',
      'if mv "$TO" "$TO.old"; then if mv "$FROM" "$DEST"; then rm -rf "$TO.old" "$DEST.old"; else rm -rf "$DEST"; mv "$TO.old" "$TO"; fi; fi',
      'TO="$DEST"',
      ...(this.platform === "darwin"
        ? ['xattr -cr "$TO" 2>/dev/null', 'codesign --force --deep -s - "$TO" 2>/dev/null', 'open "$TO"']
        : [`nohup "$TO/${path.basename(this.execPath)}"${process.argv.includes("--no-sandbox") ? " --no-sandbox" : ""} >/dev/null 2>&1 &`]),
      'rm -rf "$DIR"',
      "",
    ].join("\n"));
    return file;
  }
}

module.exports = { Updater, cmpVersion, ASSETS };
