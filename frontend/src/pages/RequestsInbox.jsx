import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  CalendarDays, Gift, Home, Clock, Briefcase, Receipt, FileCheck, Plane, KeyRound, Check, X, Hourglass,
  Search, Plus, ArrowRight, ExternalLink, Inbox, Undo2, Send, UserCheck, CircleDot,
} from 'lucide-react';
import api from '../utils/api';
import { confirmCancel } from '../utils/cancelLeave';
import { Page, PageHeader } from '../components/page/Kit';
import Drawer, { Field, SkeletonRows } from '../components/page/Drawer';
import { TYPES, norm, PILL, D, day, range, inr, ago, LETTER, toItem, stepsOf, MiniTrack } from '../components/requests/requestItems';
import { askConfirm } from '../utils/confirm';

/* ─────────────────────────────────────────────────────────────────────────
 *  My requests — every request this person has ever raised, of every kind,
 *  in one inbox: leave, permission, comp-off, WFH, regularization, on duty,
 *  claims, HR letters, travel. Same status language for all of them, a
 *  tracker that shows where each one is, and details in a side drawer.
 *  Everything comes from each module's own /my endpoint.
 * ──────────────────────────────────────────────────────────────────────── */

export default function RequestsInbox() {
  const navigate = useNavigate();
  const [items, setItems] = useState(null);
  const [kind, setKind] = useState('all');
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    const get = (url, k) => api.get(url).then(r => (r.data.data || []).map(x => toItem(k, x))).catch(() => []);
    Promise.all([
      get('/leaves/my', 'leave'), get('/comp-off/my', 'comp'), get('/wfh/my', 'wfh'), get('/regularizations/my', 'reg'),
      get('/on-duty/my', 'od'), get('/compensation/my', 'claim'), get('/hr-letters/my', 'letter'), get('/travel/my', 'travel'),
    ]).then(lists => setItems(lists.flat().sort((a, b) => new Date(b.created || 0) - new Date(a.created || 0))));
  };
  useEffect(load, []);

  const all = items || [];
  const counts = useMemo(() => Object.fromEntries(Object.keys(TYPES).map(k => [k, all.filter(i => i.kind === k).length])), [all]);
  const shown = all.filter(i => (kind === 'all' || i.kind === kind) && (status === 'all' || i.status === status)
    && `${i.title} ${i.reason} ${i.when}`.toLowerCase().includes(q.toLowerCase()));
  const groups = shown.reduce((m, i) => {
    const key = i.created ? new Date(i.created).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'Earlier';
    (m[key] = m[key] || []).push(i); return m;
  }, {});
  const waiting = all.filter(i => i.status === 'pending').length;
  const yr = new Date().getFullYear();
  const approvedYr = all.filter(i => i.status === 'approved' && new Date(i.created).getFullYear() === yr).length;
  const rejected = all.filter(i => i.status === 'rejected').length;

  const withdraw = async (it) => {
    const urls = { leave: `/leaves/${it.id}`, perm: `/leaves/${it.id}`, claim: `/compensation/${it.id}`, letter: `/hr-letters/${it.id}`, travel: `/travel/${it.id}`, od: `/on-duty/${it.id}` };
    const url = urls[it.kind];
    if (!url) return navigate(TYPES[it.kind].page);
    let data;
    if (it.kind === 'leave' || it.kind === 'perm') {
      const { ok, reason, empty } = await confirmCancel('Withdraw this request?');
      if (empty) return toast.error('A reason is required');
      if (!ok) return;
      data = { reason };
    } else if (!await askConfirm('Withdraw this request?')) return;
    setBusy(true);
    try { await api.delete(url, data ? { data } : undefined); toast.success('Request withdrawn'); setOpen(null); load(); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not withdraw'); }
    finally { setBusy(false); }
  };

  const T = open ? TYPES[open.kind] : null;
  const steps = open ? stepsOf(open) : [];

  return (
    <Page>
      <PageHeader title="My requests" subtitle="Every request you've raised — leave, attendance, claims, letters and travel — in one place."
        actions={<button onClick={() => window.dispatchEvent(new Event('nx-cmdk'))} className="h-10 px-4 rounded-xl text-[13.5px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] flex items-center gap-1.5 shadow-[0_10px_22px_-12px_rgba(42,34,96,.8)]"><Plus size={15} /> New request</button>} />

      {/* Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          ['Waiting', waiting, Hourglass, '#a06a0a', '#fdf4e3', () => { setStatus('pending'); setKind('all'); }],
          [`Approved in ${yr}`, approvedYr, Check, '#2f8f4e', '#e8f5ec', () => { setStatus('approved'); setKind('all'); }],
          ['Not approved', rejected, X, '#c43b3b', '#fdecec', () => { setStatus('rejected'); setKind('all'); }],
          ['All requests', all.length, Inbox, '#2a2260', '#ecebf6', () => { setStatus('all'); setKind('all'); }],
        ].map(([l, v, I, fg, bg, fn]) => (
          <button key={l} onClick={fn} className="att-kpi !p-4 flex items-center gap-3 text-left">
            <span className="w-11 h-11 rounded-2xl flex items-center justify-center" style={{ background: bg, color: fg }}><I size={19} /></span>
            <span><span className="block text-[22px] font-semibold text-[#17113d] leading-none tabular-nums">{items ? v : '–'}</span><span className="block text-[12px] text-[#8a8a98] mt-1">{l}</span></span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-5 items-start">
        {/* Type rail */}
        <nav className="bg-white rounded-2xl border border-[#ececf2] p-2 lg:sticky lg:top-[124px]">
          {[['all', 'Everything', Inbox, '#2a2260', '#ecebf6', all.length], ...Object.entries(TYPES).map(([k, t]) => [k, t.label, t.icon, t.fg, t.bg, counts[k]])]
            .filter(x => x[0] === 'all' || x[5] > 0)
            .map(([k, l, I, fg, bg, n]) => (
              <button key={k} onClick={() => setKind(k)}
                className={`w-full flex items-center gap-2.5 h-10 px-2.5 rounded-xl text-[13px] transition-all ${kind === k ? 'bg-[#f2f1f9] font-semibold text-[#17113d]' : 'text-[#4a4a5a] hover:bg-[#f8f8fb]'}`}>
                <span className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: bg, color: fg }}><I size={14} /></span>
                <span className="flex-1 text-left">{l}</span>
                <span className="text-[11.5px] text-[#9a9aa8] tabular-nums">{n}</span>
              </button>
            ))}
          {items && Object.values(counts).some(n => n === 0) && (
            <p className="px-2.5 pt-2 pb-1 text-[11px] text-[#b4b4c0]">Types you haven't used are hidden.</p>
          )}
        </nav>

        <section className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden min-w-0">
          <div className="flex flex-wrap items-center gap-3 px-5 py-3.5 border-b border-[#efeff4]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search your requests…" className="h-9 w-full pl-8 pr-3 rounded-xl bg-[#f6f6f9] border border-transparent focus:bg-white text-[13px] outline-none" />
            </div>
            <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1 ml-auto">
              {[['all', 'All'], ['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Not approved']].map(([k, l]) => (
                <button key={k} onClick={() => setStatus(k)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium transition-all ${status === k ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{l}</button>
              ))}
            </div>
          </div>

          {!items ? <SkeletonRows rows={6} /> : shown.length === 0 ? (
            <div className="text-center py-16 px-6">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ecebf3] flex items-center justify-center text-[#2a2260]"><Inbox size={24} /></div>
              <p className="text-[14.5px] font-semibold text-[#17113d] mt-4">{all.length ? 'Nothing matches these filters' : 'No requests yet'}</p>
              <p className="text-[12.5px] text-[#8a8a98] mt-1">{all.length ? 'Try another type or status.' : 'Press Ctrl+K to apply for leave, WFH, a claim and more.'}</p>
            </div>
          ) : Object.entries(groups).map(([g, list]) => (
            <div key={g}>
              <p className="px-5 pt-4 pb-1.5 text-[11px] font-bold uppercase tracking-[.16em] text-[#9a9aa8]">{g}</p>
              <div className="divide-y divide-[#f4f4f8]">
                {list.map(it => {
                  const t = TYPES[it.kind];
                  const [pl, pc] = PILL[it.status] || PILL.pending;
                  return (
                    <button key={`${it.kind}-${it.id}`} onClick={() => setOpen(it)} className="group w-full text-left px-5 py-3.5 flex items-center gap-4 hover:bg-[#fafafc] transition-colors">
                      <span className="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0 transition-transform group-hover:scale-105" style={{ background: t.bg, color: t.fg }}><t.icon size={19} /></span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[14px] font-semibold text-[#17113d] truncate first-letter:uppercase">{it.title}</span>
                        <span className="block text-[12.5px] text-[#8a8a98] truncate">{it.when}{it.amount ? ` · ${it.amount}` : ''}{it.reason ? ` · ${it.reason}` : ''}</span>
                      </span>
                      <span className="hidden md:flex flex-col items-end gap-1 w-[110px]"><MiniTrack it={it} /><span className="text-[10.5px] text-[#b4b4c0]">sent {ago(it.created)}</span></span>
                      <span className={`min-w-[86px] text-center text-[11.5px] px-2.5 py-1 rounded-full font-semibold ${pc}`}>{pl}</span>
                      <ArrowRight size={15} className="text-[#d2d1dd] group-hover:text-[#2a2260] transition-colors" />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      </div>

      {/* Details drawer */}
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open ? <span className="inline-block first-letter:uppercase">{open.title}</span> : ''} subtitle={open ? `${T.label} · sent ${ago(open.created)}` : ''}
        icon={T?.icon} tint={T ? [T.bg, T.fg] : undefined}
        footer={open && (
          <div className="flex items-center gap-2">
            <button onClick={() => { setOpen(null); navigate(T.page); }} className="h-10 px-4 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center gap-1.5"><ExternalLink size={14} /> Open in {T.label}</button>
            {open.status === 'pending' && open.kind !== 'comp' && !(open.kind === 'letter' && open.stage !== 'requested') && (
              <button disabled={busy} onClick={() => withdraw(open)} className="ml-auto h-10 px-4 rounded-xl text-[13px] font-semibold text-[#c43b3b] hover:bg-[#fdecec] flex items-center gap-1.5 disabled:opacity-50"><Undo2 size={14} /> Withdraw</button>
            )}
          </div>
        )}>
        {open && (
          <>
            {/* status hero */}
            <div className={`rounded-2xl p-4 flex items-center gap-3 ${open.status === 'approved' ? 'bg-[#e8f5ec]' : open.status === 'rejected' ? 'bg-[#fdecec]' : open.status === 'cancelled' ? 'bg-[#f1f1f5]' : 'bg-[#fdf4e3]'}`}>
              <span className="w-10 h-10 rounded-xl bg-white flex items-center justify-center" style={{ color: open.status === 'approved' ? '#2f8f4e' : open.status === 'rejected' ? '#c43b3b' : '#a06a0a' }}>
                {open.status === 'approved' ? <Check size={18} /> : open.status === 'rejected' ? <X size={18} /> : <Hourglass size={18} />}
              </span>
              <div>
                <p className="text-[14px] font-semibold text-[#17113d]">{(PILL[open.status] || PILL.pending)[0]}</p>
                <p className="text-[12px] text-[#6e6d80]">{open.status === 'pending' ? (open.kind === 'letter' && open.stage === 'in_progress' ? 'HR is preparing your letter.' : `Waiting on ${(steps.find(s => s.state === 'wait') || {}).who || 'approval'}`) : open.status === 'rejected' ? (open.rejection || 'No reason given') : open.status === 'approved' ? 'All done — nothing more to do.' : 'You withdrew this request.'}</p>
              </div>
            </div>

            {/* journey */}
            <p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#9a9aa8] mt-6 mb-3">Journey</p>
            <ol className="relative">
              {steps.map((s, i) => {
                const last = i === steps.length - 1;
                const c = s.state === 'done' ? '#2f8f4e' : s.state === 'bad' ? '#d64545' : s.state === 'wait' ? '#e3a21a' : '#d2d1dd';
                return (
                  <li key={i} className="relative flex gap-3 pb-5 last:pb-0 nx-node" style={{ animationDelay: `${i * 90}ms` }}>
                    {!last && <span className="absolute left-[13px] top-7 bottom-0 w-[2px] rounded-full" style={{ background: s.state === 'done' ? '#2f8f4e' : '#ececf2' }} />}
                    <span className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${s.state === 'wait' ? 'nx-wait' : ''}`} style={{ background: s.state === 'todo' || s.state === 'off' ? '#f1f1f5' : c, color: s.state === 'todo' || s.state === 'off' ? '#9a9aa8' : '#fff' }}>
                      {s.state === 'done' ? <Check size={13} strokeWidth={3} /> : s.state === 'bad' ? <X size={13} strokeWidth={3} /> : s.state === 'wait' ? <CircleDot size={13} /> : i === 0 ? <Send size={12} /> : <UserCheck size={12} />}
                    </span>
                    <div className="min-w-0 pt-0.5">
                      <p className="text-[13px] font-semibold text-[#17113d]">{s.label}</p>
                      <p className="text-[12px] text-[#8a8a98]">{s.who ? `${s.who}` : ''}{s.at ? ` · ${new Date(s.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : s.state === 'wait' ? ' · in progress' : ''}</p>
                    </div>
                  </li>
                );
              })}
            </ol>

            {/* details */}
            <p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#9a9aa8] mt-6 mb-1">Details</p>
            <div>
              <Field label="Type">{T.label}</Field>
              <Field label={open.kind === 'claim' ? 'Date' : open.kind === 'letter' ? 'Requested' : 'When'}>{open.when}</Field>
              {open.amount && <Field label={open.kind === 'claim' ? 'Amount' : open.kind === 'travel' ? 'Transport' : 'Duration'}>{open.amount}</Field>}
              {open.kind === 'comp' && open.raw.expiresAt && <Field label="Valid till">{day(open.raw.expiresAt, { day: 'numeric', month: 'short', year: 'numeric' })}</Field>}
              {open.kind === 'travel' && <Field label="Destination">{open.raw.destination}</Field>}
              {open.kind === 'letter' && open.raw.letterUrl && <Field label="Letter"><a href={open.raw.letterUrl} target="_blank" rel="noreferrer" className="text-[#2a2260] underline">Download</a></Field>}
              {open.kind === 'claim' && <Field label="Receipt">{open.raw.receiptUrl ? <a href={open.raw.receiptUrl} target="_blank" rel="noreferrer" className="text-[#2a2260] underline">View</a> : 'Not attached'}</Field>}
              <Field label="Reason">{open.reason || '—'}</Field>
              <Field label="Sent">{open.created ? new Date(open.created).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}</Field>
            </div>
          </>
        )}
      </Drawer>
    </Page>
  );
}
