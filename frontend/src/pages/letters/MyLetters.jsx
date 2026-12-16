import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, FileSignature, FileText, Loader2, PenLine, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import LetterViewer, { StatusPill, TrailList, downloadLetter, istTime } from '../../components/letters/LetterViewer';

/* The letters HR has issued to me, and the ones waiting for my signature. */

function SignPanel({ letter, fullName, onDone }) {
  const [name, setName] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');

  const sign = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/letters/${letter.id}/sign`, { typedName: name, consent: agree });
      toast.success(r.data.message);
      onDone(true);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not sign'); } finally { setBusy(false); }
  };
  const decline = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/letters/${letter.id}/decline`, { reason });
      toast.success(r.data.message);
      onDone(false);
    } catch (e) { toast.error(e.response?.data?.message || 'Could not send'); } finally { setBusy(false); }
  };

  const field = 'w-full h-10 px-3 rounded-xl border border-[#e4e4ec] text-[13.5px] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10';
  if (declining) {
    return (
      <div className="space-y-3">
        <h3 className="text-[15px] font-semibold text-[#17113d]">Not signing?</h3>
        <p className="text-[12.5px] text-[#6b6b7b]">Tell HR what is wrong. They can correct the letter and send it again.</p>
        <textarea rows={4} value={reason} onChange={e => setReason(e.target.value)} className={`${field} !h-auto py-2.5 resize-none`} placeholder="e.g. My designation is wrong" />
        <div className="flex gap-2">
          <button onClick={() => setDeclining(false)} className="pro-btn">Back</button>
          <button onClick={decline} disabled={busy || !reason.trim()} className="pro-btn !bg-[#b84a4a] !border-[#b84a4a] !text-white disabled:opacity-50">Send to HR</button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-[15px] font-semibold text-[#17113d] flex items-center gap-2"><FileSignature size={16} /> Sign this letter</h3>
        <p className="text-[12.5px] text-[#6b6b7b] mt-1">Read the letter on the left. Signing records your name, the time, your IP address and device, and adds a signature certificate to the letter.</p>
      </div>
      <label className="block">
        <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Type your full name: <b className="text-[#17113d]">{fullName}</b></span>
        <input value={name} onChange={e => setName(e.target.value)} className={field} placeholder={fullName} autoComplete="off" />
      </label>
      {name.trim() && <p className="text-[22px] text-[#1d3f9a] italic font-serif">{name.trim()}</p>}
      <label className="flex items-start gap-2 text-[12.5px] text-[#2d2a45]">
        <input type="checkbox" className="mt-0.5" checked={agree} onChange={e => setAgree(e.target.checked)} />
        I have read this letter and accept its contents. I agree that typing my name is my electronic signature.
      </label>
      <button onClick={sign} disabled={busy || !agree || !name.trim()} className="pro-btn is-primary w-full justify-center disabled:opacity-50">
        {busy ? <Loader2 size={14} className="animate-spin" /> : <PenLine size={14} />} Sign letter
      </button>
      <button onClick={() => setDeclining(true)} className="text-[12.5px] text-[#b84a4a] hover:underline">I don’t agree with this letter</button>
    </div>
  );
}

export default function MyLetters() {
  const { user } = useAuth();
  const fullName = `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    api.get('/letters/my').then(r => setRows(r.data.data)).catch(e => { setRows([]); toast.error(e.response?.data?.message || 'Could not load your letters'); });
  }, []);
  useEffect(load, [load]);

  const pending = (rows || []).filter(r => r.status === 'pending_signature');
  const others = (rows || []).filter(r => r.status !== 'pending_signature');

  const Row = ({ r }) => (
    <li className="px-5 py-3.5 flex flex-wrap items-center gap-3 border-b border-[#f3f3f7] last:border-0">
      <span className="w-10 h-10 rounded-xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center flex-shrink-0"><FileText size={18} /></span>
      <span className="flex-1 min-w-[200px]">
        <span className="block text-[13.5px] font-semibold text-[#17113d]">{r.title}</span>
        <span className="block text-[12px] text-[#8a8a98]">{r.refNo} · issued {istTime(r.issuedAt)}{r.signedAt ? ` · signed ${istTime(r.signedAt)}` : ''}</span>
        {r.status === 'declined' && r.declinedReason && <span className="block text-[12px] text-[#b84a4a]">You said: {r.declinedReason}</span>}
        {r.status === 'void' && r.voidedReason && <span className="block text-[12px] text-[#8a8a98]">Withdrawn: {r.voidedReason}</span>}
      </span>
      <StatusPill status={r.status} />
      {r.status === 'pending_signature'
        ? <button onClick={() => setOpen(r)} className="pro-btn is-primary is-sm"><PenLine size={13} /> Review & sign</button>
        : <>
          <button onClick={() => setOpen(r)} className="pro-icon" title="View"><Eye size={14} /></button>
          <button onClick={() => downloadLetter(r.id, `${r.title} ${r.refNo.replace(/\//g, '-')}`)} className="pro-icon" title="Download"><Download size={14} /></button>
        </>}
    </li>
  );

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">My letters</h1>
        <p className="text-[12.5px] text-[#6b6b7b] mt-1.5 inline-flex items-center gap-1.5"><ShieldCheck size={14} className="text-[#2f8f4e]" /> Letters HR has issued to you. Copies are also kept in your Documents.</p>
      </div>

      {rows === null ? (
        <div className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-16 rounded-xl bg-white animate-pulse" />)}</div>
      ) : !rows.length ? (
        <div className="pro-card p-10 text-center">
          <FileText size={28} className="mx-auto text-[#c4c4cf]" />
          <p className="text-[14px] font-semibold text-[#17113d] mt-2">No letters yet</p>
          <p className="text-[12.5px] text-[#8a8a98] mt-1">When HR issues you a letter it appears here.</p>
        </div>
      ) : (
        <>
          {!!pending.length && (
            <section className="pro-card overflow-hidden border-amber-200">
              <div className="px-5 py-3 bg-amber-50 border-b border-amber-100 text-[13px] font-semibold text-amber-800">
                {pending.length} letter{pending.length === 1 ? '' : 's'} waiting for your signature
              </div>
              <ul>{pending.map(r => <Row key={r.id} r={r} />)}</ul>
            </section>
          )}
          {!!others.length && (
            <section className="pro-card overflow-hidden">
              <ul>{others.map(r => <Row key={r.id} r={r} />)}</ul>
            </section>
          )}
        </>
      )}

      {open && (
        <LetterViewer
          letter={open}
          onClose={() => setOpen(null)}
          side={open.status === 'pending_signature'
            ? <SignPanel letter={open} fullName={fullName} onDone={() => { setOpen(null); load(); }} />
            : <div><h3 className="text-[14px] font-semibold text-[#17113d] mb-3">History</h3><TrailList letterId={open.id} /></div>}
        />
      )}
    </div>
  );
}
