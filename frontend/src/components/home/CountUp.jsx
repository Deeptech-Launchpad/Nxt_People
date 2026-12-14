import { useEffect, useRef, useState } from 'react';

/* A number that counts up to its value (ease-out, ~0.9s) the first time it
 * appears and whenever it changes. Non-numbers render as they are. Honours
 * prefers-reduced-motion. */
export default function CountUp({ value, decimals, duration = 900 }) {
  const n = Number(value);
  const ok = value !== null && value !== undefined && value !== '' && Number.isFinite(n);
  const dp = decimals ?? (ok && !Number.isInteger(n) ? 1 : 0);
  const [shown, setShown] = useState(ok ? 0 : value);
  const from = useRef(0);
  useEffect(() => {
    if (!ok) { setShown(value); return undefined; }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setShown(n); return undefined; }
    const start = performance.now(), a = from.current;
    let raf;
    const tick = (t) => {
      const k = Math.min(1, (t - start) / duration);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(a + (n - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = n;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return ok ? Number(shown).toFixed(dp).replace(/\.0$/, '') : (shown ?? '—');
}
