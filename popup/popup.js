import { parseEmails } from '../src/emails.js';
import { summary } from '../src/queue.js';

const $ = id => document.getElementById(id);
let scanned = [];
let running = false;

const send = msg => chrome.runtime.sendMessage(msg);

function refreshStart() {
  const { error } = parseEmails($('emails').value);
  $('err').textContent = $('emails').value.trim() ? (error ?? '') : '';
  const checked = [...document.querySelectorAll('#videos input:checked')].length;
  $('start').disabled = running || !!error || checked === 0;
}

$('emails').addEventListener('input', () => {
  chrome.storage.local.set({ emailsText: $('emails').value });
  refreshStart();
});

$('scan').onclick = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith('https://studio.youtube.com/')) {
    $('videos').textContent = 'Open studio.youtube.com first';
    return;
  }
  $('videos').textContent = 'Scanning…';
  let r;
  try { r = await chrome.tabs.sendMessage(tab.id, { type: 'SCAN' }); }
  catch (e) { r = { ok: false, error: 'Reload the Studio tab and try again' }; }
  if (!r.ok) { $('videos').textContent = r.error; return; }
  scanned = r.videos;
  $('videos').replaceChildren();
  if (!scanned.length) { $('videos').textContent = 'No private videos found'; refreshStart(); return; }
  for (const v of scanned) {
    const l = document.createElement('label');
    const c = document.createElement('input');
    c.type = 'checkbox'; c.checked = true; c.value = v.id; c.onchange = refreshStart;
    l.append(c, ' ' + v.title);
    l.style.display = 'block';
    $('videos').append(l);
  }
  refreshStart();
};

$('start').onclick = async () => {
  const { emails, error } = parseEmails($('emails').value);
  if (error) return;
  const ids = new Set([...document.querySelectorAll('#videos input:checked')].map(c => c.value));
  await send({ type: 'START', emails, videos: scanned.filter(v => ids.has(v.id)), dryRun: $('dry').checked });
};
$('pause').onclick = () => send({ type: 'PAUSE' });
$('resume').onclick = () => send({ type: 'RESUME' });
$('stop').onclick = () => send({ type: 'STOP' });

async function render() {
  const s = await send({ type: 'GET_STATE' });
  if (!s) return;
  running = !!s.running;
  refreshStart();
  const t = summary(s);
  $('summary').textContent = `${s.running ? 'Running' : 'Idle'} — done ${t.done}, skipped ${t.skipped}, failed ${t.failed}, pending ${t.pending}${s.dryRun ? ' (dry run)' : ''}`;
  $('log').replaceChildren(...s.items.map(i => {
    const d = document.createElement('div');
    d.className = i.status;
    d.textContent = `${i.status}: ${i.title}${i.reason ? ' — ' + i.reason : ''}`;
    return d;
  }));
}

chrome.storage.local.get('emailsText').then(({ emailsText }) => {
  if (emailsText) $('emails').value = emailsText;
  refreshStart();
});
render();
setInterval(render, 1000);
