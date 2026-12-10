/* jdot inbox UI — vanilla JS, served by the app itself on 127.0.0.1. Everything here is the signed-in
   person's own Tempo events; there is no shared team inbox any more. */
(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const desk = window.jdot || null; // bridge exposed by the desktop app (preload)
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
  $$("[data-theme-set]").forEach((b) => b.addEventListener("click", () => {
    if (S.prefs.theme === b.dataset.themeSet || (!S.prefs.theme && b.dataset.themeSet === "dark")) return;
    const change = () => { S.prefs.theme = b.dataset.themeSet; savePrefs(); applyTheme(); };
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(change).ready.then(() => document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
      { duration: 560, easing: "cubic-bezier(.65, 0, .35, 1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
  }));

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
    const out = () => { if (t._gone) return; t._gone = true; if (calm()) return t.remove(); t.classList.add("out"); setTimeout(() => t.remove(), 220); };
    if (action) t.append(el("button", { type: "button", text: action.label, onclick: () => { action.run(); out(); } }));
    $("#toasts").append(t);
    setTimeout(out, action ? 7000 : 3500);
  }
  const isNarrow = () => matchMedia("(max-width: 760px)").matches;

  // ── motion helpers (everything is skipped when the computer asks for reduced motion) ──
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const EASE = "cubic-bezier(.22, 1, .36, 1)";
  // play a CSS entrance once: add the class, give children a cascade index, clean up afterwards
  function enter(node, cls = "enter", kids = false, ms = 900) {
    if (!node || calm()) return;
    if (kids) [...node.children].forEach((c, i) => c.style.setProperty("--i", Math.min(i, 10)));
    node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls);
    clearTimeout(node._enterT); node._enterT = setTimeout(() => node.classList.remove(cls), ms);
  }
  // FLIP: rows that moved glide from where they were; new rows rise in
  function flip(container, keyAttr, before, freshKey) {
    if (calm() || !before) return;
    container.querySelectorAll(".row").forEach((r) => {
      const k = r.dataset[keyAttr], old = before.get(k);
      if (old == null) { if (k !== String(freshKey)) r.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: EASE }); return; }
      const dy = old - r.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) r.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 360, easing: EASE });
    });
  }
  const rowTops = (container, keyAttr) => new Map([...container.querySelectorAll(".row")].map((r) => [r.dataset[keyAttr], r.getBoundingClientRect().top]));
  // the sidebar highlight slides to the selected tab
  const tabs = $(".tabs"), tabInd = el("span", { class: "tab-ind", "aria-hidden": "true" });
  tabs.prepend(tabInd); tabs.classList.add("has-ind");
  function moveTabInd(instant) {
    const t = $('.tabs .tab[aria-pressed="true"]'); if (!t) return;
    if (instant || calm()) tabInd.style.transition = "none";
    tabInd.style.transform = `translateY(${t.offsetTop}px)`; tabInd.style.height = `${t.offsetHeight}px`;
    if (instant || calm()) { void tabInd.offsetWidth; tabInd.style.transition = ""; }
  }
  addEventListener("resize", () => moveTabInd(true));
  addEventListener("focus", () => moveTabInd(true)); // the window may have opened hidden (at login), so measure again
  document.addEventListener("visibilitychange", () => { if (!document.hidden) moveTabInd(true); });
  // a number that changed gets a small bump
  function setCount(node, n) {
    const txt = n ? String(n) : "";
    if (node.textContent !== txt) { node.textContent = txt; if (txt && !calm()) { node.classList.remove("bump"); void node.offsetWidth; node.classList.add("bump"); } }
  }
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
    catch { showLogin("jdot couldn’t start its inbox. Quit and open it again."); return; }
    startStream();
    renderUpdate(S.me.update);
    if (!S.me.signedIn) { showLogin(S.me.status?.error || ""); return; }
    const firstShow = $("#app").hidden;
    $("#login").hidden = true; $("#app").hidden = false;
    if (firstShow) { enter($("#app"), "enter", false, 1100); requestAnimationFrame(() => moveTabInd(true)); }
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
    S.listMotion = quiet ? "flip" : "enter";
    if (S.view === "people") return loadPeople({ quiet });
    if (!quiet) { S.loading = true; renderList(); }
    try {
      const d = await api(`/api/items?view=${S.view}&q=${encodeURIComponent(S.q)}`);
      S.items = d.items; S.counts = d.counts;
    } catch { if (!quiet) toast("Couldn’t load messages. Try again."); }
    S.loading = false;
    renderList(); renderCounts();
    $("#list-sub").textContent = S.items.length ? `${S.items.length} conversation${S.items.length === 1 ? "" : "s"}` : "";
  }
  function renderCounts() {
    for (const k of ["open", "urgent", "direct", "comments", "people"]) setCount($(`.count[data-c="${k}"]`), S.counts[k] || 0);
    const unread = S.counts.unread || 0;
    document.title = unread ? `(${unread}) jdot` : "jdot";
    desk?.setBadge?.(unread);
  }
  const EMPTY = {
    open: ["Inbox zero", "No open messages. New ones from Tempo show up here automatically."],
    urgent: ["No urgent messages", "When one arrives you’ll also get a desktop notification."],
    direct: ["Nothing direct right now", "Private chats and things aimed at you show up here. Group messages stay in Open."],
    done: ["Nothing closed yet", "Messages marked “Done” collect here."],
    comments: ["No open comments", "Figma comments waiting on you show up here, one card per comment thread. They leave this list when you mark them Done or they’re resolved in Figma."],
    all: ["No messages yet", "Your first Telegram chat, Figma comment or Plane task from Tempo will show up here."],
  };
  function renderList(freshId) {
    const ul = $("#list");
    const focusedId = document.activeElement?.closest?.("#list .row")?.dataset.id;
    const before = S.listMotion === "flip" ? rowTops(ul, "id") : null;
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
            it.count > 1 && el("span", { class: "chip count-chip", text: `${it.count} messages` }),
            it.muted && el("span", { class: "chip", title: "Muted", text: "Muted" }),
            it.status === "done" && el("span", { class: "chip", text: "Done" }),
            !it.read && p !== "low" && el("span", { class: "sr-only", text: "Unread" }))));
      ul.append(el("li", {}, btn));
    }
    if (S.listMotion === "enter" && !calm()) { [...ul.querySelectorAll(".row")].forEach((r, i) => { r.style.setProperty("--i", Math.min(i, 12)); r.classList.add("enter"); }); S.listMotion = "flip"; }
    else flip(ul, "id", before, freshId);
    if (focusedId) $(`#list .row[data-id="${focusedId}"]`)?.focus();
  }
  function rowKeys(e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = $$("#list .row"); const i = rows.indexOf(e.currentTarget);
    const next = rows[i + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) { next.focus(); select(+next.dataset.id, { keepFocus: true }); }
  }
  const VIEW_NAMES = { open: "Open", urgent: "Urgent", direct: "Direct", comments: "Open comments", people: "People", done: "Done", all: "All messages" };
  function showViewName() { $("#crumb-view").textContent = VIEW_NAMES[S.view]; $("#list-title").textContent = VIEW_NAMES[S.view]; }
  $$(".tabs .tab").forEach((t) => t.addEventListener("click", () => {
    S.view = t.dataset.view; showViewName();
    $$(".tabs .tab").forEach((x) => x.setAttribute("aria-pressed", String(x === t)));
    moveTabInd();
    S.items = []; S.person = null;
    if (S.view === "people" || S.detailKind === "person") { S.selected = null; S.detail = null; S.detailKind = null; showDetailEmpty(); }
    loadList();
  }));
  function showDetailEmpty() {
    $("#composer").hidden = true;
    $("#detail").replaceChildren(el("div", { class: "empty" }, el("div", {}, el("strong", { text: S.view === "people" ? "Pick a person" : "Pick a conversation" }),
      S.view === "people" ? "See everything they asked you for, and what’s still pending." : "Its summary and messages show up here.")));
  }

  // ── People: what each person asked you for ──
  async function loadPeople({ quiet } = {}) {
    if (!quiet) { S.loading = true; S.people = []; renderPeople(); }
    try { const d = await api("/api/people"); S.people = d.people; S.counts = d.counts; } catch { if (!quiet) toast("Couldn’t load people. Try again."); }
    S.loading = false; renderPeople(); renderCounts();
    if (S.person) loadPerson(S.person, { keep: true });
  }
  function renderPeople() {
    const ul = $("#list");
    const before = S.listMotion === "flip" ? rowTops(ul, "person") : null;
    ul.replaceChildren();
    const q = S.q.toLowerCase();
    const list = (S.people || []).filter((p) => !q || p.name.toLowerCase().includes(q));
    $("#list-sub").textContent = list.length ? `${list.length} ${list.length === 1 ? "person" : "people"}` : "";
    if (S.loading && !list.length) { for (let i = 0; i < 5; i++) ul.append(el("li", { class: "skeleton", "aria-hidden": "true" })); return; }
    if (!list.length) { ul.append(el("li", { class: "empty" }, el("div", {}, el("strong", { text: q ? "No one matches" : "No people yet" }), q ? `Nobody called “${S.q}”.` : "Everyone who writes to you shows up here."))); return; }
    for (const p of list) {
      const btn = el("button", { class: "row person-row", type: "button", "aria-current": String(S.person === p.name), dataset: { person: p.name },
        onclick: () => loadPerson(p.name), onkeydown: (e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return; e.preventDefault();
          const rows = $$("#list .row"), next = rows[rows.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1)];
          if (next) { next.focus(); loadPerson(next.dataset.person); }
        } },
        el("span", { class: "p-avatar", "aria-hidden": "true", text: initial(p.name) }),
        el("span", {},
          el("span", { class: "row-top" }, el("span", { class: "row-sender", dir: "auto", text: p.name }), p.last ? el("time", { class: "row-time", text: ago(p.last) }) : null),
          el("span", { class: "row-meta" }, p.open ? el("span", { class: "chip pending-chip", text: `${p.open} pending` }) : el("span", { class: "chip good-chip", text: "All clear" }),
            p.done ? el("span", { class: "chip", text: `${p.done} done` }) : null)));
      ul.append(el("li", {}, btn));
    }
    if (S.listMotion === "enter" && !calm()) { [...ul.querySelectorAll(".row")].forEach((r, i) => { r.style.setProperty("--i", Math.min(i, 12)); r.classList.add("enter"); }); S.listMotion = "flip"; }
    else flip(ul, "person", before);
  }
  async function loadPerson(name, { keep } = {}) {
    S.person = name; S.detailKind = "person"; S.selected = null;
    $$("#list .row").forEach((r) => r.setAttribute("aria-current", String(r.dataset.person === name)));
    $("#app").dataset.view = "detail"; $("#composer").hidden = true;
    let d; try { d = await api(`/api/people/${encodeURIComponent(name)}`); } catch { return; }
    if (S.person !== name) return;
    renderPerson(d, keep);
  }
  function goodToGoText(d) {
    const first = d.name.split(/\s+/)[0];
    const done = d.done.filter((r) => Date.now() / 1000 - r.done_at < 7 * 86400).slice(0, 8);
    return `Hi ${first}, ${done.length ? "all done:\n" + done.map((r) => `- ${r.text}`).join("\n") + "\n" : "everything you asked for is done. "}You’re good to go 👍`;
  }
  function renderPerson(d, keep) {
    const reqRow = (r, open) => el("li", { class: "req" + (open ? "" : " done") },
      el("button", { type: "button", class: "req-check", role: "checkbox", "aria-checked": String(!open), "aria-label": open ? `Mark done: ${r.text}` : `Mark not done: ${r.text}`,
        onclick: async (e) => {
          const li = e.currentTarget.closest(".req");
          if (open && !calm()) { li.classList.add("completing"); await new Promise((r2) => setTimeout(r2, 320)); }
          try { const nd = await api(`/api/requests/${r.id}`, { method: "POST", body: { status: open ? "done" : "open" } }); renderPerson(nd, true); loadPeople({ quiet: true }); }
          catch { li.classList.remove("completing"); toast("That didn’t work. Try again."); } } },
        open ? "" : icon("i-check")),
      el("div", { class: "req-body" },
        el("p", { class: "req-text", dir: "auto", text: r.text }),
        el("p", { class: "req-meta" }, `${r.where ? r.where + " · " : ""}${ago(open ? r.created : r.done_at)}`,
          r.item_id ? el("button", { type: "button", class: "link", onclick: () => select(r.item_id) }, "Open chat") : null)));
    const parts = [el("div", { class: "d-head" },
      el("div", { class: "d-title" },
        el("button", { class: "btn btn-ghost btn-s back", type: "button", onclick: goBack }, icon("i-back"), "Back to people"),
        el("div", { class: "person-head" }, el("span", { class: "p-avatar big", "aria-hidden": "true", text: initial(d.name) }),
          el("div", {}, el("h2", { tabindex: "-1", dir: "auto", text: d.name }),
            el("p", { class: "d-meta-text", text: d.open.length ? `${d.open.length} thing${d.open.length === 1 ? "" : "s"} waiting on you` : "Nothing pending" })))))];
    if (d.open.length && S.goodShown === d.name) S.goodShown = null;
    if (d.open.length) parts.push(el("div", { class: "card" }, el("p", { class: "card-label", text: `What ${d.name.split(/\s+/)[0]} asked for` }), el("ul", { class: "reqs" }, d.open.map((r) => reqRow(r, true)))));
    else {
      const aiOn = S.me?.ai?.provider === "claude";
      // celebrate only when it turns good (not on every live refresh)
      const celebrate = S.goodShown !== d.name; S.goodShown = d.name;
      parts.push(el("div", { class: "card good-card" + (celebrate ? " celebrate" : "") },
        el("div", { class: "good-mark", "aria-hidden": "true" }, icon("i-check")),
        el("div", {}, el("p", { class: "good-title", text: `You’re good to go with ${d.name.split(/\s+/)[0]}` }),
          el("p", { class: "good-sub", text: aiOn ? `Nothing ${d.name.split(/\s+/)[0]} asked for is pending.` : "Nothing found — connect Claude so jdot can pick out what people ask you for." }),
          el("button", { type: "button", class: "btn btn-s btn-primary", onclick: async () => {
            try { await navigator.clipboard.writeText(goodToGoText(d)); toast("Copied. Paste it in your chat with " + d.name.split(/\s+/)[0] + "."); } catch { toast("Couldn’t copy. Try again."); }
          } }, "Copy “you’re good to go” message"))));
    }
    if (!d.open.length && d.waiting.length && S.me?.ai?.provider !== "claude") parts.push(el("div", { class: "card" }, el("p", { class: "card-label", text: "Open messages" }),
      el("ul", { class: "reqs" }, d.waiting.map((w) => el("li", { class: "req" }, el("div", { class: "req-body" }, el("p", { class: "req-text", dir: "auto", text: w.text }),
        el("p", { class: "req-meta" }, `${w.where} · ${ago(w.created)}`, el("button", { type: "button", class: "link", onclick: () => select(w.id) }, "Open chat"))))))));
    if (d.done.length) parts.push(el("details", { class: "card done-card" }, el("summary", { class: "card-label", text: `Done in the last 2 weeks (${d.done.length})` }), el("ul", { class: "reqs" }, d.done.map((r) => reqRow(r, false)))));
    $("#detail").replaceChildren(...parts);
    if (!keep) { $("#detail-scroll").scrollTop = 0; enter($("#detail"), "enter", true); if (isNarrow()) $("#detail h2")?.focus(); }
  }
  let qTimer;
  $("#q").addEventListener("input", (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { S.q = e.target.value.trim(); S.view === "people" ? renderPeople() : loadList(); }, 250); });

  // ── detail ──
  async function select(id, { keepFocus } = {}) {
    saveDraft();
    S.selected = id; S.detailKind = "conv";
    $$("#list .row").forEach((r) => r.setAttribute("aria-current", String(+r.dataset.id === id)));
    $("#app").dataset.view = "detail";
    try { S.detail = await api(`/api/items/${id}`); }
    catch {
      $("#detail").replaceChildren(el("div", { class: "empty" }, el("div", {}, el("strong", { text: "Couldn’t open this message" }), "It may have been removed. Pick another one.")));
      $("#composer").hidden = true;
      return;
    }
    const row = $(`#list .row[data-id="${id}"]`);
    if (row && row.classList.contains("unread")) { row.classList.remove("unread"); loadList({ quiet: true }); }
    const it = S.items.find((x) => x.id === id); if (it) it.read = 1;
    renderDetail(); setupComposer(); enter($("#detail"), "enter", true);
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
        el("button", { class: "btn btn-s", type: "button", "aria-pressed": String(!!d.muted), title: d.muted ? "Notifications from this conversation are off" : "Stop notifications from this conversation",
          onclick: async () => { try { S.detail = await api(`/api/items/${d.id}/mute`, { method: "POST", body: { on: !d.muted } }); renderDetail(); loadList({ quiet: true }); toast(S.detail.muted ? "Muted. You won’t get notifications from this conversation." : "Unmuted."); } catch {} } },
          icon("i-mute"), d.muted ? "Unmute" : "Mute"),
        el("button", { class: "btn btn-s", type: "button", onclick: () => setItemStatus(d.status === "open" ? "done" : "open") }, icon("i-check"), d.status === "open" ? "Done" : "Reopen")));

    let ai;
    if (d.priority === "pending") ai = el("p", { class: "ai-pending", text: "jdot summarizes the whole conversation once it goes quiet for a couple of minutes, so your AI usage stays low." });
    else if (d.summary) ai = el("p", { class: "ai-summary", dir: "auto", text: d.summary });
    else { const on = S.me?.ai?.provider && S.me.ai.provider !== "off";
      ai = el("p", { class: "ai-pending" }, on ? "No summary yet. The messages are below." : "AI summaries are off. ",
        !on && el("button", { type: "button", class: "link", onclick: openSettings }, "Connect Claude")); }

    const parts = [head,
      el("div", { class: "card ai-card" }, el("p", { class: "card-label" }, icon("i-spark"), "Summary"), ai),
      threadCard(d),
      reminderCard(d)];
    if (d.notes?.length) parts.push(el("div", { class: "card" }, el("p", { class: "card-label", text: "Your notes" }),
      el("ol", { class: "timeline" }, d.notes.map((n) => el("li", { class: "tl note" },
        el("div", {}, el("div", { class: "tl-text" }, el("time", { text: ago(n.created), title: fmtDate.format(new Date(n.created * 1000)) })),
          el("div", { class: "tl-bubble", dir: "auto", text: n.text })))))));
    $("#detail").replaceChildren(...parts.filter(Boolean));
  }
  // every message of the conversation, oldest first, newest at the bottom
  function threadCard(d) {
    const msgs = d.messages || [];
    const label = msgs.length > 1 ? `Messages (${d.total > msgs.length ? `last ${msgs.length} of ${d.total}` : msgs.length})` : "Message";
    let lastSender = "";
    return el("div", { class: "card" },
      el("p", { class: "card-label", text: label }),
      el("ol", { class: "thread" }, msgs.map((m) => {
        const same = m.sender === lastSender; lastSender = m.sender;
        return el("li", { class: "msg" + (same ? " same" : "") + (m.status === "done" ? " done" : "") },
          !same && el("div", { class: "msg-head" }, el("strong", { dir: "auto", text: m.sender }),
            el("time", { datetime: new Date(m.created * 1000).toISOString(), title: fmtDate.format(new Date(m.created * 1000)), text: ago(m.created) })),
          m.subject && el("p", { class: "msg-subject", dir: "auto", text: m.subject }),
          el("p", { class: "msg-body", dir: "auto", text: m.body }));
      })));
  }
  function goBack() { saveDraft(); $("#app").dataset.view = "list"; ($(`#list .row[data-id="${S.selected}"]`) || (S.person && $$("#list .row").find((r) => r.dataset.person === S.person)))?.focus(); }
  async function setItemStatus(status, silent, id = S.selected) {
    try {
      const d = await api(`/api/items/${id}/status`, { method: "POST", body: { status } });
      if (S.selected === id) { S.detail = d; renderDetail(); }
      loadList({ quiet: true });
      if (!silent && status === "done") toast("Conversation marked done and moved out of Open.", { label: "Undo", run: () => setItemStatus("open", true, id) });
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
    if (st.tempo === "offline") { b.hidden = false; b.className = "banner error"; b.textContent = "Can’t reach Tempo right now. jdot keeps trying; anything that arrives meanwhile will show up once it’s back."; }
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
    es.addEventListener("status", (e) => { setStatus(JSON.parse(e.data)); if (!askBox.hidden) loadAsk(); });
    es.addEventListener("ask", (e) => { S.ask.busy = JSON.parse(e.data).busy; if (!askBox.hidden && !S.ask.busy) loadAsk(); });
    es.addEventListener("claude", (e) => { if (S.me) S.me.claude = JSON.parse(e.data); if (dlg.open) renderClaude(); });
    es.addEventListener("update", (e) => { const u = JSON.parse(e.data); if (S.me) S.me.update = u; renderUpdate(u); });
    es.addEventListener("auth", (e) => { const a = JSON.parse(e.data); if (a.signedIn !== !!S.me?.signedIn) boot(); });
    es.addEventListener("item", (e) => onItemEvent(JSON.parse(e.data)));
    es.addEventListener("triaged", (e) => { const d = JSON.parse(e.data); onItemEvent(d); if (d.notify) maybeNotify(d); });
    es.addEventListener("escalate", (e) => { const d = JSON.parse(e.data); onItemEvent(d); maybeNotify(d, true); });
    es.addEventListener("people", () => { if (S.view === "people") loadPeople({ quiet: true }); else loadList({ quiet: true }); });
    es.addEventListener("reminders", () => { loadReminders(); if (S.selected) refreshDetail(); });
    es.addEventListener("reminder", (e) => { const r = JSON.parse(e.data); showAlarm(r); loadReminders(); });
    es.addEventListener("reminder_closed", (e) => { closeAlarm(JSON.parse(e.data).id); loadReminders(); });
  }
  let listTimer;
  function onItemEvent(d) {
    if (!S.me?.signedIn) return;
    clearTimeout(listTimer);
    listTimer = setTimeout(async () => { await loadList({ quiet: true }); if (d.new && S.view !== "people") renderList(d.id); }, 150);
    if (d.id === S.selected && S.detailKind !== "person") refreshDetail();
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
    const msg = { id: 0, title: "Urgent — Test · jdot", body: "Notifications are working.", urgent: true, silent: !S.prefs.sound };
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
    setCount($("#rem-count"), n); setCount($("#rem-side-count"), n);
    $("#rem-btn").setAttribute("aria-label", n ? `Reminders, ${n} upcoming` : "Reminders");
    if ($("#reminders").open) renderReminderList();
  }
  function renderReminderList() {
    const ul = $("#rem-list");
    if (!S.reminders.length) { ul.replaceChildren(el("li", { class: "rem-empty", text: S.me?.ai?.provider && S.me.ai.provider !== "off" ? "No upcoming reminders. When a message mentions a time — “I’ll call you in an hour”, “send it by tonight” — jdot sets one automatically." : "No upcoming reminders. Use “Remind me” on any message. With AI turned on, jdot also sets them automatically from times people mention." })); return; }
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
      rows.length ? el("ul", { class: "rem-list" }, rows) : el("p", { class: "rem-empty", text: "No reminder for this conversation." }),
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
    renderClaude();
    renderNotes();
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
    else { st.textContent = c.installed ? "Claude Code is installed but not signed in." : "Claude Code isn’t installed yet. jdot installs it for you."; go.textContent = "Connect Claude"; }
    chip.textContent = using && c.loggedIn ? "On" : "Recommended";
    go.classList.toggle("btn-primary", !(using && c.loggedIn)); // turning it off is the quiet action
  }
  async function claudeSetup() { try { await api("/api/claude/setup", { method: "POST" }); } catch { toast("Couldn’t start. Try again."); } }
  $("#cl-go").addEventListener("click", async () => {
    const c = S.me?.claude || {}, using = S.me?.ai?.provider === "claude";
    try {
      if (using && c.loggedIn) { S.me = await api("/api/settings/ai", { method: "POST", body: { provider: "off" } }); toast("Claude is off for jdot."); renderSettings(); }
      else if (c.loggedIn) { S.me = await api("/api/settings/ai", { method: "POST", body: { provider: "claude" } }); toast("Claude is on. New messages will be summarized."); renderSettings(); }
      else claudeSetup();
    } catch { toast("That didn’t work. Try again."); }
  });
  $("#cl-cancel").addEventListener("click", () => api("/api/claude/cancel", { method: "POST" }).catch(() => {}));

  function openSettings() { if (!dlg.open) dlg.showModal(); renderSettings({ fill: true }); api("/api/claude/status", { method: "POST" }).then((c) => { if (S.me) { S.me.claude = c; renderClaude(); } }).catch(() => {}); }
  $("#open-accounts").addEventListener("click", openSettings);
  $("#acc-sync").addEventListener("click", async () => { try { await api("/api/retry", { method: "POST" }); toast("Syncing with Tempo…"); } catch {} });
  $("#acc-signout").addEventListener("click", signOut);
  // ── Ask jdot ──
  const askBox = $("#ask"), askLog = $("#ask-log"), askQ = $("#ask-q");
  const SUGGEST = ["What do I need to do today?", "What is Amir waiting on from me?", "Remind me to send the loops to Ale at 9pm", "Ale is my lead — treat his messages as urgent"];
  S.ask = { chat: [], busy: false, ready: false };
  function toggleAsk(open) {
    askBox.hidden = !open;
    $("#ask-side").setAttribute("aria-expanded", String(open));
    $("#ask-side").setAttribute("aria-pressed", String(open));
    if (open) { loadAsk(true); askQ.focus(); }
  }
  async function loadAsk(opening) { try { const d = await api("/api/ask"); if (opening) S.ask.shown = d.chat.length; S.ask.chat = d.chat; S.ask.ready = d.ready; S.ask.busy = d.busy; renderAsk(); } catch {} }
  const PREF_TEXT = {
    notify: { all: "Notify me about every message", urgent: "Notify me only about urgent messages", off: "Turn notifications off" },
    sound: { true: "Turn the urgent sound on", false: "Turn the urgent sound off" },
    ring: { true: "Ring for reminders", false: "Don’t ring for reminders" },
    theme: { dark: "Switch to the dark theme", light: "Switch to the light theme" },
  };
  function actionText(a) {
    switch (a.type) {
      case "add_reminder": return [icon("i-bell"), `Reminder: ${a.title}`, el("span", { class: "act-sub", text: when(a.due) })];
      case "cancel_reminder": return [icon("i-bell"), `Cancel reminder: ${a.title}`];
      case "remember": return [icon("i-spark"), "Remember: ", el("span", { dir: "auto", text: `“${a.text}”` })];
      case "forget": return [icon("i-spark"), "Forget: ", el("span", { dir: "auto", text: `“${a.text}”` })];
      case "complete_request": return [icon("i-check"), `Done: ${a.text}`, el("span", { class: "act-sub", text: `asked by ${a.person}` })];
      case "mark_done": return [icon("i-check"), `Mark the conversation with ${a.label} done`];
      case "reopen": return [icon("i-check"), `Reopen the conversation with ${a.label}`];
      case "mute": return [icon("i-mute"), a.on ? `Mute ${a.label} (no notifications)` : `Unmute ${a.label}`];
      case "set_preference": return [icon("i-link"), a.key === "quiet_minutes" ? `Summarise chats after ${a.value} quiet minute${a.value === 1 ? "" : "s"}` : (PREF_TEXT[a.key] || {})[String(a.value)] || `${a.key}: ${a.value}`];
      default: return [a.type];
    }
  }
  // "[[c42]]" in an answer becomes a link to that conversation
  function richText(text, refs) {
    const out = [];
    String(text).split(/(\[\[c\d+\]\])/g).forEach((part) => {
      const m = part.match(/^\[\[c(\d+)\]\]$/);
      if (m) out.push(el("button", { type: "button", class: "conv-link", onclick: () => { select(+m[1]); if (isNarrow()) toggleAsk(false); } }, refs?.[m[1]] || "conversation"));
      else if (part) out.push(part);
    });
    return out;
  }
  function renderAsk() {
    const log = askLog; log.replaceChildren();
    if (!S.ask.ready) {
      log.append(el("div", { class: "ask-empty" }, el("p", { text: "Ask jdot uses your own Claude subscription." }),
        el("button", { type: "button", class: "btn btn-primary btn-s", onclick: () => openSettings() }, "Connect Claude")));
    } else if (!S.ask.chat.length) {
      log.append(el("div", { class: "ask-empty" },
        el("p", { text: "Ask about your chats and tasks, set reminders, tell jdot what matters to you, or change how it works." }),
        el("div", { class: "ask-suggest" }, SUGGEST.map((q, i) => el("button", { type: "button", class: "chip-btn", dir: "auto", style: `--i:${i}`, onclick: () => { askQ.value = q; $("#ask-form").requestSubmit(); } }, q)))));
    }
    S.ask.chat.forEach((c, i) => {
      const isNew = i >= (S.ask.shown ?? 0) ? " new" : "";
      if (c.role === "user") return log.append(el("div", { class: "bubble me" + isNew, dir: "auto", text: c.text }));
      if (c.role === "error") return log.append(el("div", { class: "bubble err" + isNew, role: "alert", text: c.text }));
      const acts = (c.actions || []).map((a, j) => el("div", { class: "act", dataset: { state: a.state }, style: `--i:${j}` },
        el("div", { class: "act-text" }, actionText(a)),
        a.state === "proposed"
          ? el("div", { class: "act-btns" },
              el("button", { type: "button", class: "btn btn-primary btn-s", onclick: () => applyAction(i, j) }, a.type === "add_reminder" ? "Add" : "Apply"),
              el("button", { type: "button", class: "btn btn-ghost btn-s", onclick: () => applyAction(i, j, true) }, "Skip"))
          : el("span", { class: "act-state" + (S.ask.just === `${i}:${j}` ? " just" : ""), text: a.state === "applied" ? "✓ Done" : "Skipped" })));
      log.append(el("div", { class: "bubble bot" + isNew }, el("div", { class: "bot-text", dir: "auto" }, richText(c.text, c.refs)), acts.length > 0 && el("div", { class: "acts" }, acts)));
    });
    S.ask.shown = S.ask.chat.length;
    if (S.ask.busy) log.append(el("div", { class: "bubble bot typing", "aria-label": "jdot is thinking" }, el("span"), el("span"), el("span")));
    $("#ask-send").disabled = S.ask.busy || !S.ask.ready; askQ.disabled = !S.ask.ready;
    log.scrollTop = log.scrollHeight;
  }
  $("#ask-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = askQ.value.trim();
    if (!q || S.ask.busy) return;
    askQ.value = ""; askQ.style.height = "";
    S.ask.chat.push({ role: "user", text: q }); S.ask.busy = true; renderAsk();
    try { const d = await api("/api/ask", { method: "POST", body: { question: q, prefs: S.prefs } }); S.ask.chat = d.chat; }
    catch (ex) { S.ask.chat.push({ role: "error", text: ex.message }); }
    S.ask.busy = false; renderAsk(); askQ.focus();
  });
  askQ.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#ask-form").requestSubmit(); } });
  askQ.addEventListener("input", () => { askQ.style.height = "auto"; askQ.style.height = Math.min(askQ.scrollHeight, 140) + "px"; });
  async function applyAction(i, j, skip) {
    try {
      const d = await api("/api/ask/apply", { method: "POST", body: { msg: i, action: j, skip: !!skip } });
      S.ask.chat = d.chat; S.ask.just = `${i}:${j}`; setTimeout(() => { S.ask.just = null; }, 600);
      if (d.client) { // a window preference: apply it here
        S.prefs[d.client.key] = d.client.value; savePrefs(); applyTheme();
        $$('input[name="notify"]').forEach((r) => (r.checked = r.value === S.prefs.notify));
        $("#sound").checked = !!S.prefs.sound; $("#ring").checked = S.prefs.ring !== false;
      }
      renderAsk(); loadReminders(); loadList({ quiet: true }); if (S.selected) refreshDetail();
    } catch (ex) { toast(ex.message); loadAsk(); }
  }
  $("#ask-side").addEventListener("click", () => toggleAsk(askBox.hidden));
  $("#ask-close").addEventListener("click", () => { toggleAsk(false); $("#ask-side").focus(); });
  $("#ask-clear").addEventListener("click", async () => { try { S.ask.chat = (await api("/api/ask/clear", { method: "POST" })).chat; renderAsk(); } catch {} });

  // ── notes the AI uses + quiet minutes (in Tempo & AI) ──
  async function renderNotes() {
    let notes = []; try { notes = (await api("/api/notes")).notes; } catch {}
    $("#notes-list").replaceChildren(...(notes.length ? notes.map((n) => el("li", {},
      el("span", { dir: "auto", text: n.text }),
      el("button", { type: "button", class: "btn btn-ghost btn-s", "aria-label": `Remove note: ${n.text}`, onclick: async () => { await api(`/api/notes/${n.id}/delete`, { method: "POST" }).catch(() => {}); renderNotes(); } }, "Remove")))
      : [el("li", { class: "notes-empty", text: "No notes yet." })]));
    if (document.activeElement !== $("#quiet-min")) $("#quiet-min").value = S.me?.prefs?.quietMinutes || 2;
  }
  $("#notes-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const t = $("#notes-text").value.trim(); if (!t) return $("#notes-text").focus();
    try { await api("/api/notes", { method: "POST", body: { text: t } }); $("#notes-text").value = ""; renderNotes(); } catch (ex) { toast(ex.message); }
  });
  $("#quiet-min").addEventListener("change", async (e) => {
    try { S.me = await api("/api/settings/prefs", { method: "POST", body: { quietMinutes: Number(e.target.value) } }); toast(`Chats are summarised after ${S.me.prefs.quietMinutes} quiet minute${S.me.prefs.quietMinutes === 1 ? "" : "s"}.`); }
    catch (ex) { toast(ex.message); e.target.value = S.me?.prefs?.quietMinutes || 2; }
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
    if (u.status === "downloading") { go.disabled = true; go.textContent = `Downloading… ${pct}%`; $("#up-lead").textContent = "Downloading the new version. Keep jdot open."; }
    else if (u.status === "installing") { go.disabled = true; go.textContent = "Restarting jdot…"; $("#up-lead").textContent = "Installing. jdot will close and open again by itself in a few seconds."; }
    else {
      go.disabled = false; go.textContent = u.status === "error" ? "Try again" : "Update to new version";
      $("#up-lead").textContent = `jdot ${u.latest} is ready. You need to update to keep using jdot. It takes about a minute, and jdot restarts by itself.`;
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
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j" && !$("#app").hidden) { e.preventDefault(); toggleAsk(askBox.hidden); }
    if (e.key === "Escape" && !askBox.hidden && (document.activeElement === askQ || askBox.contains(document.activeElement))) { toggleAsk(false); $("#ask-side").focus(); return; }
    if (e.key === "Escape") {
      if (!menu.hidden) { toggleMenu(false); meBtn.focus(); }
      else if (isNarrow() && $("#app").dataset.view === "detail" && !typing) goBack();
    }
  });
  setInterval(() => { if (!$("#app").hidden) $$("#list time.row-time").forEach((t) => { const it = S.items.find((x) => x.id === +t.closest(".row").dataset.id); if (it) t.textContent = ago(it.created); }); }, 60000);

  applyTheme();
  boot();
})();
