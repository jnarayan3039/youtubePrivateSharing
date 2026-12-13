// ALL YouTube Studio DOM knowledge lives here.
// STATUS: partly VERIFIED against live Studio markup (user dump, 2026-12-13):
//   visibility button  = ytcp-icon-button#select-button[aria-label="Edit video visibility status"] in ytcp-video-metadata-visibility
//   radios             = tp-yt-paper-radio-group#privacy-radios > tp-yt-paper-radio-button#private-radio-button
//   share privately    = button[aria-label="Share privately"]
// Still UNVERIFIED: email input, invitee chips, Save/Done buttons, saved toast.
// Verify with the console helper in content.js: `__ytShareDebug()` on a Studio page.
// Strategy: prefer visible text / aria-labels, fall back to Studio custom-element names.

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function waitFor(fn, timeoutMs = 10000, intervalMs = 200) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  return null;
}

// querySelectorAll that also descends into open shadow roots.
export function deepQueryAll(selector, root = document) {
  const out = [...root.querySelectorAll(selector)];
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot && el.id !== 'ytshare-panel-host') out.push(...deepQueryAll(selector, el.shadowRoot));
  }
  return out;
}

const visible = el => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
const text = el => (el.textContent || '').replace(/\s+/g, ' ').trim();
const label = el => `${el.getAttribute?.('aria-label') || ''} ${text(el)}`.trim();

export function findByText(selector, re, root = document) {
  return deepQueryAll(selector, root).find(el => visible(el) && re.test(label(el))) || null;
}

// ---- Content (video list) page ----
export function findVideoRows() {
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

export function rowInfo(row) {
  const link = row.querySelector('a[href*="/video/"]');
  const m = link && link.getAttribute('href').match(/\/video\/([^/]+)/);
  const vis = row.querySelector('.tablecell-visibility, [class*="visibility"]');
  return {
    id: m ? m[1] : null,
    title: rowTitle(row) || (m ? m[1] : ''),
    visibility: vis ? text(vis) : '',
  };
}

export function findNextPageButton() {
  return deepQueryAll('#navigate-after, [aria-label="Next page"]').find(visible) || null;
}

// ---- Video edit page ----
export function findVisibilityButton() {
  return deepQueryAll('[aria-label="Edit video visibility status"]').find(visible)
    || deepQueryAll('ytcp-video-metadata-visibility #select-button, ytcp-video-metadata-visibility ytcp-icon-button, ytcp-video-metadata-visibility')
    .find(visible)
    || findByText('button, ytcp-button, ytcp-dropdown-trigger, [role="button"]', /visibility/i)
    || findByText('ytcp-dropdown-trigger, ytcp-icon-button, button, [role="button"]', /^(private|public|unlisted)$/i);
}

export function findPrivateRadio() {
  return deepQueryAll('#private-radio-button').find(visible)
    || deepQueryAll('tp-yt-paper-radio-button[name="PRIVATE"]').find(visible)
    || findByText('tp-yt-paper-radio-button, ytcp-radio-button, [role="radio"], label', /^private/i)
    || deepQueryAll('input[type="radio"]').find(r => visible(r) && /private/i.test(`${r.value} ${r.name} ${r.getAttribute('aria-label') || ''}`))
    || deepQueryAll('ytcp-dialog *, tp-yt-paper-dialog *').find(el => visible(el) && el.children.length === 0 && /^private$/i.test(text(el)))
    || null;
}

export const radioChecked = el => !!el && (el.checked === true || el.hasAttribute('checked')
  || el.getAttribute('aria-checked') === 'true' || !!el.closest?.('[aria-checked="true"],[checked]'));

// No invitees yet: a "Share privately" button. Invitees already present (user screenshot
// 2026-12-13): "Privately shared with: N people" with an "Edit" button beneath it.
export function findSharePrivatelyButton() {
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

export function findShareEmailInput() {
  return deepQueryAll('input').find(i => visible(i) && /add people|email|invite|name or email/i
    .test(`${i.getAttribute('aria-label') || ''} ${i.placeholder || ''}`)) || null;
}

export function readInvitedEmails() {
  const dialog = deepQueryAll('ytcp-dialog, tp-yt-paper-dialog').filter(visible).pop();
  const found = (dialog ? text(dialog) : '').match(/[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+/g) || [];
  return [...new Set(found.map(e => e.toLowerCase()))];
}

export function findSaveButton() {
  return deepQueryAll('ytcp-button, button, [role="button"]')
    .filter(el => visible(el) && /^(save|done)$/i.test(text(el))).pop() || null;
}

export function findCancelButton() {
  return findByText('ytcp-button, button, [role="button"]', /^(cancel|close)$/i);
}

// True once Studio confirms the save: a "Changes saved"/"Video updated" toast, or the page Save button is gone/disabled.
export function findSavedIndicator() {
  if (deepQueryAll('ytcp-toast, tp-yt-paper-toast, #toast').some(t => visible(t) && /saved|updated/i.test(text(t)))) return true;
  const b = findSaveButton();
  return !b || b.hasAttribute('disabled') || b.getAttribute('aria-disabled') === 'true';
}
