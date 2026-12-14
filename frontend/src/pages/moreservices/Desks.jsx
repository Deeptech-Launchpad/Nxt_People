import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Armchair, DoorOpen, Plus, Loader2, X, Check, Users, CalendarCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, btnPrimary, btnGhost, seg } from '../../components/page/Kit';
import Modal, { Field, inputCls, errMsg, fmtDate } from '../../components/page/Modal';
import { askConfirm } from '../../utils/confirm';

/* Desk & room booking — pick a day, see what's free, take a seat.
 * One seat per person per day; a seat can be booked up to 30 days ahead. */

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nm = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const DAYS = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d; });

function AddSeats({ onClose, onDone, zones }) {
  const [f, setF] = useState({ kind: 'desk', zone: zones[0] || 'Main floor', prefix: 'D-', count: 10, capacity: 6 }); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const go = async () => { setBusy(true); try { const r = await api.post('/desks', { ...f, prefix: f.kind === 'room' ? (f.prefix === 'D-' ? 'Room ' : f.prefix) : f.prefix }); toast.success(r.data.message); onDone(); } catch (e) { toast.error(errMsg(e, 'Could not add')); } finally { setBusy(false); } };
  return (
    <Modal title="Add seats or rooms" sub="They appear for everyone straight away." onClose={onClose}
      footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || !f.zone.trim() || !(+f.count > 0)} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add</button></>}>
      <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{[['desk', 'Desks'], ['room', 'Meeting rooms']].map(([k, l]) => <button key={k} type="button" className={seg(f.kind === k)} onClick={() => setF(s => ({ ...s, kind: k, prefix: k === 'room' ? 'Room ' : 'D-', count: k === 'room' ? 3 : 10 }))}>{l}</button>)}</div>
      <Field label="Zone / floor"><input list="dz" value={f.zone} onChange={e => set('zone', e.target.value)} className={inputCls} maxLength={60} /><datalist id="dz">{zones.map(z => <option key={z} value={z} />)}</datalist></Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Name starts with"><input value={f.prefix} onChange={e => set('prefix', e.target.value)} className={inputCls} maxLength={20} /></Field>
        <Field label="How many"><input type="number" min={1} max={200} value={f.count} onChange={e => set('count', e.target.value)} className={inputCls} /></Field>
        {f.kind === 'room' && <Field label="Seats in room"><input type="number" min={1} value={f.capacity} onChange={e => set('capacity', e.target.value)} className={inputCls} /></Field>}
      </div>
      <p className="text-[12.5px] text-[#8a8a98]">Example: “{f.prefix}1” … “{f.prefix}{f.count || 1}”. Names that already exist in the zone are skipped.</p>
    </Modal>
  );
}

export default function Desks() {
  const { user } = useAuth(); const hr = isFullAccess(user);
  const [date, setDate] = useState(ymd(new Date())); const [data, setData] = useState(null); const [mine, setMine] = useState([]);
  const [confirm, setConfirm] = useState(null); const [busy, setBusy] = useState(false); const [adding, setAdding] = useState(false); const [zone, setZone] = useState('all');
  const load = useCallback(() => Promise.all([api.get('/desks', { params: { date } }), api.get('/desks/mine')])
    .then(([a, b]) => { setData(a.data); setMine(b.data.data || []); }).catch(() => { setData({ data: [] }); toast.error('Could not load seats'); }), [date]);
  useEffect(() => { load(); }, [load]);

  const seats = data?.data || [];
  const zones = useMemo(() => [...new Set(seats.map(s => s.zone))], [seats]);
  const shown = seats.filter(s => zone === 'all' || s.zone === zone);
  const byZone = shown.reduce((m, s) => ((m[s.zone] ||= []).push(s), m), {});
  const free = seats.filter(s => !s.bookedById).length;
  const my = data?.myBooking; const bookedDates = new Set(mine.map(m => m.date));

  const book = async () => {
    setBusy(true);
    try { const r = await api.post('/desks/book', { deskId: confirm._id, date }); toast.success(r.data.message); setConfirm(null); load(); }
    catch (e) { toast.error(errMsg(e, 'Could not book')); setConfirm(null); load(); } finally { setBusy(false); }
  };
  const cancel = async (id) => { try { const r = await api.delete(`/desks/bookings/${id}`); toast.success(r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not cancel')); } };
  const click = async (s) => {
    if (s.mine) return cancel(s.bookingId);
    if (s.bookedById) return hr ? (await askConfirm(`Cancel ${nm(s.bookedBy)}’s booking of ${s.label}?`) && cancel(s.bookingId)) : null;
    if (my) return toast(`You already have ${my.label} that day — tap it to cancel and pick another.`, { icon: 'ℹ️' });
    setConfirm(s);
  };

  return (
    <Page>
      <PageHeader eyebrow="Services" title="Desk & room booking" subtitle="Pick a day, see what’s free, and take a seat. One seat per person per day."
        actions={hr && <button onClick={() => setAdding(true)} className={btnPrimary}><Plus size={14} /> Add seats</button>} />

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="tablist" aria-label="Day">
        {DAYS.map((d, i) => { const k = ymd(d); const on = k === date; return (
          <button key={k} role="tab" aria-selected={on} onClick={() => setDate(k)} className={`shrink-0 w-[68px] py-2.5 rounded-2xl border text-center transition-all relative ${on ? 'bg-[#2a2260] border-[#2a2260] text-white shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)]' : 'bg-white border-[#ececf2] text-[#4a4a5a] hover:border-[#cfcfe0]'}`}>
            <span className={`block text-[10.5px] font-bold uppercase tracking-wider ${on ? 'text-white/70' : 'text-[#9a9aa8]'}`}>{i === 0 ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'short' })}</span>
            <span className="block text-[18px] font-semibold leading-tight">{d.getDate()}</span>
            <span className={`block text-[10.5px] ${on ? 'text-white/70' : 'text-[#9a9aa8]'}`}>{d.toLocaleDateString('en-GB', { month: 'short' })}</span>
            {bookedDates.has(k) && <i className={`absolute top-2 right-2 w-2 h-2 rounded-full ${on ? 'bg-[#b8ee5d]' : 'bg-[#2f8f4e]'}`} title="You have a seat" />}
          </button>); })}
      </div>

      {my && (
        <div className="rounded-2xl p-4 flex flex-wrap items-center gap-3 bg-[#e8f5ec] border border-[#cfe8d6]" style={{ animation: 'obUp .35s both' }}>
          <CalendarCheck size={20} className="text-[#2f8f4e]" />
          <p className="mr-auto text-[13.5px] text-[#1f5a35]"><b>{my.label}</b> in {my.zone} is yours on {fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}.</p>
          <button onClick={() => cancel(my._id)} className="h-9 px-3 rounded-xl border border-[#b7dcc3] bg-white text-[12.5px] font-semibold text-[#2f8f4e] hover:bg-[#f4fbf6]">Cancel booking</button>
        </div>)}

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6] overflow-x-auto max-w-full">{['all', ...zones].map(z => <button key={z} className={seg(zone === z)} onClick={() => setZone(z)}>{z === 'all' ? 'All areas' : z}</button>)}</div>
        <div className="ml-auto flex items-center gap-4 text-[12px] text-[#6b6b7b]">
          <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-white border-2 border-[#2f8f4e]" /> Free</span>
          <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-[#e6e6ee]" /> Taken</span>
          <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-[#5b3fd0]" /> Yours</span>
          <b className="text-[#17113d]">{free} of {seats.length} free</b>
        </div>
      </div>

      {data === null ? <div className="p-16 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div>
        : seats.length === 0 ? <Panel><Empty icon={Armchair} title="No seats set up yet" text={hr ? 'Add your first desks with “Add seats”.' : 'HR hasn’t set up desks yet.'} /></Panel>
        : Object.entries(byZone).map(([z, list]) => (
          <Panel key={z} title={z} subtitle={`${list.filter(s => !s.bookedById).length} free of ${list.length}`}>
            <div className="p-5 grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(92px,1fr))' }}>
              {list.map((s, i) => {
                const Icon = s.kind === 'room' ? DoorOpen : Armchair;
                const cls = s.mine ? 'bg-[#5b3fd0] border-[#5b3fd0] text-white' : s.bookedById ? 'bg-[#eeeef4] border-[#eeeef4] text-[#9a9aa8] ' + (hr ? 'cursor-pointer' : 'cursor-not-allowed') : 'bg-white border-[#2f8f4e]/60 text-[#17113d] hover:bg-[#f1faf4] hover:-translate-y-0.5';
                return (
                  <button key={s._id} onClick={() => click(s)} title={s.bookedBy ? `${nm(s.bookedBy)}${s.mine ? ' (you)' : ''}` : `${s.label} — free`} aria-label={`${s.label}, ${s.mine ? 'yours' : s.bookedById ? 'taken by ' + nm(s.bookedBy) : 'free'}`}
                    className={`rounded-xl border-2 py-3 px-2 flex flex-col items-center gap-1 transition-all ${cls}`} style={{ animation: `obUp .35s ${Math.min(i, 20) * 15}ms both` }}>
                    <Icon size={18} />
                    <span className="text-[12.5px] font-semibold">{s.label}</span>
                    <span className="text-[10.5px] leading-tight truncate max-w-full">{s.mine ? 'You' : s.bookedBy ? s.bookedBy.firstName : s.kind === 'room' && s.capacity ? <><Users size={9} className="inline -mt-0.5" /> {s.capacity}</> : 'Free'}</span>
                  </button>); })}
            </div>
          </Panel>))}

      {mine.length > 0 && (
        <Panel title="My upcoming bookings">
          <ul className="divide-y divide-[#f0f0f5]">{mine.map(m => (
            <li key={m._id} className="flex items-center gap-3 px-5 py-3"><Armchair size={16} className="text-[#9a9aa8]" /><span className="mr-auto text-[13.5px] text-[#2d2a45]"><b>{m.label}</b> · {m.zone}</span><button onClick={() => setDate(m.date)} className="text-[12.5px] text-[#5b3fd0] font-semibold hover:underline">{fmtDate(m.date, { weekday: 'short', day: 'numeric', month: 'short' })}</button><button onClick={() => cancel(m._id)} aria-label="Cancel booking" className="w-8 h-8 rounded-lg text-[#b84a4a] hover:bg-[#fdeeee] flex items-center justify-center"><X size={14} /></button></li>))}</ul>
        </Panel>)}

      {confirm && (
        <Modal title={`Book ${confirm.label}?`} sub={`${confirm.zone} · ${fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}`} onClose={() => setConfirm(null)}
          footer={<><button onClick={() => setConfirm(null)} className={btnGhost}>Not now</button><button onClick={book} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Book it</button></>}>
          <p className="text-[13.5px] text-[#4a4a5a]">It will be held for you for the whole day. You can cancel any time from this page.</p>
        </Modal>)}
      {adding && <AddSeats zones={zones} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </Page>
  );
}
