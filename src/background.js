import { createState, nextPending, markItem } from './queue.js';
import { createSerial } from './serial.js';

const KEY = 'state';
const ITEM_TIMEOUT_MS = 90000; // whole iteration: navigate + SHARE
const NAV_TIMEOUT_MS = 30000;
let looping = false;

const load = async () => (await chrome.storage.local.get(KEY))[KEY] ?? null;
const save = state => chrome.storage.local.set({ [KEY]: state });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

// Every read-modify-write of stored state goes through here (fixes lost updates).
const serial = createSerial();
const mutate = fn => serial(async () => {
  const next = fn(await load());
  if (next !== undefined) await save(next);
  return next === undefined ? load() : next;
});

async function studioTab() {
  const [tab] = await chrome.tabs.query({ url: 'https://studio.youtube.com/*' });
  return tab ?? chrome.tabs.create({ url: 'https://studio.youtube.com/', active: false });
}

function navigate(tabId, url) {
  return new Promise((resolve, reject) => {
    const done = fn => { clearTimeout(t); chrome.tabs.onUpdated.removeListener(onUpd); chrome.tabs.onRemoved.removeListener(onRem); fn(); };
    const onUpd = (id, info) => { if (id === tabId && info.status === 'complete') done(resolve); };
    const onRem = id => { if (id === tabId) done(() => reject(new Error('tab closed'))); };
    const t = setTimeout(() => done(() => reject(new Error('navigation timeout'))), NAV_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.onRemoved.addListener(onRem);
    chrome.tabs.update(tabId, { url }).catch(e => done(() => reject(e)));
  });
}

// The content script registers shortly after load; retry until it answers.
async function sendWithRetry(tabId, msg) {
  let lastErr;
  for (let i = 0; i < 20; i++) {
    try { return await chrome.tabs.sendMessage(tabId, msg); }
    catch (e) { lastErr = e; await sleep(500); }
  }
  throw lastErr;
}

async function processItem(state, item) {
  const tab = await studioTab();
  await navigate(tab.id, `https://studio.youtube.com/video/${item.id}/edit`);
  return sendWithRetry(tab.id, { type: 'SHARE', emails: state.emails, dryRun: state.dryRun });
}

async function runLoop() {
  if (looping) return;
  looping = true;
  try {
    for (;;) {
      const state = await load();
      if (!state || !state.running) break;
      const item = nextPending(state);
      if (!item) { await mutate(s => (s ? { ...s, running: false } : undefined)); break; }
      let result;
      try { result = await withTimeout(processItem(state, item), ITEM_TIMEOUT_MS); }
      catch (e) { result = { status: 'failed', reason: String(e.message ?? e) }; }
      // Drop the result if a different run replaced this one meanwhile.
      const after = await mutate(s => (s && s.runId === state.runId
        ? markItem(s, item.id, result.status, result.reason) : undefined));
      if (!after?.running || after.runId !== state.runId) break;
      await sleep(3000 + Math.random() * 3000);
    }
  } finally {
    looping = false;
    // A RESUME may have landed while the loop was winding down; don't strand it.
    const s = await load();
    if (s?.running && nextPending(s)) runLoop();
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    switch (msg.type) {
      case 'START': {
        const cur = await load();
        if (cur?.running || looping) return { ...cur, error: 'A run is already in progress' };
        const s = { ...createState(msg.emails, msg.videos, !!msg.dryRun), running: true, runId: crypto.randomUUID() };
        await mutate(() => s); runLoop(); return s;
      }
      case 'PAUSE': return mutate(s => (s ? { ...s, running: false } : undefined));
      case 'RESUME': { const s = await mutate(s0 => (s0 ? { ...s0, running: true } : undefined)); runLoop(); return s; }
      case 'STOP': return mutate(s => {
        if (!s) return undefined;
        let n = { ...s, running: false };
        for (const i of n.items) if (i.status === 'pending') n = markItem(n, i.id, 'skipped', 'stopped');
        return n;
      });
      case 'GET_STATE': return load();
      default: return null;
    }
  })().then(reply);
  return true;
});

// Browser relaunch / worker restart mid-run: continue.
chrome.runtime.onStartup.addListener(runLoop);
runLoop();
