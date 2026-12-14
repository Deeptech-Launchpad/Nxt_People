import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import subNavIcon from './subNavIcon';

/* ── A tab strip that never runs off the end of the bar ────────────────────
 *  Seven Leave Tracker tabs do not fit beside the global icons, so the last
 *  one truncated to "Excep" and sat underneath the + button. The reference
 *  keeps five and puts the remainder behind a "…", which is what this does.
 *
 *  Measured rather than a fixed count: how many fit depends on the window,
 *  the labels, and which workspace this is. A hidden copy of the full strip
 *  is rendered to measure real label widths, then only what fits is drawn.
 *
 *  The active tab is always pulled into view even when its natural position
 *  is past the fold — the reference does the same, which is why it shows
 *  "Exceptional Working days" while the two tabs before it sit in the menu.
 *  A highlighted tab you cannot see is worse than one out of order.
 * ────────────────────────────────────────────────────────────────────────── */
const MORE_BUTTON_WIDTH = 52;
/* Breathing room between the last tab and the global icons. The gap is a real
 * margin on the strip (mr-7 below) rather than arithmetic, so the measured
 * width is gutter-free by construction and the space cannot be eaten by a tab
 * that "just fits". Without it the strip filled every pixel and the "…" ended
 * up touching the + button, which is why six cramped tabs were fitting where
 * the reference fits five. This constant only absorbs sub-pixel rounding. */
const ROUNDING_SLACK = 4;

const Badge = ({ n, className }) => (n > 0 ? (
  <span className={`min-w-[20px] h-5 px-1 rounded-full text-sm flex items-center justify-center font-bold ${className}`}>{n}</span>
) : null);
const navBadge = 'ml-2 bg-white/15 text-white';

export default function WorkspaceTabs({ tabs, activeId, onSelect, variant = 'dark', grow = true }) {
  const light = variant === 'light';
  const rowRef = useRef(null);
  const measureRef = useRef(null);
  const menuRef = useRef(null);
  const [fitCount, setFitCount] = useState(tabs.length);
  const [menuOpen, setMenuOpen] = useState(false);

  // Re-measure on resize and whenever the tab set changes.
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;

    const recompute = () => {
      if (light && !grow) { setFitCount(tabs.length); return; }
      const widths = Array.from(measure.children).map(c => c.getBoundingClientRect().width);
      const available = row.getBoundingClientRect().width - ROUNDING_SLACK - (light ? 8 : 0); // pill padding
      if (!widths.length || available <= 0) return;

      let used = 0;
      let n = 0;
      for (let i = 0; i < widths.length; i++) {
        // Every tab but the last has to leave room for the "…" button, since
        // stopping here means there is a remainder to put behind it.
        const reserve = i < widths.length - 1 ? MORE_BUTTON_WIDTH : 0;
        if (used + widths[i] + reserve > available) break;
        used += widths[i];
        n++;
      }
      setFitCount(Math.max(1, n));
    };

    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(row);
    return () => ro.disconnect();
  }, [tabs]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e) => { if (!menuRef.current?.contains(e.target)) setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const activeIndex = tabs.findIndex(t => t.id === activeId);
  let visible = tabs.slice(0, fitCount);
  let overflow = tabs.slice(fitCount);

  // Active tab past the fold: trade it with the last visible slot so it stays
  // on screen, and the one it displaced moves into the menu.
  if (activeIndex >= fitCount && fitCount > 0) {
    const displaced = visible[fitCount - 1];
    visible = [...visible.slice(0, fitCount - 1), tabs[activeIndex]];
    overflow = tabs.slice(fitCount).filter(t => t.id !== activeId);
    overflow = [displaced, ...overflow];
  }

  const tabClass = (active) => light
    ? `h-8 px-3 rounded-lg flex items-center gap-1.5 text-[13px] transition-all duration-200 flex-shrink-0 whitespace-nowrap
       ${active ? 'bg-white text-[#17113d] font-semibold shadow-[0_1px_3px_rgba(16,24,40,0.14)]' : 'text-slate-500 font-medium hover:text-slate-800'}`
    : `h-full px-4 flex items-center text-[16px] border-b-[3px] transition-all duration-150 tracking-[-0.01em] flex-shrink-0 whitespace-nowrap
     ${active ? 'border-blue-400 text-white font-semibold' : 'border-transparent text-white/60 font-medium hover:text-white'}`;
  const badgeClass = light ? 'ml-2 bg-blue-100 text-blue-700' : navBadge;

  return (
    <div ref={rowRef} className={light ? `flex items-center h-10 min-w-0 relative ${grow ? 'flex-1' : 'flex-none'}` : 'flex items-center h-full min-w-0 flex-1 relative mr-7'}>
      {/* Hidden full-width copy, only ever read for its measurements. */}
      <div ref={measureRef} aria-hidden className="absolute invisible pointer-events-none flex whitespace-nowrap" style={{ top: -9999, left: 0 }}>
        {/* Measured in the ACTIVE weight — semibold is wider than medium, so
            this over-estimates rather than under-estimates and a tab can never
            become the one that overflows just by being selected. The badge is
            part of the width, or a counted tab would slide under the "…". */}
        {tabs.map(t => <span key={t.id} className={tabClass(true)}>{light && (() => { const I = subNavIcon(t.label); return <I size={14} className={t.id === activeId ? 'text-[#5b3fd0]' : 'opacity-60'} />; })()}{t.label}<Badge n={t.badge} className={badgeClass} /></span>)}
      </div>
      <div className={light ? 'inline-flex items-center bg-slate-100/80 rounded-xl p-1 max-w-full' : 'contents'}>

      {visible.map(t => (
        t.disabled ? (
          <span key={t.id} title={t.disabledReason || 'Coming soon'}
            className={`${tabClass(false)} ${light ? '!text-slate-300' : '!text-white/30'} font-semibold cursor-not-allowed`}>
            {t.label}
          </span>
        ) : (
          <button key={t.id} {...(t.attrs || {})} onClick={() => onSelect(t)}
            className={tabClass(t.id === activeId)}>
            {light && (() => { const I = subNavIcon(t.label); return <I size={14} className={t.id === activeId ? 'text-[#5b3fd0]' : 'opacity-60'} />; })()}
            {t.label}
            <Badge n={t.badge} className={badgeClass} />
          </button>
        )
      ))}

      {overflow.length > 0 && (
        <div ref={menuRef} className="relative flex-shrink-0">
          <button
            onClick={() => setMenuOpen(o => !o)}
            aria-label="More tabs" title="More"
            className={light
              ? `h-8 px-2.5 rounded-lg flex items-center transition-colors ${menuOpen ? 'bg-white text-slate-800' : 'text-slate-500 hover:text-slate-800'}`
              : `h-full px-3 flex items-center border-b-[3px] border-transparent transition-colors
              ${menuOpen ? 'text-white' : 'text-white/60 hover:text-white'}`}
          >
            <MoreHorizontal size={18} />
          </button>
          {menuOpen && (
            <div className="absolute left-0 top-full mt-1 min-w-[220px] bg-white rounded-lg shadow-xl border border-slate-200 py-1 z-50">
              {overflow.map(t => (
                <button
                  key={t.id}
                  disabled={!!t.disabled}
                  title={t.disabled ? (t.disabledReason || 'Coming soon') : undefined}
                  onClick={() => { if (t.disabled) return; setMenuOpen(false); onSelect(t); }}
                  className={`w-full text-left px-4 py-2.5 text-[14px] flex items-center justify-between gap-3 ${
                    t.disabled ? 'text-slate-300 cursor-not-allowed'
                      : t.id === activeId ? 'text-brand-600 font-medium hover:bg-slate-50'
                      : 'text-slate-700 hover:bg-slate-50'}`}
                >
                  {t.label}
                  <Badge n={t.badge} className="bg-slate-100 text-slate-600" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
