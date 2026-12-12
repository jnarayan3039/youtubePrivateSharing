import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEmails, MAX_EMAILS } from '../src/emails.js';

test('normalizes case, separators and duplicates', () => {
  const r = parseEmails(' A@x.com, a@x.com\nb@y.org;c@z.io ');
  assert.deepEqual(r.emails, ['a@x.com', 'b@y.org', 'c@z.io']);
  assert.equal(r.error, null);
});

test('rejects an invalid address and names it', () => {
  const r = parseEmails('good@x.com not-an-email');
  assert.deepEqual(r.emails, []);
  assert.match(r.error, /not-an-email/);
});

test('rejects more than 50 addresses', () => {
  const text = Array.from({ length: 51 }, (_, i) => `u${i}@x.com`).join(',');
  const r = parseEmails(text);
  assert.deepEqual(r.emails, []);
  assert.match(r.error, /50/);
  assert.equal(MAX_EMAILS, 50);
});

test('rejects empty input', () => {
  assert.equal(parseEmails('  ').error, 'Enter at least one email');
});

import { missingEmails } from '../src/emails.js';

test('missingEmails returns wanted emails not yet invited, case-insensitively', () => {
  assert.deepEqual(missingEmails(['A@x.com'], ['a@x.com', 'b@y.org']), ['b@y.org']);
  assert.deepEqual(missingEmails(['a@x.com'], ['a@x.com']), []);
  assert.deepEqual(missingEmails([], ['a@x.com']), ['a@x.com']);
});
