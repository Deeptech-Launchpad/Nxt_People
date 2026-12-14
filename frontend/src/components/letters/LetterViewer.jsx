import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';

/* A letter's PDF in a large dialog, with an optional side panel (signing,
 * the audit trail). Opening it as the employee is what records "viewed". */

export async function downloadLetter(id, name, version) {
  try {
    const r = await api.get(`/letters/${id}/pdf`, { params: { download: 1, ...(version ? { version } : {}) }, responseType: 'blob' });
    const url = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name || 'letter'}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    toast.error('Could not download the letter');
  }
}

export const LETTER_STATUS = {
  issued: { label: 'Issued', cls: 'bg-emerald-50 text-emerald-700' },
  pending_signature: { label: 'Waiting for signature', cls: 'bg-amber-50 text-amber-700' },
  signed: { label: 'Signed', cls: 'bg-indigo-50 text-indigo-700' },
  declined: { label: 'Declined', cls: 'bg-rose-50 text-rose-700' },
  void: { label: 'Withdrawn', cls: 'bg-slate-100 text-slate-500' },
};

export function StatusPill({ status }) {
  const s = LETTER_STATUS[status] || { label: status, cls: 'bg-slate-100 text-slate-600' };
  return <span className={`inline-flex items-center h-6 px-2 rounded-md text-[11.5px] font-semibold whitespace-nowrap ${s.cls}`}>{s.label}</span>;
}

export const istTime = (t) => (t ? new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export function TrailList({ letterId }) {
  const [trail, setTrail] = useState(null);
  useEffect(() => {
    api.get(`/letters/${letterId}/trail`).then(r => setTrail(r.data.data)).catch(() => setTrail({ events: [] }));
  }, [letterId]);
  if (!trail) return <p className="text-[12.5px] text-slate-500">Loading…</p>;
  return (
    <div className="space-y-3">
      <ol className="relative border-l border-[#e4e4ec] ml-1.5 space-y-3">
        {trail.events.map((e, i) => (
          <li key={i} className="pl-4">
            <span className="absolute -left-[5px] mt-1.5 w-2.5 h-2.5 rounded-full bg-[#2a2260]" />
            <p className="text-[12.5px] font-semibold text-[#17113d]">{e.label}</p>
            <p className="text-[11.5px] text-[#8a8a98]">{istTime(e.at)}{e.actor ? ` · ${e.actor}` : ''}{e.ip ? ` · IP ${e.ip}` : ''}</p>
            {e.detail?.reason && <p className="text-[11.5px] text-[#4a4a5a] mt-0.5">“{e.detail.reason}”</p>}
          </li>
        ))}
      </ol>
      {trail.originalSha256 && (
        <div className="text-[11px] text-[#8a8a98] break-all">
          <p><b className="text-[#4a4a5a]">Original SHA-256</b><br />{trail.originalSha256}</p>
          {trail.signedSha256 && <p className="mt-1.5"><b className="text-[#4a4a5a]">Signed copy SHA-256</b><br />{trail.signedSha256}</p>}
        </div>
      )}
    </div>
  );
}

export default function LetterViewer({ letter, onClose, onViewed, side, version }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let objectUrl;
    api.get(`/letters/${letter.id}/pdf`, { params: version ? { version } : {}, responseType: 'blob' })
      .then(r => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
        setUrl(objectUrl);
        onViewed?.();
      })
      .catch(() => alive && setFailed(true));
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letter.id, version]);
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const fileName = `${letter.title} ${String(letter.refNo || '').replace(/\//g, '-')}`;
  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={letter.title} onClick={e => e.stopPropagation()}
        className="w-full max-w-[1100px] h-[88vh] bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col">
        <div className="px-6 py-4 border-b border-[#efeff4] flex items-center gap-3">
          <div className="mr-auto min-w-0">
            <h2 className="text-[17px] font-semibold text-[#17113d] truncate">{letter.title}</h2>
            <p className="text-[12px] text-[#8a8a98]">{letter.refNo}{letter.employeeName ? ` · ${letter.employeeName}` : ''}</p>
          </div>
          <StatusPill status={letter.status} />
          <button onClick={() => downloadLetter(letter.id, fileName, version)} className="pro-btn is-sm"><Download size={13} /> Download</button>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
        </div>
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          <div className="flex-1 min-h-[300px] bg-[#f4f4f8]">
            {failed ? <p className="p-6 text-[13px] text-[#b84a4a]">The letter could not be opened.</p>
              : url ? <iframe title={letter.title} src={url} className="w-full h-full border-0" />
                : <div className="h-full flex items-center justify-center text-[#8a8a98]"><Loader2 className="animate-spin" /></div>}
          </div>
          {side && <aside className="lg:w-[340px] border-t lg:border-t-0 lg:border-l border-[#efeff4] p-5 overflow-y-auto">{side}</aside>}
        </div>
      </div>
    </div>, document.body);
}
