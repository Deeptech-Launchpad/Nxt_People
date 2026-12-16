import React, { useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { btnPrimary } from '../page/Kit';
import { areaCls, errMsg } from '../page/Modal';

export const MOODS = [['😞', 'Struggling'], ['😕', 'Low'], ['😐', 'Okay'], ['🙂', 'Good'], ['😄', 'Great']];

/** One-tap weekly mood check-in. The note stays private unless the person shares it. */
export default function CheckinCard({ checkin, onSaved, compact }) {
  const [mood, setMood] = useState(checkin?.mood || 0);
  const [note, setNote] = useState(checkin?.note || '');
  const [share, setShare] = useState(!!checkin?.shareNote);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { const r = await api.post('/benefits/my/checkin', { mood, note: note || undefined, shareNote: share }); toast.success(r.data.message); onSaved?.(); }
    catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <div className="px-5 pb-5 space-y-3">
      <div className="flex gap-2">
        {MOODS.map(([e, l], i) => (
          <button key={l} onClick={() => setMood(i + 1)} title={l} className={`flex-1 rounded-xl py-2 text-[24px] border transition ${mood === i + 1 ? 'border-[#5b3fd0] bg-[#f1edff] scale-105' : 'border-[#ececf3] bg-white hover:bg-[#f7f7fb]'}`}>{e}</button>))}
      </div>
      {mood > 0 && <p className="text-[12.5px] text-[#6b6b7b]">{MOODS[mood - 1][1]}</p>}
      {!compact && (
        <>
          <textarea rows={2} className={areaCls} value={note} onChange={e => setNote(e.target.value)} placeholder="Anything on your mind? (optional)" maxLength={500} />
          <label className="flex items-start gap-2 text-[12.5px] text-[#4a4a5a]"><input type="checkbox" checked={share} disabled={!note} onChange={e => setShare(e.target.checked)} className="mt-0.5" />
            <span>Let HR read my note. Otherwise only you can see it — HR sees just anonymous totals.</span></label>
        </>)}
      <button className={btnPrimary} disabled={busy || !mood} onClick={save}>{busy ? 'Saving…' : checkin ? 'Update this week' : 'Check in'}</button>
    </div>
  );
}

