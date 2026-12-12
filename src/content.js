// Classic content-script loader; real logic is ES modules exposed via web_accessible_resources.
(async () => {
  const studio = await import(chrome.runtime.getURL('src/studio.js'));
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    const run = msg.type === 'SCAN' ? studio.scanPrivateVideos()
      : msg.type === 'SHARE' ? studio.shareVideo(msg.emails, msg.dryRun) : null;
    if (!run) return false;
    run.then(reply).catch(e => reply(msg.type === 'SCAN'
      ? { ok: false, error: String(e) } : { status: 'failed', reason: String(e) }));
    return true;
  });
  window.__ytShareDiagnose = () => studio.diagnose().forEach(l => console.log(l));
})();
