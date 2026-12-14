import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Laptop, Monitor, Smartphone, CreditCard, KeyRound, Cable, Package, Plus, Search, X, Check, CheckCircle2,
  Loader2, Wrench, Archive, UserPlus, Undo2, Boxes, Pencil, MonitorSmartphone,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnPrimary, btnGhost, seg } from '../../components/page/Kit';

/* ─────────────────────────────────────────────────────────────────────────
 *  Company assets — what you hold, and (for HR) what the company owns.
 *  An employee confirms receipt; HR hands items out and takes them back, and
 *  the condition is written down both ways so a return is never an argument.
 * ──────────────────────────────────────────────────────────────────────── */

const CATS = {
  laptop: ['Laptop', Laptop], desktop: ['Desktop', MonitorSmartphone], monitor: ['Monitor', Monitor], phone: ['Phone', Smartphone],
  sim: ['SIM card', CreditCard], id_card: ['ID card', CreditCard], access_card: ['Access card', KeyRound],
  accessory: ['Accessory', Cable], other: ['Other', Package],
};
const COND = { new: 'New', good: 'Good', fair: 'Fair', poor: 'Poor' };
const STATUS = {
  available: ['In stock', 'bg-[#e8f5ec] text-[#2f8f4e]'], assigned: ['With someone', 'bg-[#e6f6fc] text-[#1b7fa6]'],
  repair: ['In repair', 'bg-[#fdf4e3] text-[#a06a0a]'], retired: ['Retired', 'bg-[#eeeef4] text-[#6b6b7b]'],
};
const nm = (p) => `${p?.firstName || ''} ${p?.lastName || ''}`.trim();
const fmt = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const errMsg = (e, f) => e?.response?.data?.message || f;
const inputCls = 'w-full h-10 px-3 rounded-xl border border-[#e2e2ea] text-[13.5px] bg-white outline-none focus:border-[#5b3fd0] focus:ring-4 focus:ring-[#5b3fd0]/10';

function CatIcon({ k, size = 20, className = '' }) { const I = (CATS[k] || CATS.other)[1]; return <I size={size} className={className} />; }

function Modal({ title, sub, onClose, children, footer }) {
  useEffect(() => { const h = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[9000] bg-[#17113d]/40 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-[500px] bg-white rounded-3xl shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="px-6 pt-5 pb-3 flex items-start gap-3">
          <div className="mr-auto"><h2 className="text-[18px] font-semibold text-[#17113d]">{title}</h2>{sub && <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{sub}</p>}</div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
        </div>
        <div className="px-6 pb-3 space-y-3">{children}</div>
        <div className="px-6 py-4 flex justify-end gap-2 border-t border-[#efeff4]">{footer}</div>
      </div>
    </div>, document.body);
}
const Field = ({ label, children, hint }) => <label className="block text-[12px] font-semibold text-[#4a4a5a]">{label}{hint && <span className="font-normal text-[#9a9aa8]"> {hint}</span>}<div className="mt-1 font-normal">{children}</div></label>;

/* ── Employee: what I hold ─────────────────────────────────────────────── */
function MyItems() {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(() => api.get('/assets/my').then(r => setRows(r.data.data || [])).catch(() => { toast.error('Could not load your items'); setRows([]); }), []);
  useEffect(() => { load(); }, [load]);
  const ack = async (id) => {
    setBusy(id);
    try { await api.post(`/assets/assignments/${id}/ack`); toast.success('Marked as received'); await load(); }
    catch (e) { toast.error(errMsg(e, 'Could not confirm')); } finally { setBusy(''); }
  };
  if (!rows) return <Panel><div className="p-14 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div></Panel>;
  const now = rows.filter(r => !r.returnedOn), past = rows.filter(r => r.returnedOn);
  const waiting = now.filter(r => !r.acknowledgedAt).length;
  if (!rows.length) return <Panel><Empty icon={Boxes} title="Nothing assigned to you" text="Laptops, phones, ID cards and other company items given to you will show up here." /></Panel>;
  return (
    <div className="space-y-4">
      {waiting > 0 && <div className="px-4 py-3 rounded-2xl bg-[#fdf4e3] border border-[#f3dfb6] text-[13px] text-[#7a5208] font-medium">You have {waiting} {waiting === 1 ? 'item' : 'items'} to confirm. Tap “I’ve received this” once it is in your hands.</div>}
      <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {now.map((r, i) => (
          <div key={r._id} className="bg-white rounded-2xl border border-[#ececf2] p-4" style={{ animation: `obUp .45s ${i * 50}ms cubic-bezier(.2,.8,.2,1) both` }}>
            <div className="flex items-start gap-3">
              <span className="w-11 h-11 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><CatIcon k={r.asset.category} /></span>
              <div className="min-w-0 mr-auto"><p className="text-[14px] font-semibold text-[#17113d] truncate">{r.asset.name}</p><p className="text-[12px] text-[#8a8a98]">{r.asset.tag}{r.asset.serialNo ? ` · S/N ${r.asset.serialNo}` : ''}</p></div>
            </div>
            <p className="text-[12px] text-[#8a8a98] mt-3">Given on <b className="text-[#4a4a5a]">{fmt(r.assignedOn)}</b>{r.conditionOut ? ` · ${COND[r.conditionOut]} condition` : ''}</p>
            {r.assignNote && <p className="text-[12.5px] text-[#6b6b7b] mt-1">{r.assignNote}</p>}
            <div className="mt-3">
              {r.acknowledgedAt
                ? <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#2f8f4e]"><CheckCircle2 size={15} /> Received on {fmt(r.acknowledgedAt)}</span>
                : <button onClick={() => ack(r._id)} disabled={busy === r._id} className={btnPrimary}>{busy === r._id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} I’ve received this</button>}
            </div>
          </div>
        ))}
        {!now.length && <p className="text-[13px] text-[#8a8a98] col-span-full">You aren’t holding anything right now.</p>}
      </div>
      {past.length > 0 && (
        <Panel title="Returned" subtitle="Items you have handed back">
          <ul className="divide-y divide-[#f0f0f5]">
            {past.map(r => <li key={r._id} className="flex items-center gap-3 px-5 py-3"><CatIcon k={r.asset.category} size={16} className="text-[#9a9aa8]" /><span className="mr-auto text-[13.5px] text-[#4a4a5a]">{r.asset.name} <span className="text-[#9a9aa8]">· {r.asset.tag}</span></span><span className="text-[12px] text-[#8a8a98]">Returned {fmt(r.returnedOn)}</span></li>)}
          </ul>
        </Panel>
      )}
    </div>
  );
}

/* ── HR: inventory ─────────────────────────────────────────────────────── */
function ItemForm({ item, onClose, onSaved }) {
  const [f, setF] = useState({ tag: item?.tag || '', name: item?.name || '', category: item?.category || 'laptop', serialNo: item?.serialNo || '', condition: item?.condition || 'good', purchasedOn: item?.purchasedOn || '', notes: item?.notes || '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!f.name.trim() || (!item && !f.tag.trim())) return toast.error('Add a tag and a name');
    setBusy(true);
    try {
      if (item) await api.put(`/assets/${item._id}`, f); else await api.post('/assets', f);
      toast.success(item ? 'Item updated' : 'Item added'); onSaved();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title={item ? 'Edit item' : 'Add an item'} onClose={onClose} footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={save} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Save</button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Asset tag" hint={item ? '' : '(unique)'}><input disabled={!!item} value={f.tag} onChange={e => setF({ ...f, tag: e.target.value })} placeholder="e.g. LAP-0042" className={`${inputCls} disabled:bg-[#f6f7fa]`} /></Field>
        <Field label="Type"><select value={f.category} onChange={e => setF({ ...f, category: e.target.value })} className={inputCls}>{Object.entries(CATS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      </div>
      <Field label="Name"><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Dell Latitude 5440" className={inputCls} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Serial number" hint="(optional)"><input value={f.serialNo} onChange={e => setF({ ...f, serialNo: e.target.value })} className={inputCls} /></Field>
        <Field label="Condition"><select value={f.condition} onChange={e => setF({ ...f, condition: e.target.value })} className={inputCls}>{Object.entries(COND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      </div>
      <Field label="Bought on" hint="(optional)"><input type="date" value={f.purchasedOn} onChange={e => setF({ ...f, purchasedOn: e.target.value })} className={inputCls} /></Field>
      <Field label="Notes" hint="(optional)"><input value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} className={inputCls} /></Field>
    </Modal>
  );
}

function AssignForm({ item, onClose, onSaved }) {
  const [people, setPeople] = useState([]); const [q, setQ] = useState(''); const [pick, setPick] = useState(null);
  const [cond, setCond] = useState(item.condition); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/employees?limit=1000&status=active').then(r => setPeople(r.data.data || [])).catch(() => toast.error('Could not load employees')); }, []);
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return people.filter(p => !t || `${p.firstName} ${p.lastName} ${p.employeeId}`.toLowerCase().includes(t)).slice(0, 30); }, [people, q]);
  const go = async () => {
    if (!pick) return toast.error('Choose who is getting this');
    setBusy(true);
    try { await api.post(`/assets/${item._id}/assign`, { employeeId: pick._id || pick.id, conditionOut: cond, note }); toast.success(`${item.name} assigned`); onSaved(); }
    catch (e) { toast.error(errMsg(e, 'Could not assign')); } finally { setBusy(false); }
  };
  return (
    <Modal title="Assign item" sub={`${item.name} · ${item.tag}`} onClose={onClose} footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy || !pick} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />} Assign</button></>}>
      {pick ? (
        <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#f6f7fa] border border-[#ececf2]">
          <Avatar first={pick.firstName} last={pick.lastName} photo={pick.photoUrl} size={38} />
          <div className="mr-auto min-w-0"><p className="text-[14px] font-semibold text-[#17113d] truncate">{nm(pick)}</p><p className="text-[12px] text-[#8a8a98] truncate">{pick.employeeId} · {pick.designation || pick.department || '—'}</p></div>
          <button onClick={() => setPick(null)} className="text-[12px] font-semibold text-[#5b3fd0]">Change</button>
        </div>
      ) : (
        <>
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name or employee ID" className={`${inputCls} pl-9`} /></div>
          <ul className="max-h-[210px] overflow-y-auto -mx-1">
            {shown.map(p => <li key={p._id || p.id}><button onClick={() => setPick(p)} className="w-full flex items-center gap-3 px-2 py-1.5 rounded-xl hover:bg-[#f4f4f8] text-left"><Avatar first={p.firstName} last={p.lastName} photo={p.photoUrl} size={32} /><span className="min-w-0"><b className="block text-[13.5px] font-semibold text-[#17113d] truncate">{nm(p)}</b><small className="block text-[12px] text-[#8a8a98] truncate">{p.employeeId} · {p.designation || p.department || '—'}</small></span></button></li>)}
          </ul>
        </>
      )}
      <Field label="Condition when handed over"><select value={cond} onChange={e => setCond(e.target.value)} className={inputCls}>{Object.entries(COND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Note" hint="(optional — e.g. charger and bag included)"><input value={note} onChange={e => setNote(e.target.value)} className={inputCls} /></Field>
    </Modal>
  );
}

function ReturnForm({ item, onClose, onSaved }) {
  const [cond, setCond] = useState('good'); const [repair, setRepair] = useState(false); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await api.post(`/assets/${item._id}/return`, { conditionIn: cond, needsRepair: repair, note }); toast.success('Item taken back'); onSaved(); }
    catch (e) { toast.error(errMsg(e, 'Could not record the return')); } finally { setBusy(false); }
  };
  return (
    <Modal title="Take item back" sub={`${item.name} · from ${nm(item.holder?.employee)}`} onClose={onClose} footer={<><button onClick={onClose} className={btnGhost}>Cancel</button><button onClick={go} disabled={busy} className={btnPrimary}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />} Confirm return</button></>}>
      <Field label="Condition now"><select value={cond} onChange={e => setCond(e.target.value)} className={inputCls}>{Object.entries(COND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <label className="flex items-center gap-2 text-[13px] text-[#4a4a5a]"><input type="checkbox" checked={repair} onChange={e => setRepair(e.target.checked)} className="w-4 h-4 accent-[#5b3fd0]" /> It needs repair before it can be used again</label>
      <Field label="Note" hint="(optional)"><input value={note} onChange={e => setNote(e.target.value)} placeholder="Scratches, missing charger…" className={inputCls} /></Field>
    </Modal>
  );
}

function Inventory() {
  const [rows, setRows] = useState(null); const [q, setQ] = useState(''); const [filter, setFilter] = useState('all');
  const [modal, setModal] = useState(null); // {type:'add'|'edit'|'assign'|'return', item}
  const load = useCallback(() => api.get('/assets').then(r => setRows(r.data.data || [])).catch(() => { toast.error('Could not load the inventory'); setRows([]); }), []);
  useEffect(() => { load(); }, [load]);
  const setStatus = async (item, status) => {
    try { await api.put(`/assets/${item._id}`, { status }); toast.success('Updated'); load(); } catch (e) { toast.error(errMsg(e, 'Could not update')); }
  };
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (rows || []).filter(r => filter === 'all' || r.status === filter)
      .filter(r => !t || `${r.tag} ${r.name} ${r.serialNo || ''} ${nm(r.holder?.employee)}`.toLowerCase().includes(t));
  }, [rows, q, filter]);
  const count = (s) => (rows || []).filter(r => r.status === s).length;
  const done = () => { setModal(null); load(); };

  if (!rows) return <Panel><div className="p-14 flex justify-center"><Loader2 className="animate-spin text-[#9a9aa8]" /></div></Panel>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[['Total items', rows.length, Boxes, 'bg-[#ecebf6] text-[#2a2260]'], ['In stock', count('available'), Package, 'bg-[#e8f5ec] text-[#2f8f4e]'], ['With people', count('assigned'), UserPlus, 'bg-[#e6f6fc] text-[#1b7fa6]'], ['In repair', count('repair'), Wrench, 'bg-[#fdf4e3] text-[#a06a0a]']].map(([l, v, I, tone]) => (
          <div key={l} className="bg-white rounded-2xl border border-[#ececf2] p-4 flex items-center gap-3"><span className={`w-10 h-10 rounded-xl flex items-center justify-center ${tone}`}><I size={18} /></span><div><p className="text-[22px] font-bold text-[#17113d] leading-none tabular-nums">{v}</p><p className="text-[12px] text-[#8a8a98] mt-1">{l}</p></div></div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-[360px]"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search tag, name, serial or person" aria-label="Search items" className={`${inputCls} pl-9`} /></div>
        <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]">{[['all', 'All'], ['available', 'In stock'], ['assigned', 'Assigned'], ['repair', 'Repair'], ['retired', 'Retired']].map(([k, l]) => <button key={k} className={seg(filter === k)} onClick={() => setFilter(k)}>{l}</button>)}</div>
        <button onClick={() => setModal({ type: 'add' })} className={`${btnPrimary} ml-auto`}><Plus size={15} /> Add item</button>
      </div>
      {!rows.length ? (
        <Panel><Empty icon={Boxes} title="No company items yet" text="Add laptops, phones, SIMs and ID cards here, then assign them to people so everyone knows who holds what." action={<button onClick={() => setModal({ type: 'add' })} className={btnPrimary}><Plus size={15} /> Add the first item</button>} /></Panel>
      ) : (
        <Panel bodyClass="divide-y divide-[#f0f0f5]">
          {list.map(r => (
            <div key={r._id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
              <span className="w-10 h-10 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center shrink-0"><CatIcon k={r.category} size={18} /></span>
              <div className="min-w-0 mr-auto basis-[200px]"><p className="text-[13.5px] font-semibold text-[#17113d] truncate">{r.name}</p><p className="text-[12px] text-[#8a8a98] truncate">{r.tag} · {CATS[r.category][0]}{r.serialNo ? ` · S/N ${r.serialNo}` : ''} · {COND[r.condition]}</p></div>
              {r.holder && <div className="flex items-center gap-2 min-w-[170px]"><Avatar first={r.holder.employee.firstName} last={r.holder.employee.lastName} photo={r.holder.employee.photoUrl} size={28} /><span className="text-[12.5px] text-[#4a4a5a] leading-tight">{nm(r.holder.employee)}<small className="block text-[11px] text-[#9a9aa8]">since {fmt(r.holder.assignedOn)}{r.holder.acknowledgedAt ? ' · confirmed' : ' · not confirmed yet'}</small></span></div>}
              <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-[11px] font-semibold ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>
              <div className="flex items-center gap-1.5">
                {r.status === 'available' && <button onClick={() => setModal({ type: 'assign', item: r })} className={btnGhost}><UserPlus size={14} /> Assign</button>}
                {r.status === 'assigned' && <button onClick={() => setModal({ type: 'return', item: r })} className={btnGhost}><Undo2 size={14} /> Take back</button>}
                {r.status === 'repair' && <button onClick={() => setStatus(r, 'available')} className={btnGhost}><Check size={14} /> Back in stock</button>}
                {r.status !== 'assigned' && r.status !== 'retired' && <button onClick={() => setStatus(r, 'retired')} title="Retire" aria-label="Retire item" className="w-9 h-9 rounded-xl border border-[#e2e2ea] text-[#6b6b7b] hover:bg-[#f4f4f8] flex items-center justify-center"><Archive size={14} /></button>}
                <button onClick={() => setModal({ type: 'edit', item: r })} title="Edit" aria-label="Edit item" className="w-9 h-9 rounded-xl border border-[#e2e2ea] text-[#6b6b7b] hover:bg-[#f4f4f8] flex items-center justify-center"><Pencil size={14} /></button>
              </div>
            </div>
          ))}
          {!list.length && <p className="text-center text-[13px] text-[#8a8a98] py-10">Nothing matches. Try another filter.</p>}
        </Panel>
      )}
      {modal?.type === 'add' && <ItemForm onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'edit' && <ItemForm item={modal.item} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'assign' && <AssignForm item={modal.item} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'return' && <ReturnForm item={modal.item} onClose={() => setModal(null)} onSaved={done} />}
    </div>
  );
}

export default function Assets() {
  const { user } = useAuth();
  const hr = isFullAccess(user);
  const [tab, setTab] = useState(hr ? 'inventory' : 'mine');
  return (
    <Page>
      <PageHeader eyebrow="Services" title="Company items"
        subtitle={hr ? 'Keep track of every laptop, phone and card — and who holds it.' : 'The laptops, phones and cards the company has given you.'}
        actions={hr && <div className="inline-flex p-1 rounded-xl bg-[#f1f1f6]"><button className={seg(tab === 'inventory')} onClick={() => setTab('inventory')}>Inventory</button><button className={seg(tab === 'mine')} onClick={() => setTab('mine')}>My items</button></div>} />
      {tab === 'inventory' && hr ? <Inventory /> : <MyItems />}
    </Page>
  );
}
