import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export const inputCls = 'w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10';
export const areaCls = 'w-full p-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10 resize-none';
export const errMsg = (e, f) => e?.response?.data?.message || f;
export const fmtDate = (d, o) => (d ? new Date(String(d).length === 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-GB', o || { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function Field({ label, hint, error, children }) {
  return <label className="block"><span className="block text-[12.5px] font-semibold text-[#2d2a45] mb-1">{label}{hint && <span className="font-normal text-[#9a9aa8]"> {hint}</span>}</span>{children}{error && <span role="alert" className="block text-[12px] text-[#a02828] mt-1">{error}</span>}</label>;
}

export default function Modal({ title, sub, onClose, children, footer, wide }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? 'max-w-[700px]' : 'max-w-[520px]'} max-h-[90vh] flex flex-col bg-white rounded-3xl shadow-2xl overflow-hidden`} onClick={e => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 flex items-start gap-3">
          <div className="mr-auto min-w-0"><h2 className="text-[18px] font-semibold text-[#17113d]">{title}</h2>{sub && <div className="text-[12.5px] text-[#8a8a98] mt-0.5">{sub}</div>}</div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b] shrink-0"><X size={16} /></button>
        </div>
        <div className="px-6 pb-4 space-y-3 overflow-y-auto">{children}</div>
        {footer && <div className="px-6 py-4 flex items-center justify-end gap-2 border-t border-[#efeff4]">{footer}</div>}
      </div>
    </div>, document.body);
}
