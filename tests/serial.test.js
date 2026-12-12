import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSerial } from '../src/serial.js';

test('serialized read-modify-write does not lose concurrent updates', async () => {
  let store = 0;
  const serial = createSerial();
  const bump = () => serial(async () => {
    const v = store;
    await new Promise(r => setTimeout(r, 5)); // simulate async storage
    store = v + 1;
  });
  await Promise.all([bump(), bump(), bump(), bump()]);
  assert.equal(store, 4);
});

test('a failing task does not block later tasks', async () => {
  const serial = createSerial();
  await assert.rejects(serial(async () => { throw new Error('x'); }));
  assert.equal(await serial(async () => 7), 7);
});
