// Studio automation shared by the Chrome extension and the Tampermonkey bundle.
import { sleep, waitFor, deepQueryAll, findVideoRows, rowInfo, findNextPageButton, findVisibilityButton, findPrivateRadio, radioChecked, findSharePrivatelyButton, findShareEmailInput, readInvitedEmails, findSaveButton, findCancelButton, findSavedIndicator } from './selectors.js';
import { missingEmails, MAX_EMAILS } from './emails.js';

let lastDiag = null;
export function takeLastDiag() { const d = lastDiag; lastDiag = null; return d; }

export async function scanPrivateVideos() {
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

export async function shareVideo(emails, dryRun) {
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
  if (!radio) { lastDiag = diagnose(); return { status: 'failed', reason: 'Visibility dialog not found [build 0.2.12; ' + log.join(' | ') + ']' }; }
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
export function diagnose() {
  const out = ['build 0.2.12'];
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
