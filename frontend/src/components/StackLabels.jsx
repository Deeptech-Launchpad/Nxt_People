import { useEffect } from 'react';

/* Copies each column heading onto its cells (data-label) for every
 * table.stack-table, so the phone card layout in index.css can print
 * "Department · Now" beside each value. Runs again whenever the page changes. */
const label = (t) => {
  const heads = [...t.querySelectorAll('thead th')].map((h) => h.textContent.trim());
  if (!heads.length) return;
  t.querySelectorAll('tbody tr').forEach((tr) => {
    [...tr.children].forEach((td, i) => { if (heads[i] && td.getAttribute('data-label') !== heads[i]) td.setAttribute('data-label', heads[i]); });
  });
};

export default function StackLabels() {
  useEffect(() => {
    let raf = 0;
    const run = () => { raf = 0; document.querySelectorAll('table.stack-table').forEach(label); };
    const mo = new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(run); });
    mo.observe(document.body, { childList: true, subtree: true });
    run();
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, []);
  return null;
}
