import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/* Drawer — details open beside the list instead of replacing it.
 * Slides in from the right, Esc or the backdrop closes it, the page behind
 * keeps its scroll position. Width follows content: 'md' (440) or 'lg' (560). */
export default function Drawer({ open, onClose, title, subtitle, icon, tint = ['#ecebf6', '#2a2260'], size = 'md', footer, children }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);

  if (!open) return null;
  const Icon = icon;
  return createPortal(
    <div className="fixed inset-0 z-[1050]">
      <div className="absolute inset-0 bg-[#0e0a26]/35 backdrop-blur-[2px] drw-fade" onClick={onClose} />
      <aside className={`drw-panel absolute top-0 right-0 bottom-0 w-full ${size === 'lg' ? 'max-w-[560px]' : 'max-w-[440px]'} bg-white shadow-[-30px_0_60px_-30px_rgba(14,10,38,.5)] flex flex-col`}>
        <header className="px-6 py-5 border-b border-[#f1f1f5] flex items-start gap-3.5 flex-shrink-0">
          {Icon && <span className="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: tint[0], color: tint[1] }}><Icon size={20} /></span>}
          <div className="flex-1 min-w-0">
            <h2 className="text-[17px] font-semibold text-[#17113d] leading-tight">{title}</h2>
            {subtitle && <p className="text-[12.5px] text-[#8a8a98] mt-1">{subtitle}</p>}
          </div>
          <button onClick={onClose} title="Close (Esc)" className="w-9 h-9 rounded-xl text-[#9a9aa8] hover:bg-[#f4f4f8] hover:text-[#17113d] flex items-center justify-center flex-shrink-0"><X size={17} /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <footer className="px-6 py-4 border-t border-[#f1f1f5] bg-[#fbfbfd] flex-shrink-0">{footer}</footer>}
      </aside>
    </div>,
    document.body
  );
}

/* A labelled value row used inside drawers. */
export function Field({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-[#f4f4f8] last:border-0">
      <span className="text-[12.5px] text-[#8a8a98]">{label}</span>
      <span className="text-[13px] font-medium text-[#17113d] text-right">{children ?? '—'}</span>
    </div>
  );
}

/* Skeleton rows while data loads — the shape of what is coming, not a spinner. */
export function SkeletonRows({ rows = 5 }) {
  return (
    <div className="divide-y divide-[#f4f4f8]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-5 py-4 flex items-center gap-4">
          <span className="sk w-11 h-11 rounded-2xl" />
          <span className="flex-1 space-y-2"><span className="sk block h-3 w-1/3 rounded" /><span className="sk block h-2.5 w-1/2 rounded" /></span>
          <span className="sk w-20 h-6 rounded-full" />
        </div>
      ))}
    </div>
  );
}
