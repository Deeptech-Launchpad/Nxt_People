import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Loader2, Play, ArrowRight } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost } from '../../components/page/Kit';
import Modal, { errMsg } from '../../components/page/Modal';

/* Year-end leave — see what carries forward and what lapses, then run it.
 * The rules (carry on/off, the cap) are set per leave type in Settings →
 * Leave Policy. Running it twice is safe. */

const Spin = () => <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#8a8a98]" /></div>;

export default function YearEnd() {
  const now = new Date().getFullYear();
  const [year, setYear] = useState(now - 1);
  const [data, setData] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setData(null);
    api.get(`/leave-year-end/preview?fromYear=${year}`).then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ byType: [], sample: { carried: [], lapsed: [] }, carriedCount: 0, lapsedCount: 0 }); });
  }, [year]);
  useEffect(load, [load]);
  const run = async () => {
    setBusy(true);
    try { const r = await api.post('/leave-year-end/run', { fromYear: year, confirm: true }); toast.success(r.data.message); setConfirm(false); load(); }
    catch (e) { toast.error(errMsg(e, 'Could not run')); } finally { setBusy(false); }
  };
  const ended = year < now;
  return (
    <Page>
      <PageHeader eyebrow="Leave Tracker" title="Year-end leave" subtitle="Carry forward unused leave and lapse the rest, as per each leave type's policy."
        actions={<div className="flex items-center gap-2">
          <select value={year} onChange={e => setYear(Number(e.target.value))} className="h-9 rounded-xl border border-[#e6e6ee] px-3 text-[13px]">
            {[now - 1, now - 2, now - 3].map(y => <option key={y} value={y}>{y} → {y + 1}</option>)}
          </select>
          <button onClick={() => setConfirm(true)} disabled={!ended || !data || (data.carriedCount + data.lapsedCount === 0)} className={`${btnPrimary} h-9`}><Play size={14} /> Run year-end</button>
        </div>} />
      {!data ? <Spin /> : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-[#e8f5ec] p-4"><b className="block text-[26px] text-[#1f5a35]">{data.carriedCount}</b><span className="text-[13px] text-[#1f5a35]">balances carry forward</span></div>
            <div className="rounded-2xl bg-[#fff3dc] p-4"><b className="block text-[26px] text-[#9a6208]">{data.lapsedCount}</b><span className="text-[13px] text-[#9a6208]">balances lapse</span></div>
          </div>
          <Panel title="By leave type" subtitle="Preview only — nothing changes until you run it.">
            {data.byType.length === 0 ? <Empty icon={CalendarClock} title="Nothing to roll over" text="Either every balance was used, or carry-forward is off for all leave types." />
              : <table className="w-full text-[13px]"><thead><tr className="text-left text-[#8a8a98]"><th className="px-5 py-2 font-medium">Leave type</th><th className="py-2 font-medium">Carry forward</th><th className="py-2 font-medium">Lapse</th></tr></thead>
                <tbody className="divide-y divide-[#f0f0f5]">{data.byType.map(t => (
                  <tr key={t.typeName}><td className="px-5 py-2.5 font-semibold text-[#17113d]">{t.typeName}</td>
                    <td className="py-2.5">{t.carried} people · {t.carriedDays} days</td><td className="py-2.5">{t.lapsed} people · {t.lapsedDays} days</td></tr>))}</tbody></table>}
          </Panel>
          {!ended && <p className="text-[12.5px] text-[#8a8a98]">{year} has not ended yet, so it cannot be run.</p>}
        </>)}
      {confirm && (
        <Modal title="Run year-end?" sub={`${year} → ${year + 1}`} onClose={() => setConfirm(false)}
          footer={<><button onClick={() => setConfirm(false)} className={btnGhost}>Cancel</button>
            <button onClick={run} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <ArrowRight size={14} />} Run it</button></>}>
          <p className="text-[13px] text-[#4a4a5a]">This updates {data.carriedCount + data.lapsedCount} leave balances. It is safe to run again — it will not double-count.</p>
        </Modal>)}
    </Page>
  );
}
