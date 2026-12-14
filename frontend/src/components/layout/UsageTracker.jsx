import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/* ─────────────────────────────────────────────────────────────────────────
 *  UsageTracker — how the portal is actually used, sent to our own backend
 *  (/api/ux/events), never to a third party.
 *
 *  Records only: which page was opened, how long it stayed open, and the
 *  visible name of buttons/links that were clicked. Never what is typed into
 *  a field. Events are batched and sent every 20 s, and once more when the
 *  tab is hidden or closed.
 * ──────────────────────────────────────────────────────────────────────── */

const MAX_LABEL = 60;
const labelOf = (el) => {
  const t = el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || '';
  return t.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
};

export default function UsageTracker() {
  const { pathname } = useLocation();
  const queue = useRef([]);
  const current = useRef({ page: null, since: 0 });

  const flush = (useKeepalive = false) => {
    if (!queue.current.length) return;
    const token = (() => { try { return localStorage.getItem('nxt_token'); } catch { return null; } })();
    if (!token) { queue.current = []; return; }
    const events = queue.current.splice(0, 100);
    fetch('/api/ux/events', {
      method: 'POST', keepalive: useKeepalive,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ events }),
    }).catch(() => {});
  };

  // page views + time on page
  useEffect(() => {
    const now = Date.now();
    const prev = current.current;
    if (prev.page) queue.current.push({ type: 'view', page: prev.page, duration: now - prev.since });
    current.current = { page: pathname, since: now };
    const t = setTimeout(() => flush(false), 4000);   // send soon after each move
    return () => clearTimeout(t);
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onClick = (e) => {
      const el = e.target.closest?.('button, a, [role="button"], [role="tab"]');
      if (!el || el.closest('input, textarea, select, [data-no-track]')) return;
      const label = labelOf(el);
      if (!label) return;
      queue.current.push({ type: 'click', page: current.current.page || window.location.pathname, label });
    };
    const onHide = (e) => {
      if (e?.type !== 'pagehide' && document.visibilityState !== 'hidden') return;
      const c = current.current;
      // visibilitychange and pagehide often fire together: count the time once
      if (c.page && Date.now() - c.since > 500) { queue.current.push({ type: 'view', page: c.page, duration: Date.now() - c.since }); current.current = { page: c.page, since: Date.now() }; }
      flush(true);
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    const timer = setInterval(() => flush(false), 20000);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', onHide); clearInterval(timer); flush(true); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
