'use strict';
/* piano mockups: vanilla JS, no deps. Everything here is fake data / fake timing. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- icons (Lucide paths, inline; Nuxt UI: i-lucide-*) ---------- */
const ICONS = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  sliders: '<path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="m2 2 20 20"/><path d="M6.7 6.7C3.9 8.5 2.4 11 2 12c1 2.5 4.5 7 10 7 1.7 0 3.2-.4 4.5-1.1M9.9 4.2A10 10 0 0 1 12 5c5.5 0 9 4.5 10 7-.4 1-1.2 2.4-2.4 3.7"/>',
  key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-2.93 1.41-1.41m11.32-11.32 1.41-1.41M2 12h2m16 0h2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  up: '<path d="m5 12 7-7 7 7M12 19V5"/>',
  stop: '<rect width="12" height="12" x="6" y="6" rx="1.5" fill="currentColor"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
  spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .62.62l4.353-1.32a2 2 0 0 0 .83-.5z"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  piano: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v10M15 4v10M9 14v6M15 14v6"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
};
const icon = (n, c = '') => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[n] || ''}</svg>`;
function hydrateIcons(root = document) {
  $$('svg[data-i]', root).forEach((s) => { s.classList.add('i'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = ICONS[s.dataset.i] || ''; s.removeAttribute('data-i'); });
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- theme (dark default) ---------- */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('piano-theme', t); } catch {}
  $$('[data-theme-toggle]').forEach((b) => { b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); b.setAttribute('aria-label', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'); });
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-theme-toggle]')) setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

/* ---------- toast (UToast) ---------- */
function toast(msg) {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = icon('ok') + `<span>${esc(msg)}</span>`;
  box.append(t); setTimeout(() => t.remove(), 3200);
}

/* ---------- copy buttons ---------- */
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]'); if (!b) return;
  const text = b.dataset.copy.startsWith('#') ? $(b.dataset.copy).textContent : b.dataset.copy;
  try { await navigator.clipboard.writeText(text); } catch {}
  const old = b.innerHTML; b.innerHTML = icon('check', 'sm') + '<span class="sr-only">Copied</span>';
  toast('Copied to clipboard'); setTimeout(() => { b.innerHTML = old; }, 1500);
});

/* ---------- mock-state switch (pressed buttons in .mockbar) ---------- */
function mockState(bar, initial) {
  let v = initial; const btns = $$('button', bar);
  const apply = () => btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.state === v)));
  bar.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { v = b.dataset.state; apply(); bar.dispatchEvent(new CustomEvent('mockchange', { detail: v })); } });
  apply(); return () => v;
}
const setBusy = (btn, busy, label) => {
  if (busy) { btn.dataset.html = btn.innerHTML; btn.innerHTML = icon('loader', 'spin') + `<span>${label}</span>`; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
  else { btn.innerHTML = btn.dataset.html; btn.disabled = false; btn.removeAttribute('aria-busy'); }
};

/* ---------- Sidebar (UDashboardSidebar) shared by chat + settings ---------- */
const CHATS = [
  ['c1', 'Refactor auth middleware', 'Today'], ['c2', 'Why is SQLite WAL growing?', 'Today'], ['c3', 'Draft Coolify healthcheck notes', 'Today'],
  ['c4', 'Effect v4 layer composition', 'Yesterday'], ['c5', 'Passkey UX on iOS Safari', 'Yesterday'],
  ['c6', 'Dockerfile multi-stage trim', 'Previous 7 days'], ['c7', 'SSE heartbeat vs Cloudflare idle', 'Previous 7 days'],
  ['c8', 'Rename migration for chat table', 'Previous 7 days'], ['c9', 'Explain node:sqlite busy_timeout', 'Previous 7 days'], ['c10', 'Regex for semver ranges', 'Previous 7 days'],
];
function mountSidebar(active) {
  const sb = $('#sidebar'); if (!sb) return;
  const groups = ['Today', 'Yesterday', 'Previous 7 days'];
  const list = groups.map((g, i) => `<section class="sb-group" aria-labelledby="g${i}"><h2 id="g${i}">${g}</h2><ul class="sb-list">${CHATS.filter((c) => c[2] === g).map(([id, t]) =>
    `<li><a class="sb-link" href="chat.html?c=${id}" title="${esc(t)}" ${active === id ? 'aria-current="page"' : ''}>${esc(t)}</a></li>`).join('')}</ul></section>`).join('');
  sb.innerHTML = `
    <div class="sb-head"><a class="brand" href="index.html"><span class="brand-mark">${icon('piano')}</span>piano</a>
      <button class="btn btn-ghost btn-icon only-mobile" type="button" data-menu-close aria-label="Close menu">${icon('x')}</button></div>
    <div class="sb-new"><a class="btn btn-outline btn-block" href="chat.html?new">${icon('plus', 'sm')}New chat</a></div>
    <nav class="sb-scroll" aria-label="Chats">${list}
      <!-- Projects: disabled placeholder (Phase 2) -->
      <div class="sb-projects" aria-disabled="true"><div>${icon('folder', 'sm')}<span>Projects <span class="badge">coming soon</span></span></div>
        <button class="btn btn-outline btn-sm" type="button" disabled>${icon('plus', 'sm')}New project</button></div>
    </nav>
    <!-- UDropdownMenu in #footer -->
    <div class="sb-foot"><div class="menu" id="usermenu" role="menu" hidden>
        <a href="settings.html" role="menuitem">${icon('sliders', 'sm')}Settings</a>
        <button type="button" role="menuitem" data-theme-toggle></button><hr>
        <a href="login.html" role="menuitem">${icon('out', 'sm')}Sign out</a></div>
      <button class="user-btn" type="button" id="userbtn" aria-haspopup="menu" aria-expanded="false" aria-controls="usermenu">
        <span class="avatar" aria-hidden="true">M</span><span class="who"><b>Owner</b><span>Claude subscription</span></span>${icon('down', 'sm')}</button></div>`;
  const bd = $('#backdrop'); let opener = null;
  const open = (o) => { sb.classList.toggle('open', o); bd.classList.toggle('open', o); document.body.style.overflow = o && innerWidth < 900 ? 'hidden' : ''; if (o) { opener = document.activeElement; $('.sb-link, .btn', sb)?.focus(); } else opener?.focus?.(); };
  document.addEventListener('click', (e) => { if (e.target.closest('[data-menu]')) open(true); if (e.target.closest('[data-menu-close]') || e.target === bd) open(false); });
  const ub = $('#userbtn'), um = $('#usermenu');
  const menu = (o) => { um.hidden = !o; ub.setAttribute('aria-expanded', String(o)); };
  ub.addEventListener('click', () => menu(um.hidden));
  document.addEventListener('click', (e) => { if (!e.target.closest('.sb-foot')) menu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!um.hidden) { menu(false); ub.focus(); } else if (sb.classList.contains('open')) open(false); } });
  matchMedia('(min-width: 900px)').addEventListener('change', () => open(false));
  setTheme(document.documentElement.dataset.theme);
  hydrateIcons(sb);
}

/* ---------- Chat page ---------- */
const FAKE_REPLY = 'Good question. Here is the short version: keep the grant cookie single-use and short-lived, check it inside `resolveUser`, and let the `hooks.before` guard restore the session requirement for every other path.\n\nIf you want, I can sketch the unit tests for lockout and replay next.';
const SUGGESTIONS = ['Explain how passkeys differ from passwords', 'Write a Dockerfile for a Nuxt 4 app', 'Review my SQL schema for chat history', 'Summarise the pi-durable resume flow'];
const assistantAvatar = `<span class="avatar" aria-hidden="true">${icon('spark')}</span>`;

function initChat() {
  const params = new URLSearchParams(location.search);
  const isNew = params.has('new'); const id = isNew ? null : (params.get('c') || 'c1');
  mountSidebar(id);
  const chat = CHATS.find((c) => c[0] === id);
  const title = $('#title'), body = $('#body'), msgs = document.createElement('div');
  msgs.className = 'msgs'; msgs.setAttribute('role', 'log'); msgs.setAttribute('aria-live', 'off'); msgs.setAttribute('aria-label', 'Conversation');
  const form = $('#prompt-form'), ta = $('#ta'), send = $('#send'), status = $('#status');
  let timer = null, streaming = false, streamEl = null;

  const scroll = () => body.scrollTo({ top: body.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' });
  const setStatus = (s) => { status.innerHTML = s === 'busy' ? '<span class="dot busy"></span>Responding…' : '<span class="dot live"></span>Connected'; };
  const setSendMode = (stop) => {
    send.type = stop ? 'button' : 'submit'; send.className = `btn ${stop ? 'btn-outline' : 'btn-solid'}`;
    send.setAttribute('aria-label', stop ? 'Stop generating' : 'Send message'); send.innerHTML = icon(stop ? 'stop' : 'up'); send.disabled = !stop && !ta.value.trim();
  };
  const userMsg = (t) => { const d = document.createElement('div'); d.className = 'msg msg-user'; d.textContent = t; return d; };
  const code = `<figure class="code"><figcaption><span>server/utils/auth.ts</span><button class="btn btn-ghost btn-sm" type="button" data-copy="#code1" aria-label="Copy code">${icon('copy', 'sm')}</button></figcaption>
<pre><code id="code1"><span class="tk-k">export const</span> <span class="tk-f">requireOwner</span> = (event) <span class="tk-k">=&gt;</span> {
  <span class="tk-k">const</span> session = <span class="tk-k">await</span> auth.api.<span class="tk-f">getSession</span>({ headers: event.headers })
  <span class="tk-k">if</span> (!session) <span class="tk-k">throw</span> <span class="tk-f">createError</span>({ statusCode: <span class="tk-s">401</span> })
  <span class="tk-c">// single owner: no role checks needed</span>
  <span class="tk-k">return</span> session.user
}</code></pre></figure>`;
  const asstHTML = (inner) => `${assistantAvatar}<div class="prose">${inner}</div>`;
  const richReply = () => { const d = document.createElement('div'); d.className = 'msg msg-asst'; d.innerHTML = asstHTML(`
    <!-- Reasoning block (UChatReasoning / UCollapsible) -->
    <details class="think"><summary>${icon('spark', 'sm')}Thought for 6 seconds${icon('down', 'sm')}</summary><div class="think-body"><p>The middleware is duplicated in three handlers. A single helper that throws a 401 keeps behaviour identical and is easy to unit test.</p><p>Single owner, so no role check is needed.</p></div></details>
    <p>I would pull the check into one helper and call it from every handler. It stays <strong>tiny</strong> because there is only one owner:</p>${code}
    <p>Then in each route:</p><ul><li>call <code>requireOwner(event)</code> first</li><li>drop the inline session checks</li><li>keep <code>/api/health</code> public</li></ul>`); return d; };

  function startStream(text) {
    streaming = true; setSendMode(true); setStatus('busy'); body.setAttribute('aria-busy', 'true');
    const d = document.createElement('div'); d.className = 'msg msg-asst';
    d.innerHTML = asstHTML('<p></p>'); const p = $('p', d); const caret = document.createElement('span'); caret.className = 'caret'; caret.setAttribute('aria-hidden', 'true');
    msgs.append(d); streamEl = d;
    const tokens = text.match(/\S+\s*/g); let i = 0, shown = '';
    const render = () => { p.textContent = shown; p.append(caret); };
    render(); scroll();
    timer = setInterval(() => {
      shown += tokens[i++]; render();
      if (i % 4 === 0) scroll();
      if (i >= tokens.length) finish(false);
    }, reduceMotion ? 5 : 45);
    d._shown = () => shown;
  }
  function finish(stopped) {
    clearInterval(timer); streaming = false; body.removeAttribute('aria-busy');
    if (streamEl) {
      const p = $('p', streamEl), txt = p.textContent; p.innerHTML = esc(txt).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n\n/g, '</p><p>');
      if (stopped) p.insertAdjacentHTML('beforeend', ' <span class="dimmed">(stopped)</span>');
      streamEl.setAttribute('aria-live', 'polite');
    }
    streamEl = null; setSendMode(false); setStatus('idle'); scroll();
  }
  function submit(text) {
    text = text.trim(); if (!text || streaming) return;
    $('#empty')?.remove(); if (!msgs.isConnected) body.firstElementChild.append(msgs);
    title.textContent = title.textContent === 'New chat' ? text.slice(0, 48) : title.textContent;
    msgs.append(userMsg(text)); ta.value = ''; autosize(); startStream(FAKE_REPLY);
  }
  const autosize = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 192) + 'px'; if (!streaming) send.disabled = !ta.value.trim(); };
  ta.addEventListener('input', autosize);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(ta.value); } });
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(ta.value); });
  send.addEventListener('click', () => { if (streaming) finish(true); });

  const inner = document.createElement('div'); inner.className = 'panel-inner'; body.append(inner);
  if (isNew) {
    title.textContent = 'New chat';
    inner.innerHTML = `<!-- Empty state (UChatMessages empty slot + chips as UButton) --><div class="empty" id="empty"><span class="brand-mark" style="width:2.75rem;height:2.75rem;border-radius:.8rem">${icon('piano')}</span>
      <h2>What are we working on?</h2><div class="chips" role="group" aria-label="Suggestions">${SUGGESTIONS.map((s) => `<button class="chip" type="button">${esc(s)}</button>`).join('')}</div></div>`;
    $$('.chip', inner).forEach((c) => c.addEventListener('click', () => submit(c.textContent)));
    setStatus('idle');
  } else {
    title.textContent = chat[1]; inner.append(msgs);
    msgs.append(userMsg('The auth checks are duplicated in every handler. What is the cleanest way to share them?'), richReply(), userMsg('Nice. Can you also explain how the setup grant cookie fits in?'));
    if (id === 'c1') startStream(FAKE_REPLY.replace('Good question. ', 'Sure. ')); else { setStatus('idle'); setSendMode(false); }
    body.scrollTop = body.scrollHeight;
  }
  if (!streaming) setSendMode(false);
  hydrateIcons();
}

/* ---------- Settings: summary only, links into the wizard ---------- */
function initSettings() { mountSidebar(null); $('#signout').addEventListener('click', () => { location.href = 'login.html'; }); hydrateIcons(); }

/* ---------- Setup wizard (first setup + re-setup) ---------- */
function mockGroups(bar, init, onChange) {
  const st = { ...init };
  const apply = () => $$('button', bar).forEach((b) => b.setAttribute('aria-pressed', String(st[b.dataset.group] === b.dataset.state)));
  bar.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; st[b.dataset.group] = b.dataset.state; apply(); onChange(b.dataset.group); });
  apply(); return st;
}
const PROVIDERS = { Anthropic: 'https://platform.claude.com/settings/keys', OpenAI: 'https://platform.openai.com/api-keys', OpenRouter: 'https://openrouter.ai/settings/keys' };
const MODEL_LIST = [['opus', 'Claude Opus', 'Most capable, best for hard problems'], ['sonnet', 'Claude Sonnet', 'Balanced speed and quality'], ['haiku', 'Claude Haiku', 'Fastest, for quick questions']];
const CLAUDE_ERRORS = {
  expired: ['That code expired', 'Codes only work for a few minutes. Start again to get a fresh one.'],
  noplan: ['No Pro or Max plan found', 'This Claude account has no Pro or Max subscription. Use another account, or switch to an API key.'],
  timeout: ['Sign-in timed out', 'No code was entered within 10 minutes, so the attempt was cancelled. Start again.'],
};
const howto = (title, body) => `<!-- Nuxt UI: UAlert variant=soft (HowTo.vue) --><div class="howto"><b>${icon('spark', 'sm')}${title}</b>${body}</div>`;
const modelPicker = (checked = 'opus') => `<fieldset class="models"><legend class="label" style="margin-bottom:.4rem">Model</legend><!-- URadioGroup variant=card -->
  ${MODEL_LIST.map(([v, n, d]) => `<label class="model"><input type="radio" name="model" value="${v}" ${v === checked ? 'checked' : ''}><span><b>${n}</b><span>${d}</span></span></label>`).join('')}</fieldset>
  <div class="field"><label for="think">Thinking level</label><select class="select" id="think" name="thinking"><option>Off</option><option selected>Medium</option><option>High</option></select><!-- USelectMenu --></div>`;
const secretField = (id, label, ph, extra = '') => `<div class="field"><label for="${id}">${label}</label><div class="input-wrap"><input class="input mono" id="${id}" name="${id}" type="password" autocomplete="off" spellcheck="false" placeholder="${ph}" ${extra}>
  <button class="btn btn-ghost btn-icon btn-sm" type="button" data-act="reveal" data-for="${id}" aria-label="Show" aria-pressed="false">${icon('eye', 'sm')}</button></div></div>`;

function initSetup() {
  const q = new URLSearchParams(location.search);
  const mount = $('#wizard'), stepsEl = $('#steps');
  const S = { resetup: q.get('mode') === 'resetup', step: 1, unlocked: false, stale: true, confirmed: false, kept: false, tab: 'claude', claude: 'idle', api: 'idle', changeConn: false, changeModel: false,
    pending: -1, passkeys: [{ n: 'iPhone', c: 'Nov 28, 2026', u: 'Today, 09:41' }, { n: 'MacBook Pro', c: 'Nov 28, 2026', u: 'Dec 3, 2026' }], from: q.get('from') };
  const deep = { passkey: 2, model: 3, default: 4 }[q.get('step')];
  const mock = mockGroups($('.mockbar'), { mode: S.resetup ? 'resetup' : 'first', unlock: 'ok', claude: 'ok', api: 'ok', session: 'stale' }, (g) => {
    if (g === 'mode' || g === 'session') { S.resetup = mock.mode === 'resetup'; S.stale = mock.session === 'stale'; reset(); } else if (g === 'unlock' && S.step === 1) render(); });
  function reset() { Object.assign(S, { unlocked: false, confirmed: false, claude: 'idle', api: 'idle', changeConn: false, changeModel: false, kept: false }); S.step = S.resetup ? (deep || 2) : (deep || 1); render(); }
  const go = (n) => { S.step = n; render(); };
  const LABELS = ['Unlock', 'Passkey', 'Connect', 'Model'];

  function render() {
    stepsEl.innerHTML = LABELS.map((l, i) => { const n = i + 1, done = n < S.step || (n === 1 && S.resetup); const lab = n === 1 && S.resetup ? 'Signed in' : l;
      return `<li class="${done ? 'done' : ''}" ${n === S.step ? 'aria-current="step"' : ''}><span>${n}. ${lab}</span></li>`; }).join('');
    mount.innerHTML = [null, step1, step2, step3, step4, done][S.step]();
    hydrateIcons(mount); const h = $('h2', mount); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    $$('.tab', mount).forEach((t) => t.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); S.tab = S.tab === 'claude' ? 'api' : 'claude'; render(); $('.tab[aria-selected=true]').focus(); } }));
  }
  const head = (t, sub) => `<h2 class="step-title">${t}</h2><p class="muted" style="margin-bottom:1rem">${sub}</p>`;
  const err = (t, p) => `<div class="alert alert-error" role="alert"><!-- UAlert color=error -->${icon('alert')}<div><strong>${t}</strong><p>${p}</p></div></div>`;

  function step1() {
    return head('Unlock setup', 'Prove you control this server.') + howto('Where to find the setup code',
      `<p>Open <b>Coolify → piano → Logs</b> and copy the <code>piano setup code:</code> line.</p><p>Recovering? Use the <code>SETUP_TOKEN</code> you set in Coolify → Environment.</p>`) +
      `<form class="stack" data-form="unlock" novalidate style="margin-top:1rem"><div id="unlock-err" aria-live="polite"></div>
      <div class="field"><label for="code">Setup code</label><input class="input mono" id="code" name="setup-code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-…" ${mock.unlock === 'locked' ? 'disabled' : ''}></div>
      <button class="btn btn-solid btn-lg btn-block" type="submit" ${mock.unlock === 'locked' ? 'disabled' : ''}>Unlock</button></form>`;
  }
  function pkList() {
    return `<ul class="gap-list" id="pklist" aria-label="Passkeys">${S.passkeys.map((p, i) => `<li class="row" data-i="${i}"><span class="avatar" aria-hidden="true">${icon('key', 'sm')}</span>
      <div class="grow"><b>${esc(p.n)}</b><small>Created ${p.c} · Last used ${p.u}</small></div>
      <div class="actions"><button class="btn btn-ghost btn-icon" type="button" data-act="rename" data-i="${i}" aria-label="Rename ${esc(p.n)}">${icon('pencil', 'sm')}</button>
      <button class="btn btn-ghost btn-icon" type="button" data-act="delete" data-i="${i}" aria-label="${S.passkeys.length < 2 ? 'Cannot delete the last passkey' : 'Delete ' + esc(p.n)}" ${S.passkeys.length < 2 ? 'disabled' : ''}>${icon('trash', 'sm')}</button></div></li>`).join('')}</ul>`;
  }
  const PK_HOWTO = howto('What is a passkey?', `<p>Saved by your device (Face&nbsp;ID, Touch&nbsp;ID, Windows&nbsp;Hello, or a password manager). Add one per device, e.g. phone + laptop.</p>`);
  function step2() {
    if (!S.resetup) return head('Create your passkey', 'This is how you sign in from now on.') + PK_HOWTO +
      `<form class="stack" data-form="passkey" style="margin-top:1rem"><div class="field"><label for="pkname">Passkey name</label><input class="input" id="pkname" name="passkey-name" value="iPhone" autocomplete="off" spellcheck="false" required></div>
      <button class="btn btn-solid btn-lg btn-block" type="submit">${icon('key')}Create passkey</button></form>`;
    if (S.stale && !S.confirmed) return head('Passkeys', 'Changing passkeys needs a recent sign-in.') + PK_HOWTO +
      `<div class="stack" style="margin-top:1rem"><div class="alert alert-info" role="status">${icon('shield')}<div><strong>Confirm it’s you</strong><p>Your session is a few days old. Confirm with your passkey to manage passkeys.</p></div></div>
      <button class="btn btn-solid btn-lg btn-block" type="button" data-act="confirm">${icon('key')}Confirm with your passkey</button></div>`;
    return head('Passkeys', 'Replace one by adding the new one first, then deleting the old.') + PK_HOWTO + `<div class="stack" style="margin-top:1rem">${pkList()}
      <button class="btn btn-outline btn-block" type="button" data-act="addpk">${icon('plus', 'sm')}Add another</button>
      <button class="btn btn-solid btn-lg btn-block" type="button" data-act="next">Continue</button></div>`;
  }
  function claudeArea() {
    const c = S.claude, e = CLAUDE_ERRORS[c];
    if (c === 'idle') return `<button class="btn btn-solid btn-lg btn-block" type="button" data-act="cstart">Connect Claude</button>`;
    if (c === 'starting') return `<button class="btn btn-solid btn-lg btn-block" type="button" disabled aria-busy="true">${icon('loader', 'spin')}Starting…</button>`;
    if (c === 'awaiting_code' || c === 'verifying') { const v = c === 'verifying'; return `<form class="stack" data-form="ccode" novalidate>
      <a class="btn btn-outline btn-lg btn-block" href="https://claude.ai" target="_blank" rel="noopener">Open claude.ai ${icon('external', 'sm')}</a>
      <div class="field"><label for="ccode">Paste the code claude.ai shows you</label><input class="input mono" id="ccode" name="claude-code" autocomplete="off" spellcheck="false" placeholder="Paste code…" ${v ? 'disabled' : ''}></div>
      <div class="btn-row"><button class="btn btn-ghost" type="button" data-act="ccancel" ${v ? 'disabled' : ''}>Cancel</button><button class="btn btn-solid" type="submit" ${v ? 'disabled aria-busy="true"' : ''}>${v ? icon('loader', 'spin') + 'Verifying…' : 'Verify'}</button></div></form>`; }
    if (c === 'connected') return `<div class="stack"><div class="alert alert-success" role="status">${icon('ok')}<div><strong>Claude subscription connected</strong><p>Usage is billed to your Pro or Max plan, not API credits.</p></div></div>
      <button class="btn btn-solid btn-lg btn-block" type="button" data-act="next">Continue</button></div>`;
    return `<div class="stack">${err(e[0], e[1])}<button class="btn btn-solid btn-lg btn-block" type="button" data-act="cstart">Try again</button></div>`;
  }
  function apiArea() {
    const prov = $('#prov')?.value || 'Anthropic', a = S.api;
    return `<form class="stack" data-form="api" novalidate><div class="field"><label for="prov">Provider</label><select class="select" id="prov" name="provider" data-act="prov">${Object.keys(PROVIDERS).map((p) => `<option ${p === (S.prov || prov) ? 'selected' : ''}>${p}</option>`).join('')}</select><!-- USelectMenu --></div>
      ${howto('Get an API key', `<p>Create a key in your provider’s console, then paste it below.</p><p><a href="${PROVIDERS[S.prov || prov]}" target="_blank" rel="noopener" id="getkey">Get a key from ${S.prov || prov} ${icon('external', 'sm')}</a></p>`)}
      ${secretField('akey', 'API key', 'sk-…', a === 'invalid' ? 'aria-invalid="true" aria-describedby="akey-e"' : '')}${a === 'invalid' ? `<p class="error-text" id="akey-e" role="alert">The provider rejected this key. Check it and try again.</p>` : ''}
      ${a === 'ok' ? `<div class="alert alert-success" role="status">${icon('ok')}<div><strong>Key verified</strong><p>Usage is billed to your provider account.</p></div></div><button class="btn btn-solid btn-lg btn-block" type="button" data-act="next">Continue</button>`
        : `<button class="btn btn-solid btn-lg btn-block" type="submit" ${a === 'verifying' ? 'disabled aria-busy="true"' : ''}>${a === 'verifying' ? icon('loader', 'spin') + 'Verifying…' : 'Verify'}</button>`}</form>`;
  }
  function connectTabs() {
    const claude = S.tab === 'claude';
    return `<!-- UTabs --><div class="tabs" role="tablist" aria-label="Access method">
      <button class="tab" role="tab" id="t-claude" type="button" data-act="tab" data-tab="claude" aria-selected="${claude}" tabindex="${claude ? 0 : -1}" aria-controls="tp">Claude subscription <span class="badge badge-primary">Recommended</span></button>
      <button class="tab" role="tab" id="t-api" type="button" data-act="tab" data-tab="api" aria-selected="${!claude}" tabindex="${claude ? -1 : 0}" aria-controls="tp">API key</button></div>
      <div role="tabpanel" id="tp" aria-labelledby="${claude ? 't-claude' : 't-api'}" class="stack">${claude ? howto('Before you start', `<p>Needs a Claude <b>Pro or Max</b> plan. Sign in on claude.ai and paste the code back here. Works from your phone, no terminal needed.</p>`) + claudeArea() + `
      <!-- UCollapsible --><details class="more"><summary>Already have a token?${icon('down', 'sm')}</summary><div>
        <p class="hint"><a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noopener">Install Claude Code</a>, run <code>claude setup-token</code>, and paste the token. <a href="https://code.claude.com/docs/en/authentication#generate-a-long-lived-token" target="_blank" rel="noopener">Docs</a></p>
        ${secretField('ctoken', 'Token', 'sk-ant-oat01-…')}<button class="btn btn-outline" type="button" data-act="ctoken">Use token</button></div></details>` : apiArea()}</div>`;
  }
  function step3() {
    if (S.resetup && !S.changeConn) return head('Model access', 'How piano reaches a model.') + `<div class="stack"><div class="conn">${icon('ok', 'lg')}<div><b>Claude subscription · connected</b><small>Connected 3 months ago · expires ~Sep 2027</small></div></div>
      <div class="btn-row"><button class="btn btn-outline btn-lg" type="button" data-act="reconnect">Reconnect</button><button class="btn btn-solid btn-lg" type="button" data-act="next">Keep</button></div></div>`;
    return head('Connect a model', 'Use your Claude subscription, or an API key.') + connectTabs();
  }
  function step4() {
    if (S.resetup && !S.changeModel) return head('Default model', 'New chats start with this model; existing chats keep theirs.') + `<div class="stack"><div class="conn">${icon('spark', 'lg')}<div><b>Claude Opus</b><small>Thinking: Medium</small></div></div>
      <div class="btn-row"><button class="btn btn-outline btn-lg" type="button" data-act="change">Change</button><button class="btn btn-solid btn-lg" type="button" data-act="finish">Keep</button></div></div>`;
    return head('Pick a default model', 'Choose what new chats use.') + howto('Good to know', `<p>New chats start with this model; existing chats keep theirs.</p>`) +
      `<form class="stack" data-form="model" style="margin-top:1rem">${modelPicker()}<button class="btn btn-solid btn-lg btn-block" type="submit">${S.resetup ? 'Save' : 'Finish setup'}</button></form>`;
  }
  function done() {
    const href = S.resetup ? (S.from === 'settings' ? 'settings.html' : 'chat.html?new') : 'chat.html?new';
    return `<div class="stack" style="justify-items:center;text-align:center"><span class="avatar" style="width:3rem;height:3rem">${icon('check', 'lg')}</span><h2 class="step-title">You’re all set</h2><p class="muted">piano is ready.</p>
      <a class="btn btn-solid btn-lg btn-block" href="${href}">${S.from === 'settings' ? 'Back to settings' : 'Start chatting'}</a></div>`;
  }

  /* delegated events */
  mount.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'SELECT') return; const a = b.dataset.act;
    if (a === 'next') go(S.step + 1);
    if (a === 'finish') go(5);
    if (a === 'change') { S.changeModel = true; render(); }
    if (a === 'reconnect') { S.changeConn = true; render(); }
    if (a === 'tab') { S.tab = b.dataset.tab; render(); $('.tab[aria-selected=true]').focus(); }
    if (a === 'reveal') { const inp = $('#' + b.dataset.for), show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.innerHTML = icon(show ? 'eye-off' : 'eye', 'sm'); b.setAttribute('aria-label', show ? 'Hide' : 'Show'); b.setAttribute('aria-pressed', String(show)); }
    if (a === 'confirm') { setBusy(b, true, 'Waiting for passkey…'); await wait(1300); S.confirmed = true; render(); }
    if (a === 'addpk') { setBusy(b, true, 'Waiting for passkey…'); await wait(1300); S.passkeys.push({ n: 'New passkey', c: 'Dec 5, 2026', u: 'Never' }); render(); toast('Passkey added'); }
    if (a === 'delete') { S.pending = +b.dataset.i; $('#confirm-name').textContent = S.passkeys[S.pending].n; $('#confirm').showModal(); }
    if (a === 'rename') { const row = b.closest('.row'), i = +b.dataset.i;
      row.innerHTML = `<form class="rename"><label class="sr-only" for="rn">Passkey name</label><input class="input" id="rn" name="name" value="${esc(S.passkeys[i].n)}" autocomplete="off" spellcheck="false" required><button class="btn btn-solid" type="submit">Save</button><button class="btn btn-ghost" type="button" data-act="cancelrn">Cancel</button></form>`;
      const f = $('form', row), inp = $('input', f); inp.focus(); inp.select(); f.addEventListener('submit', (ev) => { ev.preventDefault(); S.passkeys[i].n = inp.value.trim() || S.passkeys[i].n; render(); toast('Passkey renamed'); }); }
    if (a === 'cancelrn') render();
    if (a === 'cstart') { S.claude = 'starting'; render(); await wait(1000); S.claude = mock.claude === 'timeout' ? 'timeout' : 'awaiting_code'; render(); $('#ccode')?.focus(); }
    if (a === 'ccancel') { S.claude = 'idle'; render(); }
    if (a === 'ctoken') { const v = $('#ctoken').value.trim(); if (!v) { $('#ctoken').focus(); return; } setBusy(b, true, 'Verifying…'); await wait(1000); S.claude = 'connected'; render(); }
  });
  mount.addEventListener('change', (e) => { if (e.target.dataset.act === 'prov') { S.prov = e.target.value; const g = $('#getkey'); g.href = PROVIDERS[S.prov]; g.firstChild.textContent = `Get a key from ${S.prov} `; } });
  mount.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, k = f.dataset.form, btn = $('button[type=submit]', f);
    if (k === 'unlock') { const box = $('#unlock-err'), inp = $('#code'); box.innerHTML = ''; setBusy(btn, true, 'Checking…'); await wait(800); setBusy(btn, false);
      if (mock.unlock === 'locked') { box.innerHTML = err('Too many attempts', 'Setup is locked for 5 minutes. Wait, then try again.'); btn.disabled = true; return; }
      if (mock.unlock === 'wrong' || !inp.value.trim()) { inp.setAttribute('aria-invalid', 'true'); box.innerHTML = err('That code didn’t work', 'Copy the latest <code>piano setup code:</code> line from the logs. The code changes whenever the server restarts.'); inp.focus(); return; }
      go(2); }
    if (k === 'passkey') { setBusy(btn, true, 'Waiting for passkey…'); await wait(1500); go(3); }
    if (k === 'ccode') { if (!$('#ccode').value.trim()) { $('#ccode').focus(); return; } S.claude = 'verifying'; render(); await wait(1300); S.claude = { ok: 'connected', expired: 'expired', noplan: 'noplan', timeout: 'connected' }[mock.claude]; render(); }
    if (k === 'api') { S.api = 'verifying'; render(); await wait(1100); S.api = $('#akey').value.trim() ? 'ok' : 'invalid'; render(); if (S.api === 'invalid') $('#akey').focus(); }
    if (k === 'model') go(5);
  });
  const dlg = $('#confirm');
  $('#confirm-ok').addEventListener('click', () => { if (S.pending > -1) S.passkeys.splice(S.pending, 1); S.pending = -1; dlg.close(); render(); toast('Passkey deleted'); });
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  reset();
}

/* ---------- Auth: login ---------- */
function initLogin() {
  const mode = mockState($('.mockbar'), 'ok'); const b = $('#signin'), err = $('#err');
  const rec = $('#recovery'); $('#rec-btn').addEventListener('click', (e) => { rec.hidden = !rec.hidden; e.currentTarget.setAttribute('aria-expanded', String(!rec.hidden)); });
  b.addEventListener('click', async () => {
    err.hidden = true; setBusy(b, true, 'Waiting for passkey…'); $('#live').textContent = 'Waiting for passkey…'; await wait(1800);
    if (mode() === 'fail') { setBusy(b, false); err.hidden = false; $('#live').textContent = 'Sign in failed'; b.focus(); return; }
    b.innerHTML = icon('ok') + '<span>Signed in</span>'; $('#live').textContent = 'Signed in'; await wait(600); location.href = 'chat.html';
  });
}

/* ---------- boot ---------- */
document.addEventListener('DOMContentLoaded', () => {
  setTheme(document.documentElement.dataset.theme || 'dark');
  hydrateIcons();
  ({ chat: initChat, settings: initSettings, setup: initSetup, login: initLogin }[document.body.dataset.page] || (() => {}))();
});
