export const MAX_EMAILS = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseEmails(text) {
  const tokens = String(text ?? '').split(/[\s,;]+/).filter(Boolean).map(t => t.toLowerCase());
  if (tokens.length === 0) return { emails: [], error: 'Enter at least one email' };
  const bad = tokens.find(t => !EMAIL_RE.test(t));
  if (bad) return { emails: [], error: `Invalid email: ${bad}` };
  const emails = [...new Set(tokens)];
  if (emails.length > MAX_EMAILS) {
    return { emails: [], error: `Too many emails (${emails.length}); YouTube allows at most ${MAX_EMAILS}` };
  }
  return { emails, error: null };
}

export function missingEmails(existing, wanted) {
  const have = new Set(existing.map(e => e.toLowerCase()));
  return wanted.filter(e => !have.has(e.toLowerCase()));
}
