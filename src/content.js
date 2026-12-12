// Classic content-script loader; real logic is ES modules exposed via web_accessible_resources.
(async () => {
  const sel = await import(chrome.runtime.getURL('src/selectors.js'));
  const { missingEmails } = await import(chrome.runtime.getURL('src/emails.js'));
  const { sleep, waitFor } = sel;

  async function scan() {
    const seen = new Map();
    for (let page = 0; page < 200; page++) {
      const rows = await waitFor(() => sel.findVideoRows().length, 15000);
      if (!rows) return { ok: false, error: 'No video list found. Open Studio > Content first.' };
      const firstId = sel.rowInfo(sel.findVideoRows()[0]).id;
      for (const row of sel.findVideoRows()) {
        const info = sel.rowInfo(row);
        if (info.id && /^private$/i.test(info.visibility)) seen.set(info.id, { id: info.id, title: info.title });
      }
      const next = sel.findNextPageButton();
      if (!next || next.hasAttribute('disabled') || next.getAttribute('aria-disabled') === 'true') break;
      next.click();
      const moved = await waitFor(() => {
        const r = sel.findVideoRows()[0];
        return r && sel.rowInfo(r).id !== firstId;
      }, 10000);
      if (!moved) return { ok: false, error: 'Page did not advance while scanning' };
    }
    return { ok: true, videos: [...seen.values()] };
  }

  async function closeDialog() {
    const c = sel.findCancelButton();
    if (c) c.click();
    await sleep(500);
  }

  async function share(emails, dryRun) {
    const vis = await waitFor(sel.findVisibilityButton, 15000);
    if (!vis) return { status: 'failed', reason: 'Visibility control not found' };
    vis.click();
    const radio = await waitFor(sel.findPrivateRadio, 8000);
    if (!radio) return { status: 'failed', reason: 'Visibility dialog not found' };
    if (!sel.radioChecked(radio)) { await closeDialog(); return { status: 'skipped', reason: 'not private' }; }
    const shareBtn = sel.findSharePrivatelyButton();
    if (!shareBtn) { await closeDialog(); return { status: 'failed', reason: 'Share privately not found' }; }
    shareBtn.click();
    const input = await waitFor(sel.findShareEmailInput, 8000);
    if (!input) { await closeDialog(); return { status: 'failed', reason: 'Email input not found' }; }
    const todo = missingEmails(sel.readInvitedEmails(), emails);
    if (todo.length === 0) { await closeDialog(); await closeDialog(); return { status: 'done', reason: 'already shared' }; }
    for (const e of todo) {
      input.focus();
      input.value = e;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      await sleep(300);
    }
    const still = missingEmails(sel.readInvitedEmails(), emails);
    if (still.length) { await closeDialog(); return { status: 'failed', reason: `could not add: ${still.join(', ')}` }; }
    if (dryRun) { await closeDialog(); await closeDialog(); await closeDialog(); return { status: 'done', reason: 'dry run' }; }
    for (let i = 0; i < 2; i++) { // inner dialog Done, then outer Save
      const b = sel.findSaveButton();
      if (!b) return { status: 'failed', reason: 'Save button not found' };
      b.click();
      await sleep(1200);
    }
    const saved = await waitFor(sel.findSavedIndicator, 15000);
    if (!saved) { await closeDialog(); return { status: 'failed', reason: 'could not confirm save' }; }
    return { status: 'done' };
  }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    const run = msg.type === 'SCAN' ? scan() : msg.type === 'SHARE' ? share(msg.emails, msg.dryRun) : null;
    if (!run) return false;
    run.then(reply).catch(e => reply(msg.type === 'SCAN'
      ? { ok: false, error: String(e) } : { status: 'failed', reason: String(e) }));
    return true;
  });

  // Console helper: reports which selectors currently resolve on this page.
  window.__ytShareDebug = () => Object.fromEntries(
    ['findVideoRows', 'findNextPageButton', 'findVisibilityButton', 'findPrivateRadio',
     'findSharePrivatelyButton', 'findShareEmailInput', 'findSaveButton']
      .map(k => [k, (() => { const r = sel[k](); return Array.isArray(r) ? r.length : !!r; })()]));
})();
