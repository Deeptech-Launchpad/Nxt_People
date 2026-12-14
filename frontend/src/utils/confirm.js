/* askConfirm — an in-app replacement for window.confirm.
 *
 *   if (!(await askConfirm('Delete this goal?'))) return;
 *
 * Returns a Promise<boolean>. The dialog itself is drawn by <ConfirmHost />,
 * mounted once in App. If the host is not mounted (tests, a stray import) it
 * falls back to the browser's own confirm so nothing ever silently proceeds.
 *
 * The title, the button wording and the red "danger" look are worked out from
 * the message ("Delete…", "Remove…", "Revoke…") so the ~95 existing call sites
 * did not each need rewording. Pass options to override any of them:
 *   askConfirm(msg, { title, confirmLabel, cancelLabel, tone: 'danger' | 'default' })
 */
let host = null;
export const registerConfirmHost = (fn) => { host = fn; return () => { if (host === fn) host = null; }; };

const DANGER = /\b(delete|remove|revoke|reject|discard|withdraw|cancel|clear|deactivate|archive|overwritten|cannot be undone|sign out)\b/i;
const LABELS = [
  [/^\s*(delete|remove|revoke|reject|discard|withdraw|deactivate|archive|cancel|replace|lock|send|issue|run|approve|verify|mark|create|import|sync|sign out)\b/i, (m) => ({
    delete: 'Delete', remove: 'Remove', revoke: 'Revoke', reject: 'Reject', discard: 'Discard', withdraw: 'Withdraw', deactivate: 'Deactivate',
    archive: 'Archive', cancel: 'Cancel it', replace: 'Replace', lock: 'Lock', send: 'Send', issue: 'Issue', run: 'Run now', approve: 'Approve',
    verify: 'Verify', mark: 'Yes, mark it', create: 'Create', import: 'Import', sync: 'Sync', 'sign out': 'Sign out',
  }[m[1].toLowerCase()])],
];

function describe(message, opts = {}) {
  const text = String(message ?? '');
  const [first, ...rest] = text.split(/\n+/);
  const danger = opts.tone ? opts.tone === 'danger' : DANGER.test(first);
  let label = opts.confirmLabel;
  if (!label) {
    for (const [re, f] of LABELS) { const m = first.match(re); if (m) { label = f(m); break; } }
  }
  return {
    title: opts.title || (danger ? 'Please confirm' : 'Are you sure?'),
    message: first, detail: rest.join('\n').trim(),
    confirmLabel: label || 'Yes, continue', cancelLabel: opts.cancelLabel || (label === 'Cancel it' ? 'Keep it' : 'Cancel'),
    danger,
  };
}

export function askConfirm(message, opts) {
  if (!host) return Promise.resolve(typeof window !== 'undefined' ? window.confirm(String(message ?? '')) : false);
  return new Promise((resolve) => host({ ...describe(message, opts), resolve }));
}
