/* Tampermonkey UI + runner. Concatenated after the shared modules by build-userscript.mjs. */
(function () {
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
  root.innerHTML = `
    <style>
      .p{width:340px;background:#fff;color:#111;font:12px system-ui,sans-serif;border:1px solid #888;border-radius:8px;padding:8px;box-shadow:0 2px 10px #0004}
      textarea{width:100%;height:56px;box-sizing:border-box} button{margin:2px 2px 2px 0}
      .box{max-height:110px;overflow:auto;border:1px solid #ccc;margin:4px 0;padding:2px;white-space:pre-wrap}
      .err{color:#b00020}.done{color:#137333}.failed{color:#b00020}.skipped{color:#8a6d00}.hide{display:none}
    </style>
    <div class="p"><b>YT Private Share</b> <button id="tg">–</button>
      <div id="body">
        <textarea id="emails" placeholder="emails, comma / space / newline separated (max 50)"></textarea>
        <div class="err" id="err"></div>
        <button id="scan">Scan (on Content page)</button>
        <label><input type="checkbox" id="dry" checked> Dry run</label>
        <div class="box" id="videos"></div>
        <button id="start">Start</button><button id="pause">Pause</button><button id="resume">Resume</button><button id="stop">Stop</button>
        <button id="diag">Diagnose</button>
        <div class="box" id="dg" style="display:none;user-select:all"></div>
        <div id="sum"></div><div class="box" id="log"></div>
      </div></div>`;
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
    $('dg').style.display = 'block';
    $('dg').textContent = lines.length ? lines.join('\n') : 'No visibility-like elements found on this page';
    console.log(lines.join('\n'));
  };

  function render() {
    const s = load();
    refreshStart();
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
