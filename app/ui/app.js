/* teamdot inbox UI — vanilla JS, served by the app itself on 127.0.0.1. Everything here is the signed-in
   person's own Tempo events; there is no shared team inbox any more. */
(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const desk = window.teamdot || null; // bridge exposed by the desktop app (preload)
  if (desk) document.documentElement.classList.add("is-desktop", "platform-" + (desk.platform || "unknown"));

  const SOURCE = { telegram: "Telegram", figma: "Figma", plane: "Plane" };
  const OPEN_IN = { telegram: "Open in Telegram", figma: "Open in Figma", plane: "Open in Plane" };
  const PRIO = { high: "Urgent", normal: "Normal", low: "Low", pending: "Summary soon", unknown: "Not analyzed" };
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const fmtDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

  const S = {
    me: null, view: "open", q: "", items: [], counts: {}, selected: null, detail: null,
    drafts: new Map(), notified: new Set(), sending: false, loading: false, prefs: loadPrefs(),
  };

  function loadPrefs() {
    try { return Object.assign({ notify: "all", sound: true, ring: true }, JSON.parse(localStorage.getItem("td_prefs") || "{}")); }
    catch { return { notify: "all", sound: true, ring: true }; }
  }
  function savePrefs() { try { localStorage.setItem("td_prefs", JSON.stringify(S.prefs)); } catch {} }
  function applyTheme() {
    const t = S.prefs.theme || "dark"; // Tempo's default
    document.documentElement.dataset.theme = t;
    desk?.setTheme?.(t);
    $$("[data-theme-set]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeSet === t)));
  }
  $$("[data-theme-set]").forEach((b) => b.addEventListener("click", () => { S.prefs.theme = b.dataset.themeSet; savePrefs(); applyTheme(); }));

  // ── api (the app's own local server) ──
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || "GET", credentials: "same-origin",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; throw e; }
    return data;
  }

  // ── helpers ──
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(n.dataset, v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c));
    return n;
  };
  const icon = (id) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("class", "icon"); s.setAttribute("aria-hidden", "true"); const u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", "#" + id); s.append(u); return s; };
  const initial = (name) => (name || "?").trim().charAt(0).toUpperCase();
  const srcLabel = (s) => SOURCE[String(s || "").toLowerCase()] || (s ? s.charAt(0).toUpperCase() + s.slice(1) : "—");
  function ago(ts) {
    const d = (ts * 1000 - Date.now()) / 1000;
    const a = Math.abs(d);
    if (a < 45) return "just now";
    if (a < 3600) return rtf.format(Math.round(d / 60), "minute");
    if (a < 86400) return rtf.format(Math.round(d / 3600), "hour");
    if (a < 7 * 86400) return rtf.format(Math.round(d / 86400), "day");
    return fmtDate.format(new Date(ts * 1000));
  }
  function toast(text, action) {
    const t = el("div", { class: "toast", role: "status" }, el("span", { text }));
    if (action) t.append(el("button", { type: "button", text: action.label, onclick: () => { action.run(); t.remove(); } }));
    $("#toasts").append(t);
    setTimeout(() => t.remove(), action ? 7000 : 3500);
  }
  const isNarrow = () => matchMedia("(max-width: 760px)").matches;
  // "Group name" for groups, "Direct" for private chats; Figma file / Plane project when there's no chat
  // the priority chip only means something once AI is on (or Tempo sent one)
  const prioChip = (p) => (p === "unknown" && (!S.me?.ai?.provider || S.me.ai.provider === "off")) ? null : el("span", { class: "chip prio", dataset: { p }, text: PRIO[p] || p });
  const whereText = (it) => it.is_group ? (it.place || "Group") : it.source === "telegram" ? "Direct" : it.place || "";

  // ── sign in with Tempo ──
  function showLogin(msg) {
    $("#app").hidden = true; $("#login").hidden = false;
    const err = $("#l-error"); err.hidden = !msg; err.textContent = msg || "";
    $("#l-wait").hidden = true;
    const b = $("#l-start"); b.disabled = false; b.textContent = "Sign in with Tempo";
    if ($("#update").hidden) b.focus();
    S.items = []; S.selected = null; S.detail = null; S.counts = {}; desk?.setBadge?.(0);
  }
  async function startLogin() {
    const b = $("#l-start"); $("#l-error").hidden = true;
    b.disabled = true; b.textContent = "Opening your browser…";
    try { await api("/api/auth/start", { method: "POST" }); $("#l-wait").hidden = false; b.textContent = "Waiting for Tempo…"; }
    catch (e) { b.disabled = false; b.textContent = "Sign in with Tempo"; const err = $("#l-error"); err.hidden = false; err.textContent = e.message || "Couldn’t open your browser."; }
  }
  $("#l-start").addEventListener("click", startLogin);
  $("#l-reopen").addEventListener("click", startLogin);
  $("#l-token-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#l-error"), token = $("#l-token").value.trim(), btn = $("#l-token-go");
    if (!token) { err.hidden = false; err.textContent = "Paste the token first."; $("#l-token").focus(); return; }
    btn.disabled = true; btn.textContent = "Checking…"; err.hidden = true;
    try { await api("/api/auth/token", { method: "POST", body: { token } }); $("#l-token").value = ""; await boot(); }
    catch (ex) { err.hidden = false; err.textContent = ex.message; $("#l-token").focus(); }
    finally { btn.disabled = false; btn.textContent = "Connect with token"; }
  });

  // ── boot ──
  async function boot() {
    try { S.me = await api("/api/me"); }
    catch { showLogin("teamdot couldn’t start its inbox. Quit and open it again."); return; }
    startStream();
    renderUpdate(S.me.update);
    if (!S.me.signedIn) { showLogin(S.me.status?.error || ""); return; }
    $("#login").hidden = true; $("#app").hidden = false;
    const name = S.me.user?.name || "You";
    $("#me-name").textContent = name; $("#me-avatar").textContent = initial(name);
    $$('input[name="notify"]').forEach((r) => (r.checked = r.value === S.prefs.notify));
    $("#sound").checked = !!S.prefs.sound;
    $("#ring").checked = S.prefs.ring !== false;
    setStatus(S.me.status);
    await loadList();
    loadReminders();
  }

  // ── list ──
  async function loadList({ quiet } = {}) {
    if (!quiet) { S.loading = true; renderList(); }
    try {
      const d = await api(`/api/items?view=${S.view}&q=${encodeURIComponent(S.q)}`);
      S.items = d.items; S.counts = d.counts;
    } catch { if (!quiet) toast("Couldn’t load messages. Try again."); }
    S.loading = false;
    renderList(); renderCounts();
    $("#list-sub").textContent = S.items.length ? `${S.items.length} message${S.items.length === 1 ? "" : "s"}` : "";
  }
  function renderCounts() {
    for (const k of ["open", "urgent", "direct"]) { const n = S.counts[k] || 0; $(`.count[data-c="${k}"]`).textContent = n ? String(n) : ""; }
    const unread = S.counts.unread || 0;
    document.title = unread ? `(${unread}) teamdot` : "teamdot";
    desk?.setBadge?.(unread);
  }
  const EMPTY = {
    open: ["Inbox zero", "No open messages. New ones from Tempo show up here automatically."],
    urgent: ["No urgent messages", "When one arrives you’ll also get a desktop notification."],
    direct: ["Nothing direct right now", "Private chats and things aimed at you show up here. Group messages stay in Open."],
    done: ["Nothing closed yet", "Messages marked “Done” collect here."],
    all: ["No messages yet", "Your first Telegram chat, Figma comment or Plane task from Tempo will show up here."],
  };
  function renderList(freshId) {
    const ul = $("#list");
    const focusedId = document.activeElement?.closest?.("#list .row")?.dataset.id;
    ul.replaceChildren();
    if (S.loading && !S.items.length) { for (let i = 0; i < 6; i++) ul.append(el("li", { class: "skeleton", "aria-hidden": "true" })); return; }
    if (!S.items.length) {
      const [t, d] = S.q ? ["No results", `Nothing matches “${S.q}”.`] : EMPTY[S.view];
      ul.append(el("li", { class: "empty" }, el("div", {}, el("strong", { text: t }), d)));
      return;
    }
    for (const it of S.items) {
      const p = it.priority, where = whereText(it);
      const btn = el("button", {
        class: "row" + (it.read ? "" : " unread") + (it.id === freshId ? " fresh" : ""),
        type: "button", dataset: { p, id: it.id }, "aria-current": it.id === S.selected ? "true" : "false",
        onclick: () => select(it.id), onkeydown: rowKeys,
      },
        el("span", { class: "bar", "aria-hidden": "true" }),
        el("span", {},
          el("span", { class: "row-top" },
            el("span", { class: "row-sender", dir: "auto", text: it.sender || "—" }),
            el("time", { class: "row-time", text: ago(it.created), datetime: new Date(it.created * 1000).toISOString() })),
          el("span", { class: "row-summary", dir: "auto", text: it.summary || it.subject || it.body }),
          el("span", { class: "row-meta" },
            prioChip(p),
            el("span", { class: "chip src", dataset: { s: it.source }, text: srcLabel(it.source) }),
            where && el("span", { class: "chip" + (it.is_group ? " team-chip" : ""), dir: "auto", text: where }),
            it.status === "done" && el("span", { class: "chip", text: "Done" }),
            !it.read && p !== "low" && el("span", { class: "sr-only", text: "Unread" }))));
      ul.append(el("li", {}, btn));
    }
    if (focusedId) $(`#list .row[data-id="${focusedId}"]`)?.focus();
  }
  function rowKeys(e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = $$("#list .row"); const i = rows.indexOf(e.currentTarget);
    const next = rows[i + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) { next.focus(); select(+next.dataset.id, { keepFocus: true }); }
  }
  const VIEW_NAMES = { open: "Open", urgent: "Urgent", direct: "Direct", done: "Done", all: "All messages" };
  function showViewName() { $("#crumb-view").textContent = VIEW_NAMES[S.view]; $("#list-title").textContent = VIEW_NAMES[S.view]; }
  $$(".tabs .tab").forEach((t) => t.addEventListener("click", () => {
    S.view = t.dataset.view; showViewName();
    $$(".tabs .tab").forEach((x) => x.setAttribute("aria-pressed", String(x === t)));
    S.items = []; loadList();
  }));
  let qTimer;
  $("#q").addEventListener("input", (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { S.q = e.target.value.trim(); loadList(); }, 250); });

  // ── detail ──
  async function select(id, { keepFocus } = {}) {
    saveDraft();
    S.selected = id;
    $$("#list .row").forEach((r) => r.setAttribute("aria-current", String(+r.dataset.id === id)));
    $("#app").dataset.view = "detail";
    try { S.detail = await api(`/api/items/${id}`); }
    catch {
      $("#detail").replaceChildren(el("div", { class: "empty" }, el("div", {}, el("strong", { text: "Couldn’t open this message" }), "It may have been removed. Pick another one.")));
      $("#composer").hidden = true;
      return;
    }
    const row = $(`#list .row[data-id="${id}"]`);
    if (row && row.classList.contains("unread")) { row.classList.remove("unread"); S.counts.unread = Math.max(0, (S.counts.unread || 1) - 1); renderCounts(); }
    const it = S.items.find((x) => x.id === id); if (it) it.read = 1;
    renderDetail(); setupComposer();
    $("#detail-scroll").scrollTop = 0;
    if (!keepFocus && isNarrow()) $("#detail h2")?.focus();
  }

  function renderDetail() {
    const d = S.detail; if (!d) return;
    const where = whereText(d);
    const head = el("div", { class: "d-head" },
      el("div", { class: "d-title" },
        el("button", { class: "btn btn-ghost btn-s back", type: "button", onclick: goBack }, icon("i-back"), "Back to list"),
        el("h2", { tabindex: "-1", dir: "auto", text: d.sender || "—" }),
        el("div", { class: "d-meta" },
          prioChip(d.priority),
          el("span", { class: "chip src", dataset: { s: d.source }, text: srcLabel(d.source) }),
          where && el("span", { class: "chip" + (d.is_group ? " team-chip" : ""), dir: "auto", text: d.is_group ? `Group · ${where}` : where }),
          d.category && el("span", { class: "chip", text: d.category }),
          el("time", { datetime: new Date(d.created * 1000).toISOString(), title: fmtDate.format(new Date(d.created * 1000)), text: ago(d.created) }))),
      el("div", { class: "d-actions" },
        d.url && /^https?:\/\//.test(d.url) && el("a", { class: "btn btn-s", href: d.url, target: "_blank", rel: "noopener" }, icon("i-ext"), OPEN_IN[d.source] || "Open original"),
        el("button", { class: "btn btn-s", type: "button", onclick: () => setStatus(d.status === "open" ? "done" : "open") }, icon("i-check"), d.status === "open" ? "Done" : "Reopen")));

    let ai;
    if (d.priority === "pending") ai = el("p", { class: "ai-pending", text: "teamdot summarizes the whole conversation once it goes quiet for a couple of minutes, so your AI usage stays low." });
    else if (d.summary) ai = el("p", { class: "ai-summary", dir: "auto", text: d.summary });
    else { const on = S.me?.ai?.provider && S.me.ai.provider !== "off";
      ai = el("p", { class: "ai-pending" }, on ? "AI couldn’t summarize this message. The original is below." : "AI summaries are off. ",
        !on && el("button", { type: "button", class: "link", onclick: openSettings }, "Turn on AI")); }

    const parts = [head,
      el("div", { class: "card ai-card" }, el("p", { class: "card-label" }, icon("i-spark"), "Summary"), ai),
      el("div", { class: "card" },
        el("p", { class: "card-label", text: "Original message" }),
        d.subject && el("p", { class: "msg-subject", dir: "auto", text: d.subject }),
        el("p", { class: "msg-body", dir: "auto", text: d.body })),
      reminderCard(d)];
    if (d.notes?.length) parts.push(el("div", { class: "card" }, el("p", { class: "card-label", text: "Your notes" }),
      el("ol", { class: "timeline" }, d.notes.map((n) => el("li", { class: "tl note" },
        el("div", {}, el("div", { class: "tl-text" }, el("time", { text: ago(n.created), title: fmtDate.format(new Date(n.created * 1000)) })),
          el("div", { class: "tl-bubble", dir: "auto", text: n.text })))))));
    $("#detail").replaceChildren(...parts.filter(Boolean));
  }
  function goBack() { saveDraft(); $("#app").dataset.view = "list"; $(`#list .row[data-id="${S.selected}"]`)?.focus(); }
  async function setStatus(status, silent, id = S.selected) {
    try {
      const d = await api(`/api/items/${id}/status`, { method: "POST", body: { status } });
      if (S.selected === id) { S.detail = d; renderDetail(); }
      loadList({ quiet: true });
      if (!silent && status === "done") toast("Marked done and moved out of Open.", { label: "Undo", run: () => setStatus("open", true, id) });
    } catch { toast("Couldn’t change the status. Try again."); }
  }

  // ── private notes ──
  function setupComposer() { $("#composer").hidden = false; $("#c-text").value = S.drafts.get(S.detail.id) || ""; $("#c-error").hidden = true; syncComposer(); }
  // the note box stays one line until you click into it or it has text, so the message keeps the room
  const syncComposer = () => $("#composer").classList.toggle("has-text", !!$("#c-text").value.trim());
  $("#c-text").addEventListener("input", syncComposer);
  function saveDraft() { if (S.detail && !$("#composer").hidden) S.drafts.set(S.detail.id, $("#c-text").value); }
  $("#c-text").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $("#composer").requestSubmit(); } });
  $("#composer").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (S.sending) return;
    const text = $("#c-text").value.trim(), err = $("#c-error");
    if (!text) { err.hidden = false; err.textContent = "The note is empty."; $("#c-text").focus(); return; }
    const id = S.detail.id;
    S.sending = true; err.hidden = true; $("#c-send").disabled = true;
    try {
      const d = await api(`/api/items/${id}/note`, { method: "POST", body: { text } });
      S.drafts.delete(id);
      if (S.selected === id) { S.detail = d; renderDetail(); $("#c-text").value = ""; syncComposer(); }
      toast("Note added.");
    } catch { err.hidden = false; err.textContent = "Couldn’t save the note. Your text is kept — try again."; }
    finally { S.sending = false; $("#c-send").disabled = false; }
  });

  // ── live stream from the app + Tempo status ──
  let es = null;
  const STATE_TEXT = { live: "Live", connecting: "Syncing…", offline: "Tempo offline", signed_out: "Signed out" };
  function setStatus(st) {
    if (!st) return;
    if (S.me) S.me.status = st;
    const c = $("#conn"), state = st.tempo === "live" ? "live" : st.tempo === "offline" ? "off" : "connecting";
    c.dataset.state = state;
    $(".conn-text", c).textContent = STATE_TEXT[st.tempo] || "Connecting…";
    c.title = st.tempo === "offline" ? `Can’t reach Tempo: ${st.error || "no connection"}. Click to try now.` : st.last_sync ? `Last synced ${ago(st.last_sync)}. Click to sync now.` : "Click to sync now.";
    const b = $("#banner");
    if (st.tempo === "offline") { b.hidden = false; b.className = "banner error"; b.textContent = "Can’t reach Tempo right now. teamdot keeps trying; anything that arrives meanwhile will show up once it’s back."; }
    else if (st.ai === "bad_key") { b.hidden = false; b.className = "banner"; b.replaceChildren("Your AI key was rejected, so new messages aren’t summarized. ", el("button", { type: "button", class: "link", onclick: openSettings }, "Check the key")); }
    else if (st.ai === "claude_auth") { b.hidden = false; b.className = "banner"; b.replaceChildren("Claude isn’t signed in on this computer any more, so new messages aren’t summarized. ", el("button", { type: "button", class: "link", onclick: () => { openSettings(); claudeSetup(); } }, "Sign in to Claude again")); }
    else if (st.ai === "claude_limit") { b.hidden = false; b.className = "banner"; b.textContent = "You’ve reached your Claude usage limit for now, so new messages aren’t summarized. Messages and notifications still arrive."; }
    else b.hidden = true;
    if ($("#accounts").open) renderSettings();
  }
  $("#conn").addEventListener("click", async () => { try { await api("/api/retry", { method: "POST" }); toast("Syncing with Tempo…"); } catch {} });

  function startStream() {
    if (es) return;
    es = new EventSource("/api/stream");
    es.addEventListener("hello", (e) => { const me = JSON.parse(e.data); if (S.me && S.me.signedIn && me.signedIn) { loadList({ quiet: true }); if (S.selected) refreshDetail(); } setStatus(me.status); });
    es.addEventListener("status", (e) => setStatus(JSON.parse(e.data)));
    es.addEventListener("claude", (e) => { if (S.me) S.me.claude = JSON.parse(e.data); if (dlg.open) renderClaude(); });
    es.addEventListener("update", (e) => { const u = JSON.parse(e.data); if (S.me) S.me.update = u; renderUpdate(u); });
    es.addEventListener("auth", (e) => { const a = JSON.parse(e.data); if (a.signedIn !== !!S.me?.signedIn) boot(); });
    es.addEventListener("item", (e) => onItemEvent(JSON.parse(e.data)));
    es.addEventListener("triaged", (e) => { const d = JSON.parse(e.data); onItemEvent(d); if (d.notify) maybeNotify(d); });
    es.addEventListener("escalate", (e) => { const d = JSON.parse(e.data); onItemEvent(d); maybeNotify(d, true); });
    es.addEventListener("reminders", () => { loadReminders(); if (S.selected) refreshDetail(); });
    es.addEventListener("reminder", (e) => { const r = JSON.parse(e.data); showAlarm(r); loadReminders(); });
    es.addEventListener("reminder_closed", (e) => { closeAlarm(JSON.parse(e.data).id); loadReminders(); });
  }
  let listTimer;
  function onItemEvent(d) {
    if (!S.me?.signedIn) return;
    clearTimeout(listTimer);
    listTimer = setTimeout(async () => { await loadList({ quiet: true }); if (d.new) renderList(d.id); }, 150);
    if (d.id === S.selected) refreshDetail();
  }
  async function refreshDetail() { try { const d = await api(`/api/items/${S.selected}`); if (d.id === S.selected) { S.detail = d; renderDetail(); } } catch {} }

  function maybeNotify(d, escalation) {
    // an escalation is the AI finding a conversation urgent after its first notification already went out
    const tag = (escalation ? "u" : "") + d.id;
    if (S.notified.has(tag)) return; S.notified.add(tag);
    const p = d.priority, mode = S.prefs.notify;
    if (mode === "off" || p === "low" || (mode === "urgent" && p !== "high")) return;
    const urgent = p === "high";
    if (document.hasFocus() && !desk?.isHidden?.()) {
      if (urgent) toast(`Urgent message from ${d.sender}`, { label: "Open", run: () => select(d.id) });
      if (urgent && S.prefs.sound) beep();
      return;
    }
    const where = d.is_group && d.place ? ` in ${d.place}` : "";
    const title = `${urgent ? "Urgent — " : ""}${d.sender}${where} · ${srcLabel(d.source)}`;
    const body = d.summary || "";
    if (desk?.notify) desk.notify({ id: d.id, title, body, urgent, silent: !(urgent && S.prefs.sound) });
    else if ("Notification" in window && Notification.permission === "granted") {
      const n = new Notification(title, { body, tag: "td-" + d.id, silent: !(urgent && S.prefs.sound) });
      n.onclick = () => { window.focus(); select(d.id); n.close(); };
    }
  }
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [880, 660].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        const t = ctx.currentTime + i * 0.16; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        o.start(t); o.stop(t + 0.15);
      });
    } catch {}
  }
  desk?.onOpenItem?.((id) => select(+id));

  // ── menu ──
  const meBtn = $("#me-btn"), menu = $("#me-menu");
  function toggleMenu(open) { menu.hidden = !open; meBtn.setAttribute("aria-expanded", String(open)); if (open) $('input[name="notify"]:checked', menu)?.focus(); }
  meBtn.addEventListener("click", () => toggleMenu(menu.hidden));
  document.addEventListener("click", (e) => { if (!menu.hidden && !e.target.closest(".menu-wrap")) toggleMenu(false); });
  $$('input[name="notify"]').forEach((r) => r.addEventListener("change", () => { S.prefs.notify = r.value; savePrefs(); }));
  $("#sound").addEventListener("change", (e) => { S.prefs.sound = e.target.checked; savePrefs(); });
  $("#ring").addEventListener("change", (e) => { S.prefs.ring = e.target.checked; savePrefs(); });
  $("#test-notify").addEventListener("click", () => {
    toggleMenu(false);
    const msg = { id: 0, title: "Urgent — Test · teamdot", body: "Notifications are working.", urgent: true, silent: !S.prefs.sound };
    if (desk?.notify) desk.notify(msg); else toast("Notifications only work in the desktop app.");
  });
  $("#menu-settings").addEventListener("click", () => { toggleMenu(false); openSettings(); });
  async function signOut() {
    if (!confirmSignOut()) return;
    try { await api("/api/auth/signout", { method: "POST" }); } catch {}
    $("#accounts").open && $("#accounts").close();
    S.me = { ...S.me, signedIn: false };
    showLogin();
  }
  // in-page confirmation (native confirm() would block the app); second click within 4 s signs out
  let soArmed = 0;
  function confirmSignOut() {
    if (Date.now() - soArmed < 4000) { soArmed = 0; return true; }
    soArmed = Date.now();
    toast("Signing out removes your messages and reminders from this computer. Click Sign out again to confirm.");
    return false;
  }
  $("#logout").addEventListener("click", () => { toggleMenu(false); signOut(); });

  // ── reminders ──
  const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
  const dayFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
  function when(ts) {
    const d = new Date(ts * 1000), now = new Date();
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.round((day - today) / 86400000);
    const dayLabel = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday" : dayFmt.format(d);
    return `${dayLabel} ${timeFmt.format(d)}`;
  }
  function remWhen(r) {
    if (r.status === "fired") return `Ringing — ${when(r.due)}`;
    if (r.fire_at > r.due + 30) return `Snoozed — rings ${when(r.fire_at)} (was due ${timeFmt.format(new Date(r.due * 1000))})`;
    if (r.fire_at < r.due - 30) return `${when(r.due)} · rings ${Math.round((r.due - r.fire_at) / 60)} min before`;
    return when(r.due);
  }
  const until = (ts) => { const m = Math.round((ts * 1000 - Date.now()) / 60000); return m <= 0 ? "now" : m < 60 ? `in ${m} min` : ago(ts); };
  S.reminders = [];
  async function loadReminders() {
    try { S.reminders = (await api("/api/reminders")).reminders; } catch { return; }
    const n = S.reminders.length;
    $("#rem-count").textContent = n ? String(n) : "";
    $("#rem-side-count").textContent = n ? String(n) : "";
    $("#rem-btn").setAttribute("aria-label", n ? `Reminders, ${n} upcoming` : "Reminders");
    if ($("#reminders").open) renderReminderList();
  }
  function renderReminderList() {
    const ul = $("#rem-list");
    if (!S.reminders.length) { ul.replaceChildren(el("li", { class: "rem-empty", text: S.me?.ai?.provider && S.me.ai.provider !== "off" ? "No upcoming reminders. When a message mentions a time — “I’ll call you in an hour”, “send it by tonight” — teamdot sets one automatically." : "No upcoming reminders. Use “Remind me” on any message. With AI turned on, teamdot also sets them automatically from times people mention." })); return; }
    ul.replaceChildren(...S.reminders.map((r) => el("li", { class: "rem", dataset: { status: r.status } },
      el("span", { class: "rem-title", dir: "auto", text: r.title }),
      el("span", { class: "rem-actions" },
        r.item_id && el("button", { class: "btn btn-ghost btn-s", type: "button", onclick: () => { $("#reminders").close(); select(r.item_id); } }, "Open"),
        el("button", { class: "btn btn-s", type: "button", onclick: () => reminderAction(r.id, "cancel") }, "Cancel")),
      el("span", { class: "rem-when", text: `${remWhen(r)}${r.sender ? " · " + r.sender : ""}` }))));
  }
  const openReminders = () => { $("#reminders").showModal(); renderReminderList(); loadReminders(); };
  $("#rem-btn").addEventListener("click", openReminders);
  $("#rem-side").addEventListener("click", openReminders);
  async function reminderAction(id, action, body) {
    try { await api(`/api/reminders/${id}/${action}`, { method: "POST", body: body || {} }); }
    catch { toast("Couldn’t update the reminder. Try again."); return false; }
    await loadReminders(); if (S.selected) refreshDetail(); return true;
  }
  function reminderCard(d) {
    const rows = (d.reminders || []).map((r) => el("li", { class: "rem", dataset: { status: r.status } },
      el("span", { class: "rem-title", dir: "auto", text: r.title }),
      el("span", { class: "rem-actions" }, el("button", { class: "btn btn-s", type: "button", onclick: () => reminderAction(r.id, "cancel") }, "Cancel")),
      el("span", { class: "rem-when", text: remWhen(r) })));
    const at = (h, m, addDays = 0) => { const t = new Date(); t.setDate(t.getDate() + addDays); t.setHours(h, m, 0, 0); return t.getTime() / 1000; };
    const add = async (due) => {
      try { const r = await api(`/api/items/${d.id}/reminders`, { method: "POST", body: { due } }); if (S.selected === d.id) { S.detail = r.item; renderDetail(); } loadReminders(); toast(`Reminder set for ${when(due)}.`); }
      catch { toast("That time doesn’t work. Pick a time in the future."); }
    };
    const tonight = at(21, 0), dtInput = el("input", { class: "input", type: "datetime-local", "aria-label": "Custom reminder time" });
    return el("div", { class: "card" },
      el("p", { class: "card-label" }, icon("i-bell"), "Reminders"),
      rows.length ? el("ul", { class: "rem-list" }, rows) : el("p", { class: "rem-empty", text: "No reminder for this message." }),
      el("div", { class: "remind-me", role: "group", "aria-label": "Remind me" },
        el("span", { class: "c-hint", text: "Remind me:" }),
        el("button", { class: "btn btn-s", type: "button", onclick: () => add(Date.now() / 1000 + 3600) }, "In 1 hour"),
        tonight > Date.now() / 1000 + 600 && el("button", { class: "btn btn-s", type: "button", onclick: () => add(tonight) }, "Tonight 21:00"),
        el("button", { class: "btn btn-s", type: "button", onclick: () => add(at(10, 0, 1)) }, "Tomorrow 10:00"),
        dtInput,
        el("button", { class: "btn btn-s", type: "button", onclick: () => { if (!dtInput.value) { dtInput.focus(); return; } add(new Date(dtInput.value).getTime() / 1000); } }, "Add")));
  }

  // alarm: rings until Dismiss / Snooze / Open
  const alarm = $("#alarm"); const alarmQueue = []; let ringTimer = null, ringStop = null, alarmCurrent = null;
  function ring() {
    stopRing();
    const play = () => { if (S.prefs.ring !== false) beep(); };
    play(); ringTimer = setInterval(play, 1400);
    ringStop = setTimeout(() => { clearInterval(ringTimer); ringTimer = setInterval(play, 6000); }, 60000);
  }
  function stopRing() { clearInterval(ringTimer); clearTimeout(ringStop); ringTimer = ringStop = null; }
  function showAlarm(r) {
    if (alarmCurrent?.id === r.id || alarmQueue.some((x) => x.id === r.id)) return;
    if (alarmCurrent) { alarmQueue.push(r); return; }
    alarmCurrent = r;
    $("#alarm-kicker").textContent = r.kind === "call" ? "Call" : r.kind === "deadline" ? "Deadline" : r.kind === "meeting" ? "Meeting" : "Reminder";
    $("#alarm-title").textContent = r.title;
    const late = r.due * 1000 < Date.now() - 60000;
    $("#alarm-when").textContent = late ? `Was due ${when(r.due)}` : `${when(r.due)} · ${until(r.due)}`;
    $("#alarm-body").textContent = r.summary ? `${r.sender ? r.sender + "’s message" : "Message"}${r.item_created ? " at " + timeFmt.format(new Date(r.item_created * 1000)) : ""}: ${r.summary}` : "";
    $("#alarm-open").hidden = !r.item_id;
    if (!alarm.open) alarm.showModal();
    $("#alarm-done").focus();
    ring();
    const body = late ? `Was due ${when(r.due)}` : `${when(r.due)} · ${until(r.due)}`;
    if (desk?.alarm) desk.alarm({ id: r.item_id || 0, title: `Reminder: ${r.title}`, body });
  }
  function closeAlarm(id) {
    if (alarmCurrent && id !== undefined && alarmCurrent.id !== id) { const i = alarmQueue.findIndex((x) => x.id === id); if (i >= 0) alarmQueue.splice(i, 1); return; }
    if (!alarmCurrent) return;
    stopRing(); alarmCurrent = null;
    const next = alarmQueue.shift();
    if (next) showAlarm(next);
    else if (alarm.open) { alarm.close(); ($(`#list .row[data-id="${S.selected}"]`) || $("#list .row") || $("#q")).focus(); }
  }
  async function alarmAct(action) {
    const r = alarmCurrent; if (!r) return;
    stopRing();
    const ok = await reminderAction(r.id, action === "open" ? "dismiss" : action, action === "snooze" ? { minutes: 10 } : undefined);
    if (!ok) { ring(); return; }
    if (action === "snooze") toast("Snoozed for 10 minutes.");
    closeAlarm(r.id);
    if (action === "open" && r.item_id) select(r.item_id);
  }
  $("#alarm-done").addEventListener("click", () => alarmAct("dismiss"));
  $("#alarm-snooze").addEventListener("click", () => alarmAct("snooze"));
  $("#alarm-open").addEventListener("click", () => alarmAct("open"));
  alarm.addEventListener("cancel", (e) => { e.preventDefault(); alarmAct("snooze"); }); // Esc = snooze, never a silent dismiss

  // ── Tempo & AI settings ──
  const dlg = $("#accounts");
  const STATE_LONG = { live: "Connected", connecting: "Syncing…", offline: "Can’t reach Tempo — retrying", signed_out: "Signed out" };
  async function renderSettings({ fill } = {}) {
    try { S.me = await api("/api/me"); } catch { return; }
    const m = S.me, u = m.user || {};
    $("#acc-tempo-who").textContent = `Signed in as ${u.name || "you"}${u.email ? ` (${u.email})` : ""}.`;
    $("#acc-tempo-state").textContent = STATE_LONG[m.status.tempo] + (m.status.tempo === "offline" && m.status.error ? ` · ${m.status.error}` : "");
    $("#acc-tempo-sync").textContent = m.status.last_sync ? `${ago(m.status.last_sync)} (${fmtDate.format(new Date(m.status.last_sync * 1000))})` : "Not yet";
    $("#acc-tempo-base").textContent = m.tempo.base.replace(/^https?:\/\//, "");
    $("#acc-version").textContent = `Version ${m.version}`;
    $("#ai-hint").textContent = m.ai.hasKey ? `Saved (ends ${m.ai.keyHint}). Paste a new key to replace it.` : "Stored encrypted on this computer and sent only to the AI provider.";
    $("#ai-key").placeholder = m.ai.hasKey ? "••••••••" + m.ai.keyHint.slice(1) : "sk-…";
    $("#ai-remove").hidden = !m.ai.hasKey;
    if (fill) $("#ai-key-box").open = m.ai.provider === "api";
    renderClaude();
    if (fill) { $("#ai-base").value = m.ai.base; $("#ai-model").value = m.ai.model; } // only when opened, never over typing
  }
  // ── "Use my Claude subscription" ──
  function renderClaude() {
    const c = S.me?.claude; if (!c) { $("#ai-claude").hidden = true; return; }
    const using = S.me.ai.provider === "claude";
    const st = $("#cl-status"), go = $("#cl-go"), cancel = $("#cl-cancel"), chip = $("#cl-chip");
    const who = [c.email, c.plan && c.plan.charAt(0).toUpperCase() + c.plan.slice(1)].filter(Boolean).join(" · ");
    cancel.hidden = c.step !== "login"; go.disabled = false; st.className = "cl-status";
    if (c.step === "checking") { st.textContent = "Checking Claude Code on this computer…"; go.disabled = true; go.textContent = "Connecting…"; }
    else if (c.step === "installing") { st.textContent = "Installing Claude Code from Anthropic. This takes a minute or two…"; go.disabled = true; go.textContent = "Installing…"; }
    else if (c.step === "login") { st.textContent = "A Terminal window opened and your browser is showing Claude’s sign-in page. Sign in there, then come back. This updates by itself."; go.disabled = true; go.textContent = "Waiting for sign-in…"; }
    else if (c.step === "error") { st.className = "cl-status err"; st.textContent = c.error; go.textContent = "Try again"; }
    else if (using && c.loggedIn) { st.className = "cl-status ok"; st.textContent = `✓ Connected to Claude${who ? ` (${who})` : ""}. New messages are summarized with your plan.`; go.textContent = "Stop using Claude"; }
    else if (c.loggedIn) { st.textContent = `Claude Code is signed in on this computer${who ? ` (${who})` : ""}.`; go.textContent = "Use Claude"; }
    else if (using) { st.className = "cl-status err"; st.textContent = "Claude Code isn’t signed in, so messages aren’t summarized."; go.textContent = "Sign in to Claude"; }
    else { st.textContent = c.installed ? "Claude Code is installed but not signed in." : "Claude Code isn’t installed yet. teamdot installs it for you."; go.textContent = "Connect Claude"; }
    chip.textContent = using && c.loggedIn ? "On" : "Recommended";
    go.classList.toggle("btn-primary", !(using && c.loggedIn)); // turning it off is the quiet action
  }
  async function claudeSetup() { try { await api("/api/claude/setup", { method: "POST" }); } catch { toast("Couldn’t start. Try again."); } }
  $("#cl-go").addEventListener("click", async () => {
    const c = S.me?.claude || {}, using = S.me?.ai?.provider === "claude";
    try {
      if (using && c.loggedIn) { S.me = await api("/api/settings/ai", { method: "POST", body: { provider: S.me.ai.hasKey ? "api" : "off" } }); toast("Claude is off for teamdot."); renderSettings(); }
      else if (c.loggedIn) { S.me = await api("/api/settings/ai", { method: "POST", body: { provider: "claude" } }); toast("Claude is on. New messages will be summarized."); renderSettings(); }
      else claudeSetup();
    } catch { toast("That didn’t work. Try again."); }
  });
  $("#cl-cancel").addEventListener("click", () => api("/api/claude/cancel", { method: "POST" }).catch(() => {}));

  function openSettings() { $("#ai-error").hidden = true; if (!dlg.open) dlg.showModal(); renderSettings({ fill: true }); api("/api/claude/status", { method: "POST" }).then((c) => { if (S.me) { S.me.claude = c; renderClaude(); } }).catch(() => {}); }
  $("#open-accounts").addEventListener("click", openSettings);
  dlg.addEventListener("close", () => { $("#ai-key").value = ""; });
  $("#acc-sync").addEventListener("click", async () => { try { await api("/api/retry", { method: "POST" }); toast("Syncing with Tempo…"); } catch {} });
  $("#acc-signout").addEventListener("click", signOut);
  $("#ai-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const key = $("#ai-key").value.trim(), err = $("#ai-error"), body = { base: $("#ai-base").value.trim(), model: $("#ai-model").value.trim() };
    if (key) body.key = key;
    else if (!S.me.ai.hasKey) { err.hidden = false; err.textContent = "Paste your API key first."; $("#ai-key").focus(); return; }
    try { S.me = await api("/api/settings/ai", { method: "POST", body }); err.hidden = true; $("#ai-key").value = ""; toast(key ? "AI key saved. New messages will be summarized." : "Saved."); renderSettings(); }
    catch (ex) { err.hidden = false; err.textContent = ex.message; }
  });
  $("#ai-remove").addEventListener("click", async () => {
    try { S.me = await api("/api/settings/ai", { method: "POST", body: { key: "" } }); toast("AI key removed."); renderSettings(); $("#ai-key").focus(); } catch {}
  });

  // ── required update ──
  function renderUpdate(u) {
    if (!u) return;
    const box = $("#update"), show = !!u.required;
    const was = !box.hidden;
    box.hidden = !show;
    $("#app").inert = show; $("#login").inert = show;
    if (!show) return;
    $("#up-from").textContent = u.current; $("#up-to").textContent = u.latest;
    const notes = String(u.notes || "").replace(/\r/g, "").trim();
    $("#up-notes").hidden = !notes; $("#up-notes").textContent = notes;
    const go = $("#up-go"), err = $("#up-error"), prog = $("#up-progress");
    err.hidden = u.status !== "error"; err.textContent = u.status === "error" ? `The update didn’t finish: ${u.error}` : "";
    prog.hidden = !["downloading", "installing"].includes(u.status);
    const pct = Math.round((u.progress || 0) * 100);
    $("#up-bar").style.width = pct + "%"; prog.setAttribute("aria-valuenow", String(pct));
    if (u.status === "downloading") { go.disabled = true; go.textContent = `Downloading… ${pct}%`; $("#up-lead").textContent = "Downloading the new version. Keep teamdot open."; }
    else if (u.status === "installing") { go.disabled = true; go.textContent = "Restarting teamdot…"; $("#up-lead").textContent = "Installing. teamdot will close and open again by itself in a few seconds."; }
    else {
      go.disabled = false; go.textContent = u.status === "error" ? "Try again" : "Update to new version";
      $("#up-lead").textContent = `teamdot ${u.latest} is ready. You need to update to keep using teamdot. It takes about a minute, and teamdot restarts by itself.`;
    }
    if (!was) go.focus();
  }
  $("#up-go").addEventListener("click", async () => { $("#up-go").disabled = true; try { await api("/api/update/install", { method: "POST" }); } catch (e) { renderUpdate({ ...(S.me?.update || {}), status: "error", error: e.message, required: true }); } });
  $("#acc-update").addEventListener("click", async () => {
    const b = $("#acc-update"); b.disabled = true; b.textContent = "Checking…";
    try { const u = await api("/api/update/check", { method: "POST" }); renderUpdate(u); if (!u.required) toast(`You have the latest version (${u.current}).`); }
    catch { toast("Couldn’t check for updates. Try again later."); }
    finally { b.disabled = false; b.textContent = "Check for updates"; }
  });

  // ── keyboard ──
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
    if (e.key === "/" && !typing && !$("#app").hidden) { e.preventDefault(); $("#q").focus(); }
    if (e.key === "Escape") {
      if (!menu.hidden) { toggleMenu(false); meBtn.focus(); }
      else if (isNarrow() && $("#app").dataset.view === "detail" && !typing) goBack();
    }
  });
  setInterval(() => { if (!$("#app").hidden) $$("#list time.row-time").forEach((t) => { const it = S.items.find((x) => x.id === +t.closest(".row").dataset.id); if (it) t.textContent = ago(it.created); }); }, 60000);

  applyTheme();
  boot();
})();
