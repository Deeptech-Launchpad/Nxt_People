import React, { useState } from 'react';
import api from '../utils/api';
import toast from 'react-hot-toast';

const labels = {
  pending: 'Awaiting HR review',
  verified: 'Verified',
  needs_correction: 'Correction requested',
};
const colors = {
  pending: 'text-slate-600 bg-slate-100',
  verified: 'text-emerald-800 bg-emerald-50',
  needs_correction: 'text-amber-800 bg-amber-50',
};

export default function DocumentVerification({ employeeId, doc, canVerify = false, onSaved }) {
  const current = doc.verificationStatus || 'pending';
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(current);
  const [note, setNote] = useState(doc.verificationNote || '');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api.patch(`/documents/${employeeId}/${doc._id}/verification`, { status, note });
      setOpen(false);
      toast.success('Review saved');
      onSaved?.();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save the review');
    } finally {
      setBusy(false);
    }
  }

  const stamp = doc.verifiedAt && new Date(doc.verifiedAt).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
  return (
    <span className="block mt-1 whitespace-normal">
      <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${colors[current] || colors.pending}`}>
        {labels[current] || labels.pending}
      </span>
      {current === 'verified' && <span className="ml-1 text-[11.5px] text-slate-500">{[doc.verifiedBy, stamp].filter(Boolean).join(' · ')}</span>}
      {canVerify && !open && <button type="button" className="ml-2 text-[12px] font-semibold text-brand-700 underline underline-offset-2"
        onClick={() => { setStatus(current); setNote(doc.verificationNote || ''); setOpen(true); }}>
        Review
      </button>}
      {doc.verificationNote && <span className="block mt-1 text-[12px] text-slate-600 break-words">{doc.verificationNote}</span>}
      {open && canVerify && (
        <span className="block space-y-2 mt-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
          <label className="block text-xs font-medium">Review status
            <select value={status} onChange={e => setStatus(e.target.value)} disabled={busy}
              className="block w-full p-1.5 mt-1 border rounded bg-white">
              {Object.entries(labels).map(([key, label]) => <option value={key} key={key} disabled={key === 'verified' && doc.fileMissing}>{label}</option>)}
            </select>
          </label>
          {status !== 'pending' && <label className="block text-xs font-medium">{status === 'needs_correction' ? 'What needs correcting?' : 'Note (optional)'}
            <textarea rows={2} value={note} maxLength={500} onChange={e => setNote(e.target.value)} disabled={busy}
              className="block w-full p-1.5 mt-1 border rounded bg-white" />
          </label>}
          <span className="flex flex-wrap gap-2">
            <button type="button" className="pro-btn is-primary is-sm" onClick={save}
              disabled={busy || (status === 'needs_correction' && !note.trim()) || (status === 'verified' && doc.fileMissing)}>{busy ? 'Saving…' : 'Save review'}</button>
            <button type="button" className="pro-btn is-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          </span>
        </span>
      )}
    </span>
  );
}
