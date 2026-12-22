import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Paperclip, Trash2 } from 'lucide-react';

/* The chrome every request modal shares: title, body, Submit/Cancel, and the
 * status legend the reference pins to the footer.
 *
 * They open OVER the day row you pressed rather than navigating. Sending you
 * to a list page to press "New Request" and retype the date you had just
 * clicked was the whole complaint.
 */

/* The reference's footer key. It explains the row colours in the weekly log,
 * so it belongs on the request that is about to change one of them. */
const LEGEND = [
  { label: 'Unpaid leave', color: '#ef4444' },
  { label: 'Absent',       color: '#f97316' },
  { label: 'Paid leave',   color: '#22c55e' },
  { label: 'On Duty',      color: '#a855f7' },
  { label: 'Weekend',      color: '#f59e0b' },
  { label: 'Holidays',     color: '#4f4880' },
];

export function StatusLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
      {LEGEND.map(l => (
        <span key={l.label} className="flex items-center gap-1.5 text-[13px] text-slate-600">
          <span className="w-[3px] h-3.5 rounded-sm" style={{ background: l.color }} />
          {l.label}
        </span>
      ))}
    </div>
  );
}

export function Field({ label, required, children, hint }) {
  return (
    <div>
      <label className="block text-[12.5px] font-semibold text-[#4a4a5a] mb-1.5">
        {label} {required && <span className="text-rose-500">*</span>}
      </label>
      {children}
      {hint && <p className="text-[11.5px] text-[#9a9aa8] mt-1">{hint}</p>}
    </div>
  );
}

export const inputClass =
  'w-full h-10 border border-[#e2e2ea] rounded-xl px-3 text-[13.5px] text-[#17113d] bg-white focus:outline-none focus:border-[#a9a5c4] focus:ring-2 focus:ring-[#ecebf3] transition';

/* Attachment picker. Named `Attachment` to match the reference, but only the
 * local-file source — Zoho also offers WorkDrive and a URL, which are its own
 * storage products and not something we have. Offering them greyed would be
 * three dead links; one working control is better. */
export function AttachmentField({ file, onChange, accept = '.pdf,.xls,.xlsx,.doc,.docx,.png,.jpg,.jpeg', maxMB = 5 }) {
  const ref = useRef(null);
  return (
    <div>
      {file ? (
        <div className="flex items-center justify-between gap-3 border border-slate-200 rounded-lg px-3 py-2.5">
          <span className="flex items-center gap-2 text-[14px] text-slate-700 min-w-0">
            <Paperclip size={15} className="flex-shrink-0 text-slate-400" />
            <span className="truncate">{file.name}</span>
            <span className="text-slate-400 flex-shrink-0">
              {(file.size / 1024).toFixed(0)} KB
            </span>
          </span>
          <button onClick={() => { onChange(null); if (ref.current) ref.current.value = ''; }}
            className="text-slate-400 hover:text-rose-600 flex-shrink-0">
            <Trash2 size={15} />
          </button>
        </div>
      ) : (
        <button onClick={() => ref.current?.click()}
          className="w-full border-2 border-dashed border-slate-200 rounded-lg py-4 text-center hover:border-brand-300 hover:bg-brand-50/30 transition-colors">
          <span className="text-[14px] text-brand-600 font-medium">Choose a file</span>
          <span className="block text-[12.5px] text-slate-400 mt-0.5">
            PDF, XLS, DOC or an image · up to {maxMB} MB
          </span>
        </button>
      )}
      <input ref={ref} type="file" accept={accept} className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          if (!f) return;
          // Refused here as well as on the server, so the person is told before
          // waiting for an upload that was never going to be accepted.
          if (f.size > maxMB * 1024 * 1024) {
            e.target.value = '';
            onChange(null, `That file is ${(f.size / 1024 / 1024).toFixed(1)} MB — the limit is ${maxMB} MB.`);
            return;
          }
          onChange(f);
        }} />
    </div>
  );
}

/* `footer`, when given, replaces the Cancel / Submit pair — used once a request
 * has gone through and the dialog is showing what happened next. */
export default function RequestShell({ title, onClose, onSubmit, submitting, submitLabel = 'Submit', children, wide, footer }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-[#0e0a26]/45 backdrop-blur-[2px]"
      onClick={e => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`bg-white rounded-2xl w-full ${wide ? 'max-w-2xl' : 'max-w-[560px]'} flex flex-col max-h-[90vh] shadow-[0_40px_80px_-30px_rgba(14,10,38,.55)]`}
        style={{ animation: 'hm-rise .3s cubic-bezier(.2,.8,.2,1) both' }}>
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-[#efeff4] flex-shrink-0">
          <h3 className="text-[17px] font-semibold text-[#17113d]">{title}</h3>
          <button onClick={onClose} aria-label="Close"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-[#9a9aa8] hover:bg-[#f4f4f8] hover:text-[#17113d]">
            <X size={17} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 req-body req-scroll">{children}</div>

        {footer ? (
          <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-[#efeff4] bg-[#fafafc] rounded-b-2xl flex-shrink-0">{footer}</div>
        ) : (
        <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-[#efeff4] bg-[#fafafc] rounded-b-2xl flex-shrink-0">
          <button onClick={onClose}
            className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-[#4a4a5a] hover:bg-[#f0f0f5]">
            Cancel
          </button>
          <button onClick={onSubmit} disabled={submitting}
            className="h-10 px-5 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] disabled:opacity-50">
            {submitting ? 'Submitting…' : submitLabel}
          </button>
        </div>
        )}
      </div>
    </div>,
    document.body
  );
}
