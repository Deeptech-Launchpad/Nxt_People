import React from 'react';

/* ─────────────────────────────────────────────────────────────────────────
 *  Page kit — the shared building blocks of the redesigned pages, so every
 *  screen speaks the same language: one canvas, one header, one card, one
 *  empty state, one avatar.
 * ──────────────────────────────────────────────────────────────────────── */

export function Page({ children, className = '' }) {
  return <div className={`min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5 ${className}`}>{children}</div>;
}

export function PageHeader({ title, subtitle, actions, eyebrow }) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="mr-auto min-w-0">
        {eyebrow && <p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#9a9aa8] mb-1">{eyebrow}</p>}
        <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">{title}</h1>
        {subtitle && <p className="text-[13px] text-[#8a8a98] mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}

export function Panel({ title, subtitle, right, children, className = '', bodyClass = '' }) {
  return (
    <section className={`bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden ${className}`}>
      {(title || right) && (
        <div className="flex items-center gap-3 px-5 py-4 border-b border-[#efeff4]">
          <div className="mr-auto min-w-0">
            {title && <h2 className="text-[15px] font-semibold text-[#17113d]">{title}</h2>}
            {subtitle && <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{subtitle}</p>}
          </div>
          {right}
        </div>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/** Placeholder while a page loads — shapes, not a spinner, so the page does not jump when data arrives. */
export function Loading({ cards = 0, rows = 5 }) {
  const bar = 'rounded-lg bg-[#ecebf3] animate-pulse';
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      {cards > 0 && <div className={`grid grid-cols-2 ${({ 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6' })[Math.min(Math.max(cards, 3), 6)]} gap-3`}>{Array.from({ length: cards }).map((_, i) => <div key={i} className="rounded-2xl border border-[#ececf3] bg-white p-4"><div className={`${bar} h-3 w-16`} /><div className={`${bar} h-7 w-14 mt-3`} /></div>)}</div>}
      <div className="rounded-2xl border border-[#ececf3] bg-white p-5 space-y-3">
        <div className={`${bar} h-4 w-40`} />
        {Array.from({ length: rows }).map((_, i) => <div key={i} className="flex items-center gap-3"><div className={`${bar} h-8 w-8 rounded-full`} /><div className={`${bar} h-3 flex-1`} style={{ maxWidth: `${85 - (i % 3) * 18}%` }} /></div>)}
      </div>
    </div>
  );
}

export function Empty({ icon: Icon, title, text, action, tone = 'navy' }) {
  const t = tone === 'green' ? 'bg-[#e8f5ec] text-[#2f8f4e]' : tone === 'amber' ? 'bg-[#fdf4e3] text-[#a06a0a]' : 'bg-[#ecebf3] text-[#2a2260]';
  return (
    <div className="text-center py-14 px-6">
      {Icon && <div className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center ${t}`}><Icon size={24} /></div>}
      <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">{title}</p>
      {text && <p className="text-[12.5px] text-[#8a8a98] mt-1 max-w-sm mx-auto">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export const TINTS = [
  ['#ecebf6', '#2a2260'], ['#e8f5ec', '#2f8f4e'], ['#fdf4e3', '#a06a0a'],
  ['#e6f6fc', '#1b7fa6'], ['#f4eefb', '#6b4ba8'], ['#fdeeee', '#b84a4a'],
];
export const tintOf = (name = '') => TINTS[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];

export function Avatar({ first = '', last = '', photo, size = 44, className = '' }) {
  const [err, setErr] = React.useState(false);
  const name = `${first} ${last}`.trim();
  const [bg, fg] = tintOf(name);
  const ini = `${first?.[0] || ''}${last?.[0] || ''}`.toUpperCase() || '?';
  return (
    <span className={`rounded-full overflow-hidden flex items-center justify-center font-semibold flex-shrink-0 ${className}`}
      style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.34) }}>
      {photo && !err ? <img src={photo} alt={name} className="w-full h-full object-cover" onError={() => setErr(true)} /> : ini}
    </span>
  );
}

export const btnPrimary = 'h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] inline-flex items-center gap-1.5 shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)] disabled:opacity-50';
export const btnGhost = 'h-10 px-3.5 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] inline-flex items-center gap-1.5';
export const seg = (on) => `h-8 px-3 rounded-lg text-[12.5px] font-medium flex items-center gap-1.5 transition-all ${on ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`;
