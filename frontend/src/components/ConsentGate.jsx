import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ShieldCheck, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';

/* Asks each person to read and accept the current privacy notice, once per
 * version. "Later" hides it until the next sign-in. Silent when HR has not
 * published a notice, or the person has already accepted it. */
export default function ConsentGate() {
  const { user } = useAuth();
  const [n, setN] = useState(null); const [busy, setBusy] = useState(false);
  const snoozed = sessionStorage.getItem('nx-consent-later') === '1';
  useEffect(() => {
    if (!user || snoozed) return;
    api.get('/privacy/notice').then(r => { const d = r.data.data; if (d.notice && !d.accepted) setN(d.notice); }).catch(() => {});
  }, [user?._id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!n) return null;
  const accept = async () => {
    setBusy(true);
    try { await api.post('/privacy/notice/accept'); toast.success('Thank you. Your agreement is recorded.'); setN(null); }
    catch { toast.error('Could not save. Please try again.'); } finally { setBusy(false); }
  };
  const later = () => { sessionStorage.setItem('nx-consent-later', '1'); setN(null); };
  return createPortal(
    <div className="fixed inset-0 z-[9500] bg-[#17113d]/50 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label={n.title} className="w-full max-w-[600px] max-h-[88vh] flex flex-col bg-white rounded-3xl shadow-2xl overflow-hidden">
        <div className="px-6 pt-6 pb-4 border-b border-[#efeff4] flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><ShieldCheck size={20} /></span>
          <div><h3 className="text-[17px] font-semibold text-[#17113d]">{n.title}</h3>
            <p className="text-[12.5px] text-[#8a8a98]">Please read how your information is used. Version {n.version}.</p></div>
        </div>
        <div className="px-6 py-4 overflow-y-auto text-[13.5px] leading-relaxed text-[#2d2a45] whitespace-pre-wrap">{n.body}</div>
        <div className="px-6 py-4 border-t border-[#efeff4] bg-[#fafafc] flex items-center justify-end gap-2">
          <button onClick={later} className="h-10 px-4 rounded-xl text-[13px] font-semibold text-[#4a4a5a] hover:bg-[#f0f0f5]">Later</button>
          <button onClick={accept} disabled={busy} className="h-10 px-5 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] inline-flex items-center gap-1.5 disabled:opacity-60">{busy && <Loader2 size={14} className="animate-spin" />} I have read and agree</button>
        </div>
      </div>
    </div>, document.body);
}
