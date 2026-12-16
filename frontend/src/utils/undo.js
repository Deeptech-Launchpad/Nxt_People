/* undoable — "Removed. Undo" instead of "Are you sure?".
 *
 * The caller hides the item straight away, then hands over the real work:
 *
 *   setHidden(h => [...h, id]);
 *   undoable({
 *     message: 'Goal deleted',
 *     commit: () => api.delete(`/goals/${id}`),          // runs after `ms` unless undone
 *     onUndo: () => setHidden(h => h.filter(x => x !== id)),
 *     onFail: (e) => { setHidden(...); toast.error(...) },
 *   });
 *
 * Nothing reaches the server until the time is up, so "Undo" is genuine, not a
 * second request that tries to bring a row back. Leaving the tab or closing it
 * commits whatever is still waiting, so a delete is never silently lost.
 * Without the host mounted it commits at once.
 */
let host = null;
const pending = new Set();
export const registerUndoHost = (fn) => { host = fn; return () => { if (host === fn) host = null; }; };

export function undoable({ message, commit, onUndo, onFail, ms = 6000 }) {
  const item = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, message, ms, done: false };
  const run = async () => {
    if (item.done) return; item.done = true; pending.delete(item);
    try { await commit(); } catch (e) { onFail?.(e); }
  };
  item.run = run;
  item.undo = () => { if (item.done) return; item.done = true; pending.delete(item); onUndo?.(); };
  if (!host) { run(); return item; }
  pending.add(item);
  host(item);
  return item;
}

if (typeof window !== 'undefined') {
  const flush = () => { [...pending].forEach(i => i.run()); };
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
}
