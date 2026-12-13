import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildUserscript } from '../build-userscript.mjs';

test('userscript has a metadata header for studio.youtube.com and GM grants', () => {
  const out = buildUserscript();
  assert.match(out, /^\/\/ ==UserScript==/);
  assert.match(out, /@match\s+https:\/\/studio\.youtube\.com\/\*/);
  assert.match(out, /@grant\s+GM_getValue/);
  assert.match(out, /@grant\s+GM_setValue/);
});

test('bundle has no module syntax and parses as a classic script', () => {
  const out = buildUserscript();
  assert.doesNotMatch(out, /^\s*(export|import)\s/m);
  assert.doesNotThrow(() => new vm.Script(out));
});

test('bundle contains the tested pure logic', () => {
  const out = buildUserscript();
  for (const fn of ['parseEmails', 'missingEmails', 'nextPending', 'markItem', 'shareVideo', 'scanPrivateVideos', 'diagnose'])
    assert.match(out, new RegExp(`function ${fn}\\b`));
});

test('bundle avoids innerHTML (YouTube enforces Trusted Types)', () => {
  assert.doesNotMatch(buildUserscript(), /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/);
});
