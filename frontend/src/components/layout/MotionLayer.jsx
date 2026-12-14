import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

/* ─────────────────────────────────────────────────────────────────────────
 *  MotionLayer — one motion system for every page, without touching pages.
 *
 *  1. Route progress  — a thin navy→green bar sweeps across the top on every
 *                       navigation, so a click always gets instant feedback.
 *  2. Scroll reveal   — cards (rounded-2xl blocks, sections) rise in as they
 *                       enter the viewport; the ones already on screen when a
 *                       page opens arrive in a short stagger. Content loaded
 *                       later (after an API call) is picked up automatically.
 *  3. Count-up        — a big standalone number in a card (a KPI, a balance)
 *                       counts up from 0 the first time it is seen.
 *
 *  Everything is skipped under prefers-reduced-motion, never runs twice on the
 *  same element, and leaves dialogs, menus and fixed overlays alone.
 * ──────────────────────────────────────────────────────────────────────── */

const REVEAL_SEL = 'main .rounded-2xl, main section, main .rounded-xl.border';
const NUM_SEL = 'main [class*="text-["], main .text-2xl, main .text-3xl, main .text-4xl, main .text-5xl';
const NUM_RE = /^\s*(-?[\d,]*\.?\d+)\s*(%|h|d)?\s*$/;

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function bigFont(el) {
  const px = parseFloat(getComputedStyle(el).fontSize) || 0;
  return px >= 20;
}

/* Count a single text node up to its own value. Stops the moment React writes
 * a different value into the node, so it can never leave a stale number. */
function countUp(el) {
  if (el.childNodes.length !== 1 || el.firstChild.nodeType !== 3) return;
  const node = el.firstChild;
  const final = node.nodeValue;
  const m = final.match(NUM_RE);
  if (!m) return;
  const target = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(target) || target === 0 || Math.abs(target) > 1e7) return;
  const decimals = (m[1].split('.')[1] || '').length;
  const comma = m[1].includes(',');
  const suffix = m[2] || '';
  const fmt = (v) => {
    const s = v.toFixed(decimals);
    return (comma ? Number(s).toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : s) + suffix;
  };
  const dur = 900;
  const t0 = performance.now();
  let last = fmt(0);
  node.nodeValue = last;
  const step = (now) => {
    if (node.nodeValue !== last) return;              // React changed it — hand back
    const p = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    last = p >= 1 ? final : fmt(target * e);
    node.nodeValue = last;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export default function MotionLayer() {
  const { pathname } = useLocation();
  const [bar, setBar] = useState(0);        // 0 hidden, 1 running, 2 finishing
  const first = useRef(true);

  /* 1. Route progress bar */
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setBar(1);
    const t1 = setTimeout(() => setBar(2), 420);
    const t2 = setTimeout(() => setBar(0), 820);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [pathname]);

  /* 2 + 3. Reveal + count-up */
  useEffect(() => {
    if (reduced() || !('IntersectionObserver' in window)) return;
    document.documentElement.classList.add('nx-motion');
    const seen = new WeakSet();
    const counted = new WeakSet();
    let batch = 0, batchTimer = null;

    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const el = en.target;
        io.unobserve(el);
        const delay = Math.min(batch++, 6) * 55;
        clearTimeout(batchTimer);
        batchTimer = setTimeout(() => { batch = 0; }, 120);
        el.style.setProperty('--nx-rv-d', `${delay}ms`);
        el.classList.add('nx-rv-on');
        setTimeout(() => { el.classList.remove('nx-rv', 'nx-rv-on'); el.style.removeProperty('--nx-rv-d'); }, 900 + delay);
        el.querySelectorAll(NUM_SEL).forEach((n) => {
          if (counted.has(n)) return;
          counted.add(n);
          if (bigFont(n)) countUp(n);
        });
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });

    const eligible = (el) => {
      if (seen.has(el)) return false;
      seen.add(el);
      if (el.closest('.fixed, [role="dialog"], [role="menu"], .leaflet-container, .nx-no-motion, header, nav')) return false;
      if (el.parentElement?.closest('.nx-rv')) return false;           // parent already animates
      if (el.offsetHeight < 40 || el.offsetHeight > window.innerHeight * 2.2) return false;
      if (getComputedStyle(el).animationName !== 'none') return false;  // has its own entrance
      return true;
    };

    /* List rows (divided lists, table bodies, card grids) cascade in, a few
     * dozen milliseconds apart — only rows not seen before, so re-renders and
     * polling never replay it. Capped so long tables do not crawl. */
    const rowSeen = new WeakSet();
    const ROW_PARENTS = 'main .divide-y, main tbody, main .grid';
    const cascade = () => {
      document.querySelectorAll(ROW_PARENTS).forEach((parent) => {
        if (parent.closest('.fixed, [role="dialog"], .leaflet-container, .nx-no-motion, header, nav, .ot')) return;
        let i = 0;
        for (const row of parent.children) {
          if (rowSeen.has(row)) continue;
          rowSeen.add(row);
          if (i >= 18 || row.offsetHeight === 0 || row.offsetHeight > 420) { i++; continue; }
          if (row.classList.contains('nx-rv') || getComputedStyle(row).animationName !== 'none') { i++; continue; }
          row.style.animationDelay = `${60 + i * 40}ms`;
          row.classList.add('nx-row-in');
          setTimeout(() => { row.classList.remove('nx-row-in'); row.style.animationDelay = ''; }, 900 + i * 40);
          i++;
        }
      });
    };

    const scan = () => {
      document.querySelectorAll(REVEAL_SEL).forEach((el) => {
        if (!eligible(el)) return;
        el.classList.add('nx-rv');
        io.observe(el);
      });
      cascade();
    };

    let raf = 0;
    const mo = new MutationObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(scan); });
    const main = document.querySelector('main') || document.body;
    mo.observe(main, { childList: true, subtree: true });
    scan();

    // Safety net: nothing may stay invisible (e.g. inside a clipped scroller).
    const sweep = setInterval(() => {
      document.querySelectorAll('.nx-rv:not(.nx-rv-on)').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight && r.bottom > 0) {
          el.classList.add('nx-rv-on');
          setTimeout(() => el.classList.remove('nx-rv', 'nx-rv-on'), 900);
        }
      });
    }, 1500);

    return () => { io.disconnect(); mo.disconnect(); clearInterval(sweep); cancelAnimationFrame(raf); };
  }, []);

  return (
    <div aria-hidden className={`nx-route-bar ${bar === 1 ? 'is-run' : bar === 2 ? 'is-done' : ''}`} />
  );
}
