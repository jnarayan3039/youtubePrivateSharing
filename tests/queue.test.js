import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, nextPending, markItem, summary } from '../src/queue.js';

const vids = [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }];

test('createState starts all pending and not running', () => {
  const s = createState(['x@y.com'], vids, true);
  assert.equal(s.running, false);
  assert.equal(s.dryRun, true);
  assert.deepEqual(s.items.map(i => i.status), ['pending', 'pending', 'pending']);
});

test('nextPending returns first pending in order, null when none', () => {
  let s = createState([], vids, false);
  s = markItem(s, 'a', 'done');
  assert.equal(nextPending(s).id, 'b');
  s = markItem(markItem(s, 'b', 'skipped'), 'c', 'failed');
  assert.equal(nextPending(s), null);
});

test('markItem does not mutate input and records reason', () => {
  const s = createState([], vids, false);
  const t = markItem(s, 'a', 'failed', 'timeout');
  assert.equal(s.items[0].status, 'pending');
  assert.equal(t.items[0].status, 'failed');
  assert.equal(t.items[0].reason, 'timeout');
});

test('summary counts each status', () => {
  let s = createState([], vids, false);
  s = markItem(markItem(s, 'a', 'done'), 'b', 'skipped');
  assert.deepEqual(summary(s), { done: 1, skipped: 1, failed: 0, pending: 1 });
});

import { isStructuralFailure } from '../src/queue.js';

test('isStructuralFailure flags "not found" failures only', () => {
  assert.equal(isStructuralFailure({ status: 'failed', reason: 'Visibility dialog not found' }), true);
  assert.equal(isStructuralFailure({ status: 'failed', reason: 'could not confirm save' }), false);
  assert.equal(isStructuralFailure({ status: 'skipped', reason: 'not private' }), false);
  assert.equal(isStructuralFailure({ status: 'done' }), false);
});
