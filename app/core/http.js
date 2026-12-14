// Local-only HTTP server (127.0.0.1) that the jdot window talks to, plus Tempo's sign-in redirect.
// Every /api call needs the per-launch key cookie, so other programs on the computer can't read the inbox.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const assistant = require("./assistant");

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };

function page(title, text, ok) {
  const c = ok ? "#9ccbd8" : "#e8867e";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>jdot</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#151413;color:#f3efe8;font:15px/1.5 -apple-system,"Segoe UI",system-ui,sans-serif}main{max-width:420px;padding:32px;border:1px solid #ffffff17;border-radius:24px;background:#ffffff0a}h1{font-weight:400;font-size:24px;margin:0 0 8px;color:${c}}p{margin:0;color:#dad5cc}</style><main><h1>${title}</h1><p>${text}</p></main>`;
}

function createServer({ uiDir, store, tempo, engine, settings, shots, version, openExternal, onAuth, updater, claude }) {
  const key = crypto.randomBytes(24).toString("hex");
  const clients = new Set();
  let port = 0, asking = false;

  const send = (res, status, obj, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }); res.end(JSON.stringify(obj)); };
  const err = (res, status, msg) => send(res, status, { error: msg });
  const authed = (req) => (req.headers.cookie || "").split(/;\s*/).some((c) => c === `td_k=${key}`);
  const sameOrigin = (req) => { const o = req.headers.origin; return !o || o === `http://127.0.0.1:${port}`; };
  const body = (req) => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > 64 * 1024) { reject(Object.assign(new Error("too big"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(Object.assign(new Error("bad json"), { status: 400 })); } });
  });

  // ── live stream ──
  const broadcast = (event, data) => { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); };
  for (const ev of ["item", "triaged", "escalate", "reminder", "status", "auth", "reminders", "names"]) engine.on(ev, (d) => broadcast(ev, d));
  claude?.on("state", (d) => broadcast("claude", d));
  updater?.on("update", (d) => broadcast("update", { ...d, required: updater.required }));
  setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 20000).unref();

  // a card is a whole conversation: its newest message, summary, every message and its reminders
  const itemOut = (id) => store.conversation(id);
  const meOut = () => {
    const s = tempo.secrets.get();
    return { signedIn: tempo.signedIn, user: s?.user || null, version, status: { ...engine.state },
      ai: { provider: engine.provider() }, prefs: settings.get().prefs, plane: settings.get().plane,
      // first-run setup is shown once per account (signing in as someone else shows it again)
      onboarded: !!store.get("onboarded") || !!process.env.TEAMDOT_SKIP_ONBOARDING,
      claude: claude ? { ...claude.state } : null,
      tempo: { base: tempo.c.base }, update: updater ? { ...updater.state, required: updater.required } : null };
  };

  async function api(req, res, url) {
    const p = url.pathname, m = req.method;
    if (m !== "GET" && !sameOrigin(req)) return err(res, 403, "forbidden");
    let r;
    if (p === "/api/me" && m === "GET") return send(res, 200, meOut());

    if (p === "/api/auth/start" && m === "POST") {
      const login = tempo.beginLogin(`http://127.0.0.1:${port}/auth/callback`);
      try { await openExternal(login); } catch { return err(res, 500, "Couldn't open your browser."); }
      return send(res, 200, { ok: true, url: login });
    }
    if (p === "/api/auth/token" && m === "POST") {
      const { token } = await body(req);
      if (!String(token || "").trim()) return err(res, 400, "Paste the token first.");
      try { const user = await tempo.useToken(token); afterLogin(user); return send(res, 200, meOut()); }
      catch (e) { return err(res, e.status === 401 || e.status === 403 ? 401 : 502, e.status === 401 || e.status === 403 ? "Tempo didn't accept that token." : `Couldn't reach Tempo: ${e.message}`); }
    }
    if (p === "/api/auth/signout" && m === "POST") {
      tempo.signOut(); store.park(); engine.kick(); engine.setState({ tempo: "signed_out", error: "" });
      broadcast("auth", { signedIn: false });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/retry" && m === "POST") { engine.kick(); return send(res, 200, { ok: true }); }
    // ── the person's own Claude (Claude Code on this computer) ──
    if (p === "/api/claude/status" && m === "POST") { if (!claude) return err(res, 404, "no claude"); return send(res, 200, await claude.status()); }
    if (p === "/api/claude/setup" && m === "POST") {
      if (!claude) return err(res, 404, "no claude");
      claude.setup().then((st) => {
        if (st.step === "ready") { settings.set({ ai: { provider: "claude" } }); engine.settingsChanged(); }
      });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/claude/cancel" && m === "POST") { claude?.cancel(); return send(res, 200, { ok: true }); }
    if (p === "/api/update/check" && m === "POST") { if (!updater) return err(res, 404, "no updater"); await updater.check(); return send(res, 200, { ...updater.state, required: updater.required }); }
    if (p === "/api/update/install" && m === "POST") { if (!updater?.required) return err(res, 409, "No update to install."); updater.install(); return send(res, 200, { ok: true }); }

    if (p === "/api/settings/ai" && m === "POST") {
      const b = await body(req);
      if (!["claude", "off"].includes(b.provider)) return err(res, 400, "bad provider");
      settings.set({ ai: { provider: b.provider } });
      engine.settingsChanged();
      return send(res, 200, meOut());
    }

    if (p === "/api/items" && m === "GET") {
      const view = url.searchParams.get("view") || "open";
      return send(res, 200, { items: store.list(view, (url.searchParams.get("q") || "").slice(0, 100)), counts: store.counts() });
    }
    if ((r = p.match(/^\/api\/items\/(\d+)$/)) && m === "GET") {
      const it = store.item(r[1]); if (!it) return err(res, 404, "not found");
      store.setConv(it.id, { read: 1 }); // opening a conversation reads all of it
      return send(res, 200, itemOut(it.id));
    }
    // the crop of the design a Figma comment points at (kept on this computer)
    if ((r = p.match(/^\/api\/items\/(\d+)\/shot$/)) && m === "GET") {
      const png = shots && store.item(r[1])?.shot ? shots.read(r[1]) : null;
      if (!png) return err(res, 404, "not found");
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600", "Content-Length": png.length }); return res.end(png);
    }
    if ((r = p.match(/^\/api\/items\/(\d+)\/status$/)) && m === "POST") {
      const { status } = await body(req);
      if (!["open", "done"].includes(status) || !store.item(r[1])) return err(res, 400, "bad request");
      store.setConv(r[1], { status }); broadcast("item", { id: +r[1] }); // done / reopen = the whole conversation
      return send(res, 200, itemOut(r[1]));
    }
    if ((r = p.match(/^\/api\/items\/(\d+)\/note$/)) && m === "POST") {
      const text = String((await body(req)).text || "").trim().slice(0, 4000);
      const it = store.item(r[1]); if (!it || !text) return err(res, 400, "empty");
      store.update(it.id, { notes: [...(it.notes || []), { text, created: Date.now() / 1000 }] });
      return send(res, 200, itemOut(it.id));
    }
    // ── Ask jdot ──
    if (p === "/api/ask" && m === "GET") return send(res, 200, { chat: store.chat(), busy: asking, ready: engine.provider() === "claude" });
    if (p === "/api/ask/clear" && m === "POST") { store.set("chat", []); return send(res, 200, { chat: [] }); }
    if (p === "/api/ask" && m === "POST") {
      if (engine.provider() !== "claude") return err(res, 409, "Connect Claude first (Tempo & AI).");
      if (asking) return err(res, 429, "Still answering the last question.");
      const b = await body(req);
      const question = String(b.question || "").trim().slice(0, 2000);
      if (!question) return err(res, 400, "Type a question first.");
      const p0 = b.prefs || {};
      const prefs = { notify: assistant.PREFS.notify.includes(p0.notify) ? p0.notify : "all", sound: !!p0.sound, ring: p0.ring !== false,
        theme: p0.theme === "light" ? "light" : "dark", quiet_minutes: settings.get().prefs?.quietMinutes || 5 };
      const history = store.chat().filter((c) => c.role === "user" || c.role === "assistant");
      store.pushChat({ role: "user", text: question });
      asking = true; broadcast("ask", { busy: true });
      try {
        const me = tempo.secrets.get()?.user?.name || "";
        const r = await assistant.ask({ claude, store, me, question, history, notes: store.notes(), prefs, muted: store.mutedSet() });
        if (r.error) {
          const msg = r.error === "auth" ? "Claude isn’t signed in on this computer. Open Tempo & AI and sign in to Claude again."
            : r.error === "limit" ? "You’ve reached your Claude usage limit for now. Try again later." : "Claude didn’t answer. Try again.";
          store.pushChat({ role: "error", text: msg });
        } else {
          // names for the [[c123]] conversation links in the answer
          const refs = {};
          for (const [, n] of r.reply.matchAll(/\[\[c(\d+)\]\]/g)) { const it = store.item(n); if (it) refs[n] = it.is_group ? it.place : it.sender; }
          store.pushChat({ role: "assistant", text: r.reply, copy: r.copy || [], refs, actions: r.actions.map((a) => ({ ...a, state: "proposed" })) });
        }
      } finally { asking = false; broadcast("ask", { busy: false }); }
      return send(res, 200, { chat: store.chat() });
    }
    if (p === "/api/ask/apply" && m === "POST") {
      const b = await body(req);
      const entry = store.chat()[Number(b.msg)];
      const a = entry?.actions?.[Number(b.action)];
      if (!a || a.state !== "proposed") return err(res, 409, "That was already handled.");
      if (b.skip) { entry.actions[Number(b.action)] = { ...a, state: "skipped" }; store.updateChat(Number(b.msg), { actions: entry.actions }); return send(res, 200, { chat: store.chat() }); }
      let client = null;
      // re-check against the current data before doing anything (the inbox may have changed since)
      const [ok] = assistant.validate([{ ...a, due: a.due ? new Date(a.due * 1000).toISOString() : undefined }], store, store.notes());
      if (!ok) return err(res, 409, "That can’t be done any more.");
      if (a.type === "add_reminder") { store.addReminder({ item_id: a.conversation, title: a.title, kind: "followup", due: a.due, fire_at: a.due, auto: 0 }); broadcast("reminders", {}); }
      else if (a.type === "cancel_reminder") { store.setReminder(a.reminder, { status: "cancelled" }); broadcast("reminder_closed", { id: a.reminder }); }
      else if (a.type === "remember") store.addNote(a.text);
      else if (a.type === "complete_request") { store.setRequest(a.request, "done"); broadcast("people", {}); }
      else if (a.type === "forget") store.deleteNote(a.note);
      else if (a.type === "mark_done" || a.type === "reopen") { store.setConv(a.conversation, { status: a.type === "mark_done" ? "done" : "open" }); broadcast("item", { id: a.conversation }); }
      else if (a.type === "mute") { store.setMuted(a.conversation, a.on); broadcast("item", { id: a.conversation }); }
      else if (a.type === "set_preference") {
        if (a.key === "quiet_minutes") settings.set({ prefs: { quietMinutes: a.value } });
        else client = { key: a.key, value: a.value }; // notification/sound/theme preferences live in the window
      }
      entry.actions[Number(b.action)] = { ...a, state: "applied" };
      store.updateChat(Number(b.msg), { actions: entry.actions });
      return send(res, 200, { chat: store.chat(), client });
    }
    // ── People: what each person asked you for ──
    if (p === "/api/people" && m === "GET") return send(res, 200, { people: store.people(tempo.secrets.get()?.user?.name || ""), counts: store.counts() });
    if ((r = p.match(/^\/api\/people\/(.+)$/)) && m === "GET") return send(res, 200, store.person(decodeURIComponent(r[1])));
    if ((r = p.match(/^\/api\/requests\/(\d+)$/)) && m === "POST") {
      const { status } = await body(req);
      if (!["open", "done"].includes(status)) return err(res, 400, "bad status");
      const q = store.setRequest(r[1], status); if (!q) return err(res, 404, "not found");
      broadcast("people", { person: q.person }); return send(res, 200, store.person(q.person));
    }
    // ── notes the AI uses, and muting a conversation ──
    if (p === "/api/notes" && m === "GET") return send(res, 200, { notes: store.notes() });
    if (p === "/api/notes" && m === "POST") { const t = String((await body(req)).text || "").trim(); if (!t) return err(res, 400, "Write the note first."); store.addNote(t); return send(res, 200, { notes: store.notes() }); }
    if ((r = p.match(/^\/api\/notes\/(\d+)\/delete$/)) && m === "POST") { store.deleteNote(r[1]); return send(res, 200, { notes: store.notes() }); }
    if ((r = p.match(/^\/api\/items\/(\d+)\/mute$/)) && m === "POST") {
      if (!store.item(r[1])) return err(res, 404, "not found");
      store.setMuted(r[1], !!(await body(req)).on); return send(res, 200, itemOut(r[1]));
    }
    if (p === "/api/onboarded" && m === "POST") { const b = await body(req); store.set("onboarded", b.done !== false); return send(res, 200, meOut()); }
    // setup answers become notes Claude uses; answering again replaces the earlier ones
    if (p === "/api/setup-notes" && m === "POST") {
      const b = await body(req);
      const old = new Set(store.get("setup_notes", []));
      store.set("notes", store.notes().filter((n) => !old.has(n.id)));
      const ids = [];
      for (const t of (Array.isArray(b.notes) ? b.notes : []).slice(0, 8)) { const x = String(t || "").trim(); if (x) ids.push(store.addNote(x).id); }
      store.set("setup_notes", ids);
      return send(res, 200, { notes: store.notes() });
    }
    if (p === "/api/settings/plane" && m === "POST") {
      const b = await body(req);
      const projects = [...new Set((Array.isArray(b.projects) ? b.projects : []).map((x) => String(x).toUpperCase().replace(/[^A-Z0-9]/g, "")).filter((x) => x.length >= 2 && x.length <= 16))].slice(0, 20);
      settings.set({ plane: { projects } }); return send(res, 200, meOut());
    }
    // the names people call this person in group chats (filled in by jdot; the person can remove or add)
    if (p === "/api/names" && m === "GET") return send(res, 200, { names: engine.names() });
    if (p === "/api/names" && m === "POST") {
      const b = await body(req);
      if (b.add) { for (const n of String(b.add).split(/[,،\n]/)) engine.addName(n, "you"); }
      if (b.remove) {
        engine.removeName(b.remove);
        const left = (settings.get().prefs.names || []).filter((x) => x.replace(/^@/, "").toLowerCase() !== String(b.remove).replace(/^@/, "").toLowerCase());
        settings.set({ prefs: { names: left } });
      }
      return send(res, 200, { names: engine.names() });
    }
    if (p === "/api/settings/prefs" && m === "POST") {
      const b = await body(req);
      if (b.quietMinutes != null) {
        const v = Math.round(Number(b.quietMinutes));
        if (!(v >= 1 && v <= 30)) return err(res, 400, "1–30 minutes");
        settings.set({ prefs: { quietMinutes: v } });
      }
      if (b.names != null) {
        const names = (Array.isArray(b.names) ? b.names : String(b.names).split(/[,،\n]/)).map((n) => String(n).trim().slice(0, 40)).filter(Boolean).slice(0, 10);
        settings.set({ prefs: { names } });
      }
      if (b.appLang === "en" || b.appLang === "fa") settings.set({ prefs: { appLang: b.appLang } });
      if ((b.summaryLang === "en" || b.summaryLang === "fa") && b.summaryLang !== settings.get().prefs.summaryLang) {
        settings.set({ prefs: { summaryLang: b.summaryLang } });
        engine.resummarizeToday(); // today's open chats are summarised again, in the new language
      }
      return send(res, 200, meOut());
    }
    if (p === "/api/reminders" && m === "GET") return send(res, 200, { reminders: store.upcoming() });
    if ((r = p.match(/^\/api\/items\/(\d+)\/reminders$/)) && m === "POST") {
      const it = store.item(r[1]); const b = await body(req); const due = Number(b.due); const now = Date.now() / 1000;
      if (!it || !Number.isFinite(due) || due < now - 60 || due > now + 365 * 86400) return err(res, 400, "bad time");
      const title = String(b.title || "").trim().slice(0, 140) || `Follow up: ${it.sender}`;
      const rem = store.addReminder({ item_id: it.id, title, kind: "followup", due, fire_at: due, auto: 0 });
      return send(res, 200, { id: rem.id, item: itemOut(it.id) });
    }
    if ((r = p.match(/^\/api\/reminders\/(\d+)\/(dismiss|snooze|cancel)$/)) && m === "POST") {
      const rem = store.reminder(r[1]); if (!rem) return err(res, 404, "not found");
      if (r[2] === "snooze") {
        const mins = Math.max(1, Math.min(Number((await body(req)).minutes) || 10, 1440));
        store.setReminder(rem.id, { status: "scheduled", fire_at: Date.now() / 1000 + mins * 60 });
      } else store.setReminder(rem.id, { status: r[2] === "dismiss" ? "done" : "cancelled" });
      broadcast("reminder_closed", { id: rem.id });
      if (rem.item_id) broadcast("item", { id: rem.item_id });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/stream" && m === "GET") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify(meOut())}\n\n`);
      for (const ev of engine.firedReminders()) res.write(`event: reminder\ndata: ${JSON.stringify(ev)}\n\n`); // rang while the window was closed
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    return err(res, 404, "not found");
  }

  function afterLogin(user) {
    // a different Tempo account on this computer starts from an empty inbox
    const who = (user.email || user.name || "").toLowerCase();
    // the same person back within a day after signing out gets their messages back; anyone else starts empty
    const back = store.unpark(who);
    if (!back && store.get("account") && store.get("account") !== who) store.wipe();
    store.set("account", who);
    engine.setState({ tempo: "connecting", error: "" });
    engine.kick();
    broadcast("auth", { signedIn: true });
    onAuth?.(user);
  }

  async function callback(req, res, url) {
    const q = Object.fromEntries(url.searchParams);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    if (q.error) return res.end(page("Sign-in cancelled", "Tempo didn't sign you in. Go back to jdot and try again.", false));
    try {
      const user = await tempo.finishLogin({ code: q.code, state: q.state, token: q.access_token || q.token });
      afterLogin(user);
      res.end(page("You’re signed in", `jdot is connected to Tempo as ${String(user.name).replace(/[<>&"]/g, "")}. You can close this tab.`, true));
    } catch (e) {
      res.end(page("Sign-in didn’t finish", String(e.message || e).replace(/[<>&"]/g, ""), false));
    }
  }

  function staticFile(res, rel) {
    const file = path.normalize(path.join(uiDir, rel));
    if (!file.startsWith(uiDir + path.sep)) return err(res, 404, "not found");
    fs.readFile(file, (e, buf) => {
      if (e) return err(res, 404, "not found");
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff" });
      res.end(buf);
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    try {
      if (url.pathname === "/auth/callback") return await callback(req, res, url);
      if (url.pathname.startsWith("/api/")) { if (!authed(req)) return err(res, 401, "unauthorized"); return await api(req, res, url); }
      if (!authed(req)) { res.writeHead(403, { "Content-Type": "text/plain" }); return res.end("jdot"); }
      if (url.pathname === "/") return staticFile(res, "index.html");
      if (url.pathname.startsWith("/static/")) return staticFile(res, url.pathname.slice(8));
      return err(res, 404, "not found");
    } catch (e) {
      if (!res.headersSent) err(res, e.status || 500, e.status ? e.message : "Something went wrong.");
    }
  });

  return {
    key,
    get port() { return port; },
    listen: (wanted = 0) => new Promise((resolve, reject) => {
      server.once("error", (e) => (wanted && e.code === "EADDRINUSE" ? server.listen(0, "127.0.0.1") : reject(e)));
      server.listen(wanted, "127.0.0.1", () => { port = server.address().port; resolve(port); });
    }),
    close: () => new Promise((r) => { for (const c of clients) c.end(); server.close(() => r()); }),
    broadcast,
  };
}

module.exports = { createServer };
