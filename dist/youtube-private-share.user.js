// ==UserScript==
// @name         YouTube Private Share
// @namespace    https://github.com/jnarayan3039/youtubePrivateSharing
// @version      0.2.13
// @description  Share your Private YouTube videos with a list of emails via YouTube Studio
// @match        https://studio.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

const MAX_EMAILS = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseEmails(text) {
  const tokens = String(text ?? '').split(/[\s,;]+/).filter(Boolean).map(t => t.toLowerCase());
  if (tokens.length === 0) return { emails: [], error: 'Enter at least one email' };
  const bad = tokens.find(t => !EMAIL_RE.test(t));
  if (bad) return { emails: [], error: `Invalid email: ${bad}` };
  const emails = [...new Set(tokens)];
  if (emails.length > MAX_EMAILS) {
    return { emails: [], error: `Too many emails (${emails.length}); YouTube allows at most ${MAX_EMAILS}` };
  }
  return { emails, error: null };
}

function missingEmails(existing, wanted) {
  const have = new Set(existing.map(e => e.toLowerCase()));
  return wanted.filter(e => !have.has(e.toLowerCase()));
}

function createState(emails, videos, dryRun) {
  return {
    emails,
    dryRun,
    running: false,
    items: videos.map(v => ({ id: v.id, title: v.title, status: 'pending' })),
  };
}

function nextPending(state) {
  return state.items.find(i => i.status === 'pending') ?? null;
}

function markItem(state, id, status, reason) {
  return {
    ...state,
    items: state.items.map(i => {
      if (i.id !== id) return i;
      const next = { ...i, status };
      if (reason !== undefined) next.reason = reason;
      return next;
    }),
  };
}

function summary(state) {
  const out = { done: 0, skipped: 0, failed: 0, pending: 0 };
  for (const i of state.items) out[i.status]++;
  return out;
}

// A selector/page-structure failure will repeat on every video, so the run should pause.
function isStructuralFailure(result) {
  return result.status === 'failed' && /not found/i.test(result.reason || '');
}

// ALL YouTube Studio DOM knowledge lives here.
// STATUS: partly VERIFIED against live Studio markup (user dump, 2026-12-13):
//   visibility button  = ytcp-icon-button#select-button[aria-label="Edit video visibility status"] in ytcp-video-metadata-visibility
//   radios             = tp-yt-paper-radio-group#privacy-radios > tp-yt-paper-radio-button#private-radio-button
//   share privately    = button[aria-label="Share privately"]
// Still UNVERIFIED: email input, invitee chips, Save/Done buttons, saved toast.
// Verify with the console helper in content.js: `__ytShareDebug()` on a Studio page.
// Strategy: prefer visible text / aria-labels, fall back to Studio custom-element names.

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 10000, intervalMs = 200) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  return null;
}

// querySelectorAll that also descends into open shadow roots.
function deepQueryAll(selector, root = document) {
  const out = [...root.querySelectorAll(selector)];
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot && el.id !== 'ytshare-panel-host') out.push(...deepQueryAll(selector, el.shadowRoot));
  }
  return out;
}

const visible = el => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
const text = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
const label = el => `${el.getAttribute?.('aria-label') || ''} ${text(el)}`.trim();

function findByText(selector, re, root = document) {
  return deepQueryAll(selector, root).find(el => visible(el) && re.test(label(el))) || null;
}

// ---- Content (video list) page ----
function findVideoRows() {
  return deepQueryAll('ytcp-video-row');
}

const DURATION = /^\d{1,2}(:\d{2}){1,2}$/;
// The first /video/ link is the thumbnail, whose only text is the duration overlay.
function rowTitle(row) {
  const cands = [
    ...row.querySelectorAll('#video-title, a#video-title, [id="video-title"]'),
    ...row.querySelectorAll('a[href*="/video/"]'),
  ];
  for (const el of cands) {
    const t = (el.getAttribute('title') || text(el) || el.getAttribute('aria-label') || '').trim();
    if (t && !DURATION.test(t)) return t;
  }
  const img = row.querySelector('img[alt]');
  return img && !DURATION.test(img.alt) ? img.alt.trim() : '';
}

function rowInfo(row) {
  const link = row.querySelector('a[href*="/video/"]');
  const m = link && link.getAttribute('href').match(/\/video\/([^/]+)/);
  const vis = row.querySelector('.tablecell-visibility, [class*="visibility"]');
  return {
    id: m ? m[1] : null,
    title: rowTitle(row) || (m ? m[1] : ''),
    visibility: vis ? text(vis) : '',
  };
}

function findNextPageButton() {
  return deepQueryAll('#navigate-after, [aria-label="Next page"]').find(visible) || null;
}

// ---- Video edit page ----
function findVisibilityButton() {
  return deepQueryAll('[aria-label="Edit video visibility status"]').find(visible)
    || deepQueryAll('ytcp-video-metadata-visibility #select-button, ytcp-video-metadata-visibility ytcp-icon-button, ytcp-video-metadata-visibility')
    .find(visible)
    || findByText('button, ytcp-button, ytcp-dropdown-trigger, [role="button"]', /visibility/i)
    || findByText('ytcp-dropdown-trigger, ytcp-icon-button, button, [role="button"]', /^(private|public|unlisted)$/i);
}

function findPrivateRadio() {
  return deepQueryAll('#private-radio-button').find(visible)
    || deepQueryAll('tp-yt-paper-radio-button[name="PRIVATE"]').find(visible)
    || findByText('tp-yt-paper-radio-button, ytcp-radio-button, [role="radio"], label', /^private/i)
    || deepQueryAll('input[type="radio"]').find(r => visible(r) && /private/i.test(`${r.value} ${r.name} ${r.getAttribute('aria-label') || ''}`))
    || deepQueryAll('ytcp-dialog *, tp-yt-paper-dialog *').find(el => visible(el) && el.children.length === 0 && /^private$/i.test(text(el)))
    || null;
}

const radioChecked = el => !!el && (el.checked === true || el.hasAttribute('checked')
  || el.getAttribute('aria-checked') === 'true' || !!el.closest?.('[aria-checked="true"],[checked]'));

// No invitees yet: a "Share privately" button. Invitees already present (user screenshot
// 2026-12-13): "Privately shared with: N people" with an "Edit" button beneath it.
function findSharePrivatelyButton() {
  const direct = deepQueryAll('button[aria-label="Share privately"]').find(visible)
    || findByText('button, ytcp-button, a, [role="button"]', /share privately/i);
  if (direct) return direct;
  const note = deepQueryAll('*').find(el => visible(el) && el.children.length === 0 && /privately shared with/i.test(text(el)));
  for (let n = note, i = 0; n && i < 6; i++, n = n.parentElement || n.getRootNode?.().host) {
    const edit = deepQueryAll('button, ytcp-button, [role="button"]', n)
      .find(b => visible(b) && /^edit$/i.test(text(b) || b.getAttribute('aria-label') || ''));
    if (edit) return edit;
  }
  return null;
}

function findShareEmailInput() {
  return deepQueryAll('input').find(i => visible(i) && /add people|email|invite|name or email/i
    .test(`${i.getAttribute('aria-label') || ''} ${i.placeholder || ''}`)) || null;
}

function readInvitedEmails() {
  const dialog = deepQueryAll('ytcp-dialog, tp-yt-paper-dialog').filter(visible).pop();
  const found = (dialog ? text(dialog) : '').match(/[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+/g) || [];
  return [...new Set(found.map(e => e.toLowerCase()))];
}

function findSaveButton() {
  return deepQueryAll('ytcp-button, button, [role="button"]')
    .filter(el => visible(el) && /^(save|done)$/i.test(text(el))).pop() || null;
}

function findCancelButton() {
  return findByText('ytcp-button, button, [role="button"]', /^(cancel|close)$/i);
}

// True once Studio confirms the save: a "Changes saved"/"Video updated" toast, or the page Save button is gone/disabled.
function findSavedIndicator() {
  if (deepQueryAll('ytcp-toast, tp-yt-paper-toast, #toast').some(t => visible(t) && /saved|updated/i.test(text(t)))) return true;
  const b = findSaveButton();
  return !b || b.hasAttribute('disabled') || b.getAttribute('aria-disabled') === 'true';
}

// Studio automation shared by the Chrome extension and the Tampermonkey bundle.


let lastDiag = null;
function takeLastDiag() { const d = lastDiag; lastDiag = null; return d; }

async function scanPrivateVideos() {
  const seen = new Map();
  for (let page = 0; page < 200; page++) {
    const rows = await waitFor(() => findVideoRows().length, 15000);
    if (!rows) return { ok: false, error: 'No video list found. Open Studio > Content first.' };
    const firstId = rowInfo(findVideoRows()[0]).id;
    for (const row of findVideoRows()) {
      const info = rowInfo(row);
      if (info.id && /^private$/i.test(info.visibility)) seen.set(info.id, { id: info.id, title: info.title });
    }
    const next = findNextPageButton();
    if (!next || next.hasAttribute('disabled') || next.getAttribute('aria-disabled') === 'true') break;
    next.click();
    const moved = await waitFor(() => {
      const r = findVideoRows()[0];
      return r && rowInfo(r).id !== firstId;
    }, 10000);
    if (!moved) return { ok: false, error: 'Page did not advance while scanning' };
  }
  return { ok: true, videos: [...seen.values()] };
}

// Studio's custom buttons often ignore a bare .click(); send the full pointer sequence.
function realClick(el) {
  const r = el.getBoundingClientRect();
  const base = { bubbles: true, cancelable: true, composed: true, button: 0,
    clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) };
  const seq = [['pointerdown', 1], ['mousedown', 1], ['pointerup', 0], ['mouseup', 0], ['click', 0]];
  for (const [t, buttons] of seq) {
    const o = { ...base, buttons, detail: t === 'click' ? 1 : 0 };
    try {
      el.dispatchEvent(t.startsWith('pointer') ? new PointerEvent(t, { ...o, pointerId: 1, isPrimary: true, pointerType: 'mouse' }) : new MouseEvent(t, o));
    } catch (e) {
      if (t === 'click') el.click(); // never let event construction abort a run
    }
  }
}

function keyPress(el, key) {
  el.focus && el.focus();
  for (const t of ['keydown', 'keyup']) {
    el.dispatchEvent(new KeyboardEvent(t, { key, code: key === ' ' ? 'Space' : key, bubbles: true, composed: true, cancelable: true }));
  }
}

// Try several ways of activating a control; returns the first Private radio that appears.
async function activate(el) {
  const inner = el.shadowRoot && el.shadowRoot.querySelector('button, #button, [role="button"]');
  const attempts = [
    ['pointer-click', () => realClick(el)],
    ['inner-button', () => inner && realClick(inner)],
    ['native-click', () => el.click()],
    ['enter-key', () => keyPress(el, 'Enter')],
    ['space-key', () => keyPress(el, ' ')],
  ];
  const tried = [];
  for (const [name, fn] of attempts) {
    try { fn(); } catch (e) { tried.push(name + ':err'); continue; }
    const radio = await waitFor(findPrivateRadio, 2500);
    if (radio) return { radio, tried: tried.concat(name + ':ok') };
    tried.push(name);
  }
  return { radio: null, tried };
}

async function closeDialog() {
  const c = findCancelButton();
  if (c) c.click();
  await sleep(500);
}

async function shareVideo(emails, dryRun) {
  const vis = await waitFor(findVisibilityButton, 15000);
  if (!vis) { lastDiag = diagnose(); return { status: 'failed', reason: 'Visibility control not found' }; }
  const targets = [vis, ...deepQueryAll('ytcp-video-metadata-visibility #container, #visibility-text, ytcp-video-metadata-visibility')]
    .filter((t, i, a) => a.indexOf(t) === i);
  let radio = null; const log = [];
  for (const t of targets) {
    const r = await activate(t);
    log.push(t.tagName.toLowerCase() + '#' + t.id + '=>' + r.tried.join(','));
    if (r.radio) { radio = r.radio; break; }
  }
  if (!radio) { lastDiag = diagnose(); return { status: 'failed', reason: 'Visibility dialog not found [build 0.2.13; ' + log.join(' | ') + ']' }; }
  if (!radioChecked(radio)) { await closeDialog(); return { status: 'skipped', reason: 'not private' }; }
  const shareBtn = findSharePrivatelyButton();
  if (!shareBtn) { lastDiag = diagnose(); await closeDialog(); return { status: 'failed', reason: 'Share privately / Edit button not found' }; }
  shareBtn.click();
  const input = await waitFor(findShareEmailInput, 8000);
  if (!input) { lastDiag = diagnose(); await closeDialog(); return { status: 'failed', reason: 'Email input not found' }; }
  const before = readInvitedEmails(); // people already invited; must all survive
  const todo = missingEmails(before, emails);
  if (before.length + todo.length > MAX_EMAILS) { await closeDialog(); await closeDialog(); return { status: 'failed', reason: `would exceed ${MAX_EMAILS} invitees (${before.length} already + ${todo.length} new)` }; }
  if (todo.length === 0) { await closeDialog(); await closeDialog(); return { status: 'done', reason: 'already shared' }; }
  for (const e of todo) {
    input.focus();
    input.value = e;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    await sleep(300);
  }
  const after = readInvitedEmails();
  const lost = missingEmails(after, before);
  if (lost.length) { await closeDialog(); await closeDialog(); await closeDialog(); return { status: 'failed', reason: `aborted, existing invitee would be removed: ${lost.join(', ')}` }; }
  const still = missingEmails(after, emails);
  if (still.length) { await closeDialog(); return { status: 'failed', reason: `could not add: ${still.join(', ')}` }; }
  if (dryRun) { await closeDialog(); await closeDialog(); await closeDialog(); return { status: 'done', reason: 'dry run' }; }
  // Share dialog Done -> Visibility dialog Done -> page Save. Keep clicking the active
  // Done/Save until the page Save is disabled or gone (at most 4 clicks).
  let clicks = 0;
  for (; clicks < 4; clicks++) {
    const b = findSaveButton();
    if (!b) { if (clicks === 0) return { status: 'failed', reason: 'Save button not found' }; break; }
    if (b.hasAttribute('disabled') || b.getAttribute('aria-disabled') === 'true') break;
    realClick(b);
    await sleep(1500);
  }
  const saved = await waitFor(findSavedIndicator, 15000);
  if (!saved) { await closeDialog(); return { status: 'failed', reason: `could not confirm save (clicked Done/Save ${clicks}x)` }; }
  return { status: 'done' };
}

// Lists elements that look like visibility controls so selectors can be fixed from real markup.
function diagnose() {
  const out = ['build 0.2.13'];
  const re = /visibility|^private$|^public$|^unlisted$|share privately/i;
  for (const el of deepQueryAll('*')) {
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const a = el.getAttribute('aria-label') || '';
    if (!(re.test(a) || (el.children.length === 0 && re.test(t)))) continue;
    const chain = []; let n = el;
    for (let i = 0; i < 5 && n; i++, n = n.parentElement || (n.getRootNode && n.getRootNode().host)) {
      chain.push(n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (n.getAttribute && n.getAttribute('role') ? `[role=${n.getAttribute('role')}]` : ''));
    }
    out.push(`${el.tagName.toLowerCase()} | id:${el.id} | aria:${a} | text:${t.slice(0, 40)} | ${chain.join(' < ')}`);
  }
  out.push('--- clickable elements ---');
  const seen = new Set();
  for (const el of deepQueryAll('button, ytcp-button, ytcp-dropdown-trigger, ytcp-icon-button, [role="button"], [role="tab"]')) {
    if (!(el.offsetWidth || el.offsetHeight)) continue;
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    const line = `${el.tagName.toLowerCase()} | id:${el.id} | aria:${(el.getAttribute('aria-label') || '').slice(0, 40)} | text:${t}`;
    if (!seen.has(line)) { seen.add(line); out.push(line); }
    if (seen.size >= 80) break;
  }
  return out;
}

/* Tampermonkey UI + runner. Concatenated after the shared modules by build-userscript.mjs. */
(function () {
  console.log('[ytshare] userscript loaded');
  const KEY = 'ytshare_state';
  const EDIT = /\/video\/([^/]+)\/edit/;
  const load = () => { try { return JSON.parse(GM_getValue(KEY, 'null')); } catch { return null; } };
  const store = s => GM_setValue(KEY, JSON.stringify(s));
  const tabId = sessionStorage.getItem('ytshare_tab') || (sessionStorage.setItem('ytshare_tab', Math.random().toString(36).slice(2)), sessionStorage.getItem('ytshare_tab'));
  let scanned = [];

  // ---- runner: runs on every page load; the owner tab drives the queue ----
  async function tick() {
    const s = load();
    if (!s || !s.running || s.ownerTab !== tabId) return;
    const item = nextPending(s);
    if (!item) { store({ ...s, running: false }); return; }
    const m = location.pathname.match(EDIT);
    if (!m || m[1] !== item.id) { location.href = `https://studio.youtube.com/video/${item.id}/edit`; return; }
    let result;
    try { result = await shareVideo(s.emails, s.dryRun); }
    catch (e) { result = { status: 'failed', reason: String(e && e.message || e) }; }
    const cur = load();
    if (!cur || cur.runId !== s.runId) return;
    const after = markItem(cur, item.id, result.status, result.reason);
    const diag = takeLastDiag();
    if (diag) GM_setValue('ytshare_diag', diag.join('\n'));
    if (isStructuralFailure(result)) { store({ ...after, running: false }); return; }
    store(after);
    if (!after.running) return;
    const next = nextPending(after);
    if (!next) { store({ ...after, running: false }); return; }
    await sleep(3000 + Math.random() * 3000);
    if (load()?.running) location.href = `https://studio.youtube.com/video/${next.id}/edit`;
  }

  // ---- panel (shadow DOM so Studio styles don't leak in) ----
  const host = document.createElement('div');
  host.id = 'ytshare-panel-host';
  host.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (k === 'style') e.style.cssText = v; else if (k === 'class') e.className = v; else e[k] = v; }
    e.append(...kids); return e;
  };
  const style = h('style', { textContent: `
      .p{width:340px;background:#fff;color:#111;font:12px system-ui,sans-serif;border:1px solid #888;border-radius:8px;padding:8px;box-shadow:0 2px 10px #0004}
      textarea{width:100%;height:56px;box-sizing:border-box} button{margin:2px 2px 2px 0}
      .box{max-height:220px;overflow:auto;border:1px solid #ccc;margin:4px 0;padding:2px;white-space:pre-wrap}
      .err{color:#b00020}.done{color:#137333}.failed{color:#b00020}.skipped{color:#8a6d00}.hide{display:none}` });
  const dry = h('input', { id: 'dry', type: 'checkbox' });
  dry.checked = GM_getValue('ytshare_dry', true);
  dry.addEventListener('change', () => GM_setValue('ytshare_dry', dry.checked));
  const body = h('div', { id: 'body' },
    h('textarea', { id: 'emails', placeholder: 'emails, comma / space / newline separated (max 50)' }),
    h('div', { id: 'err', class: 'err' }),
    h('button', { id: 'scan', textContent: 'Scan (on Content page)' }),
    h('label', {}, dry, ' Dry run'),
    h('div', { id: 'videos', class: 'box' }),
    h('button', { id: 'start', textContent: 'Start' }), h('button', { id: 'pause', textContent: 'Pause' }),
    h('button', { id: 'resume', textContent: 'Resume' }), h('button', { id: 'stop', textContent: 'Stop' }),
    h('button', { id: 'diag', textContent: 'Diagnose' }),
    h('div', { id: 'dg', class: 'box', style: 'display:none;user-select:all' }),
    h('div', { id: 'sum' }), h('div', { id: 'log', class: 'box' }));
  root.append(style, h('div', { class: 'p' }, h('b', { textContent: 'YT Private Share ' }), h('button', { id: 'tg', textContent: '–' }), body));
  const $ = id => root.getElementById(id);
  const mount = () => document.documentElement.append(host);

  function refreshStart() {
    const { error } = parseEmails($('emails').value);
    $('err').textContent = $('emails').value.trim() && error ? error : '';
    const s = load();
    $('start').disabled = !!error || !root.querySelectorAll('#videos input:checked').length || !!(s && s.running);
  }
  $('emails').addEventListener('input', () => { GM_setValue('ytshare_emails', $('emails').value); refreshStart(); });
  $('tg').onclick = () => $('body').classList.toggle('hide');

  $('scan').onclick = async () => {
    $('videos').textContent = 'Scanning…';
    const r = await scanPrivateVideos();
    if (!r.ok) { $('videos').textContent = r.error; return; }
    scanned = r.videos;
    $('videos').replaceChildren();
    if (!scanned.length) { $('videos').textContent = 'No private videos found'; refreshStart(); return; }
    for (const v of scanned) {
      const l = document.createElement('label'); l.style.display = 'block';
      const c = document.createElement('input'); c.type = 'checkbox'; c.checked = true; c.value = v.id; c.onchange = refreshStart;
      l.append(c, ' ' + v.title); $('videos').append(l);
    }
    refreshStart();
  };

  $('start').onclick = () => {
    const { emails, error } = parseEmails($('emails').value);
    if (error) return;
    const ids = new Set([...root.querySelectorAll('#videos input:checked')].map(c => c.value));
    const s = { ...createState(emails, scanned.filter(v => ids.has(v.id)), $('dry').checked),
      running: true, runId: String(Date.now()), ownerTab: tabId };
    GM_setValue('ytshare_diag', '');
    store(s); tick();
  };
  $('pause').onclick = () => { const s = load(); if (s) store({ ...s, running: false }); };
  $('resume').onclick = () => { const s = load(); if (s) { store({ ...s, running: true, ownerTab: tabId }); tick(); } };
  $('stop').onclick = () => {
    const s = load(); if (!s) return;
    let n = { ...s, running: false };
    for (const i of n.items) if (i.status === 'pending') n = markItem(n, i.id, 'skipped', 'stopped');
    store(n);
  };
  $('diag').onclick = () => {
    const lines = diagnose();
    GM_setValue('ytshare_diag', lines.join('\n') || 'No visibility-like elements found on this page');
    console.log(lines.join('\n'));
  };

  function render() {
    const s = load();
    refreshStart();
    const dump = GM_getValue('ytshare_diag', '');
    if (dump) { $('dg').style.display = 'block'; $('dg').textContent = 'Page dump from last failure:\n' + dump; }
    if (!s) return;
    const t = summary(s);
    $('sum').textContent = `${s.running ? 'Running' : 'Idle'} — done ${t.done}, skipped ${t.skipped}, failed ${t.failed}, pending ${t.pending}${s.dryRun ? ' (dry run)' : ''}`;
    $('log').replaceChildren(...s.items.map(i => {
      const d = document.createElement('div'); d.className = i.status;
      d.textContent = `${i.status}: ${i.title}${i.reason ? ' — ' + i.reason : ''}`; return d;
    }));
  }

  mount();
  $('emails').value = GM_getValue('ytshare_emails', '');
  render();
  setInterval(() => { if (!document.documentElement.contains(host)) mount(); render(); }, 1000);
  tick();
})();
