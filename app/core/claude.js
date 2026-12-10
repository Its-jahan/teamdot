// "Use my Claude subscription": jdot runs the person's own, unmodified Claude Code (`claude -p`) on their
// computer. jdot never sees or stores Claude credentials — signing in happens in Claude Code's own flow
// (`claude auth login`, which opens Anthropic's page in the browser).
"use strict";
const { EventEmitter } = require("events");
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const IS_WIN = process.platform === "win32";
const INSTALL = IS_WIN
  ? ["powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"]]
  : ["/bin/bash", ["-lc", "curl -fsSL https://claude.ai/install.sh | bash"]];

function candidates() {
  const home = os.homedir();
  const list = IS_WIN
    ? [path.join(home, ".local", "bin", "claude.exe"), path.join(process.env.LOCALAPPDATA || "", "Programs", "claude", "claude.exe")]
    : [path.join(home, ".local", "bin", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", path.join(home, ".claude", "local", "claude"),
       path.join(home, ".npm-global", "bin", "claude"), "/usr/bin/claude"];
  // apps opened from the Dock / Start menu don't get the shell's PATH, so also look on PATH explicitly
  for (const dir of String(process.env.PATH || "").split(path.delimiter)) if (dir) list.push(path.join(dir, IS_WIN ? "claude.exe" : "claude"));
  return list;
}

function runOut(bin, args, { input, timeout = 20000, cwd } = {}) {
  return new Promise((resolve) => {
    const child = execFile(bin, args, { timeout, cwd, windowsHide: true, maxBuffer: 1 << 23, env: { ...process.env, NO_COLOR: "1" } },
      (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === "number" ? err.code : -1) : 0, stdout: String(stdout || ""), stderr: String(stderr || ""), killed: !!err?.killed }));
    if (input != null) { child.stdin.on("error", () => {}); child.stdin.end(input); }
  });
}

class Claude extends EventEmitter {
  constructor({ workDir, bin, installCmd, openTerminal }) {
    super();
    this.workDir = workDir;
    this.fixedBin = bin || null;                       // tests
    this.installCmd = !installCmd ? INSTALL : Array.isArray(installCmd[1]) ? installCmd : [installCmd[0], installCmd.slice(1)]; // tests swap the installer
    this.openTerminal = openTerminal || defaultOpenTerminal;
    this.state = { step: "idle", installed: false, loggedIn: false, method: "", email: "", plan: "", error: "" };
    this.setupRun = 0;
  }
  set(p) { Object.assign(this.state, p); this.emit("state", { ...this.state }); }

  findBin() {
    if (this.fixedBin) return fs.existsSync(this.fixedBin) ? this.fixedBin : null;
    for (const c of candidates()) { try { if (c && fs.statSync(c).isFile()) return c; } catch {} }
    return null;
  }

  async status() {
    const bin = this.findBin();
    if (!bin) { this.set({ installed: false, loggedIn: false, method: "", email: "", plan: "" }); return this.state; }
    const r = await runOut(bin, ["auth", "status"], { timeout: 20000 });
    let j = {}; try { j = JSON.parse(r.stdout.trim().split("\n").filter((l) => l.trim().startsWith("{")).pop() || r.stdout); } catch {}
    const method = String(j.authMethod || (r.code === 0 ? "claude.ai" : "none"));
    const sub = j.subscriptionType || j.subscription || j.plan || j.account?.subscriptionType || "";
    this.set({ installed: true, loggedIn: r.code === 0 && method !== "none", method, email: String(j.email || j.account?.email || j.emailAddress || ""), plan: String(sub || "") });
    return this.state;
  }

  // the one-button flow: install if needed → sign in (Claude Code's own browser flow) → wait until signed in
  async setup() {
    const run = ++this.setupRun;
    try {
      this.set({ step: "checking", error: "" });
      await this.status();
      if (!this.state.installed) {
        this.set({ step: "installing" });
        const [cmd, args] = this.installCmd;
        const r = await runOut(cmd, args, { timeout: 10 * 60 * 1000 });
        await this.status();
        if (!this.state.installed) throw new Error(`Claude Code didn't install. ${(r.stderr || r.stdout).trim().split("\n").slice(-2).join(" ").slice(0, 200)}`);
      }
      if (!this.state.loggedIn) {
        this.set({ step: "login" });
        await this.openTerminal(this.findBin(), ["auth", "login"]);
        const t0 = Date.now();
        while (run === this.setupRun && Date.now() - t0 < 15 * 60 * 1000) {
          await new Promise((r) => setTimeout(r, 2000));
          await this.status();
          if (this.state.loggedIn) break;
        }
        if (run !== this.setupRun) return this.state;
        if (!this.state.loggedIn) throw new Error("Sign-in wasn’t finished. Click the button to try again.");
      }
      this.set({ step: "ready", error: "" });
    } catch (e) {
      if (run === this.setupRun) this.set({ step: "error", error: String(e.message || e).slice(0, 300) });
    }
    return this.state;
  }
  cancel() { this.setupRun++; this.set({ step: this.state.loggedIn ? "ready" : "idle" }); }

  // One summary through the person's own Claude Code. It only reads and answers: the messages come from other
  // people, so Claude Code runs with every tool removed, no MCP servers, no hooks/skills/plugins/CLAUDE.md
  // (no user or project settings are loaded), in a brand-new empty folder, one turn, nothing saved.
  static args(system, model = "haiku", { stream } = {}) {
    return ["-p", "--model", model, "--system-prompt", system,
      "--tools", "", "--disallowedTools", "*",            // no built-in tools at all
      "--strict-mcp-config",                               // ignore every configured MCP server
      "--setting-sources", "project",                      // skip ~/.claude settings (hooks, permissions); the empty folder has none
      "--disable-slash-commands", "--no-chrome", "--permission-mode", "dontAsk",
      "--max-turns", "1", "--no-session-persistence",
      // pictures (a crop of the design a Figma comment is pinned on) go in as image blocks of one stream-json message
      ...(stream ? ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"] : ["--output-format", "json"])];
  }

  // images: [{ media_type: "image/png", data: <base64> }]. If Claude Code refuses the picture, it answers from the text alone.
  async ask(system, user, { model, images } = {}) {
    const bin = this.findBin();
    if (!bin) return { error: "missing" };
    const stream = !!(images && images.length);
    const input = stream
      ? JSON.stringify({ type: "user", message: { role: "user", content: [
        ...images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.media_type, data: im.data } })),
        { type: "text", text: user }] }, parent_tool_use_id: null, session_id: "" }) + "\n"
      : user;
    fs.mkdirSync(this.workDir, { recursive: true });
    const cwd = fs.mkdtempSync(path.join(this.workDir, "run-"));
    let r;
    try { r = await runOut(bin, Claude.args(system, model, { stream }), { input, timeout: 120000, cwd }); }
    finally { try { fs.rmSync(cwd, { recursive: true, force: true }); } catch {} }
    const objs = r.stdout.trim().split("\n").filter((l) => l.trim().startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const j = objs.reverse().find((o) => o.type === "result") || objs[0] || null;
    const text = `${j?.result || ""} ${r.stderr}`.toLowerCase();
    if (!j || j.is_error || r.code !== 0) {
      if (/log ?in|not logged|unauthori|invalid api key|authenticat|expired/.test(text)) return { error: "auth" };
      if (/limit|quota|usage|429|credit/.test(text)) return { error: "limit" };
      if (stream) return this.ask(system, user, { model });
      return { error: "failed", detail: (j?.result || r.stderr || "").slice(0, 200) };
    }
    return { text: String(j.result || ""), saw_images: stream };
  }
}

// open a real terminal window running `claude auth login`, so the person sees they're signing in to Claude itself
function defaultOpenTerminal(bin, args) {
  const cmdline = [bin, ...args].map((a) => (IS_WIN ? `'${String(a).replace(/'/g, "''")}'` : `'${String(a).replace(/'/g, `'\\''`)}'`)).join(" ");
  if (process.platform === "darwin") {
    // a .command file opens in Terminal without asking for permission to control other apps
    const file = path.join(os.tmpdir(), `jdot-claude-login-${process.pid}.command`);
    fs.writeFileSync(file, `#!/bin/bash\nclear\necho "Sign in to Claude for jdot. Finish in the browser window that opens."\necho\n${cmdline}\necho\necho "Done. You can close this window and go back to jdot."\nrm -f "$0"\n`, { mode: 0o755 });
    return new Promise((res, rej) => execFile("/usr/bin/open", ["-a", "Terminal", file], (e) => (e ? rej(new Error("Couldn’t open Terminal.")) : res())));
  }
  if (IS_WIN) {
    const ps = `Write-Host 'Sign in to Claude for jdot - finish in the browser window that opens.'; & ${cmdline}; Write-Host ''; Write-Host 'Done. You can close this window and go back to jdot.'`;
    spawn("cmd.exe", ["/c", "start", "Claude sign-in", "powershell.exe", "-NoExit", "-NoProfile", "-Command", ps], { detached: true, stdio: "ignore", windowsHide: false }).unref();
    return Promise.resolve();
  }
  spawn("x-terminal-emulator", ["-e", bin, ...args], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
  return Promise.resolve();
}

module.exports = { Claude };
