export function createState(emails, videos, dryRun) {
  return {
    emails,
    dryRun,
    running: false,
    items: videos.map(v => ({ id: v.id, title: v.title, status: 'pending' })),
  };
}

export function nextPending(state) {
  return state.items.find(i => i.status === 'pending') ?? null;
}

export function markItem(state, id, status, reason) {
  return {
    ...state,
    items: state.items.map(i => {
      if (i.id !== id) return i;
      const next = { ...i, status };
      if (reason !== undefined) next.reason = reason;
      return next;
    }),
  };
}

export function summary(state) {
  const out = { done: 0, skipped: 0, failed: 0, pending: 0 };
  for (const i of state.items) out[i.status]++;
  return out;
}
