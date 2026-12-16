import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BellRing, Ban, CheckCircle2, Download, Eye, FileArchive, FileText, Loader2, Search, Send, Settings2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import Modal, { Field, inputCls, areaCls, errMsg } from '../../components/page/Modal';
import LetterViewer, { StatusPill, TrailList, downloadLetter, istTime, LETTER_STATUS } from '../../components/letters/LetterViewer';
import { CATEGORY_LABELS } from './LetterTemplates';
import { askConfirm } from '../../utils/confirm';

/* HR: issue letters to one person or many, follow their signatures, and set
 * up the relieving letter that goes out by itself at exit. */

async function saveBlob(url, name) {
  try {
    const r = await api.get(url, { responseType: 'blob' });
    const href = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = href; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
  } catch { toast.error('Download failed'); }
}

/* ── New letters ─────────────────────────────────────────────────────── */

function NewLetters({ templates, onIssued }) {
  const [templateId, setTemplateId] = useState('');
  const [scope, setScope] = useState('current');
  const [people, setPeople] = useState([]);
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [extra, setExtra] = useState({});
  const [needsSig, setNeedsSig] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const tpl = templates.find(t => t.id === templateId);
  useEffect(() => { if (tpl) setNeedsSig(tpl.requiresSignature); setExtra({}); setResult(null); }, [templateId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPicked(new Set());
    api.get('/letters/employees', { params: { scope } }).then(r => setPeople(r.data.data)).catch(() => setPeople([]));
  }, [scope]);

  const depts = useMemo(() => [...new Set(people.map(p => p.department).filter(Boolean))].sort(), [people]);
  const shown = people.filter(p => (!dept || p.department === dept)
    && (!q || `${p.code} ${p.name} ${p.designation || ''}`.toLowerCase().includes(q.toLowerCase())));
  const allShown = shown.length > 0 && shown.every(p => picked.has(p.id));
  const toggle = (id) => setPicked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setPicked(s => { const n = new Set(s); shown.forEach(p => (allShown ? n.delete(p.id) : n.add(p.id))); return n; });
  const cannotSign = needsSig ? people.filter(p => picked.has(p.id) && !p.canSignIn).length : 0;

  const previewPdf = async () => {
    const first = [...picked][0];
    if (!tpl || !first) return toast.error('Pick a template and at least one employee');
    try {
      const r = await api.post('/letters/templates/preview', { templateId, employeeId: first, extra, requiresSignature: needsSig, format: 'pdf' }, { responseType: 'blob' });
      window.open(URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' })), '_blank', 'noopener');
    } catch (e) {
      let msg = 'Could not preview';
      try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* keep */ }
      toast.error(msg);
    }
  };

  const issue = async () => {
    if (!tpl) return toast.error('Choose a template');
    if (!picked.size) return toast.error('Pick at least one employee');
    if (!await askConfirm(`Issue "${tpl.name}" to ${picked.size} employee${picked.size === 1 ? '' : 's'}? Each gets a notification and a copy in their Documents.`)) return;
    setBusy(true);
    try {
      const r = await api.post('/letters/generate', { templateId, employeeIds: [...picked], extra, requiresSignature: needsSig });
      setResult(r.data.data);
      toast.success(r.data.message);
      setPicked(new Set());
      onIssued();
    } catch (e) { toast.error(errMsg(e, 'Could not issue')); } finally { setBusy(false); }
  };

  return (
    <div className="grid xl:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
      <section className="pro-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[#efeff4] flex flex-wrap items-center gap-2">
          <h2 className="text-[14px] font-semibold text-[#17113d] mr-auto">Who gets it</h2>
          <div className="inline-flex rounded-xl bg-[#ecebf3] p-1">
            {[['current', 'Current'], ['exited', 'Former']].map(([v, l]) => (
              <button key={v} onClick={() => setScope(v)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${scope === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}>{l}</button>
            ))}
          </div>
          <select className={`${inputCls} !w-44 !h-9`} value={dept} onChange={e => setDept(e.target.value)}>
            <option value="">All departments</option>{depts.map(d => <option key={d}>{d}</option>)}
          </select>
          <div className="relative w-56">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name or ID" className={`${inputCls} !h-9 pl-8`} />
          </div>
        </div>
        <div className="px-5 py-2 border-b border-[#f3f3f7] flex items-center gap-3 text-[12.5px] text-[#6b6b7b]">
          <label className="flex items-center gap-2"><input type="checkbox" checked={allShown} onChange={toggleAll} /> Select all {shown.length}</label>
          <span className="ml-auto font-semibold text-[#17113d]">{picked.size} selected</span>
          {!!picked.size && <button className="text-[#2a2260] hover:underline" onClick={() => setPicked(new Set())}>Clear</button>}
        </div>
        <ul className="max-h-[460px] overflow-y-auto">
          {shown.map(p => (
            <li key={p.id}>
              <label className="px-5 py-2.5 flex items-center gap-3 hover:bg-[#fafafc] cursor-pointer border-b border-[#f6f6f9]">
                <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-medium text-[#17113d] truncate">{p.code} - {p.name}</span>
                  <span className="block text-[11.5px] text-[#8a8a98] truncate">{[p.designation, p.department].filter(Boolean).join(' · ')}</span>
                </span>
                {!p.canSignIn && <span className="text-[11px] text-[#8a8a98]">no login · gets it by email</span>}
              </label>
            </li>
          ))}
          {!shown.length && <li className="px-5 py-8 text-center text-[13px] text-[#8a8a98]">No one matches.</li>}
        </ul>
      </section>

      <aside className="pro-card p-5 space-y-4 xl:sticky xl:top-4">
        <Field label="Letter">
          <select className={inputCls} value={templateId} onChange={e => setTemplateId(e.target.value)}>
            <option value="">Choose a template…</option>
            {templates.filter(t => t.isActive).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        {tpl && (
          <>
            <p className="text-[12px] text-[#8a8a98]">{CATEGORY_LABELS[tpl.category] || tpl.category} · “{tpl.title}”</p>
            {tpl.inputs.map(k => (
              <Field key={k} label={k} hint="(same for everyone in this run)">
                <input type={/date/i.test(k) ? 'date' : 'text'} className={inputCls} value={extra[k] || ''} onChange={e => setExtra({ ...extra, [k]: e.target.value })} />
              </Field>
            ))}
            <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]">
              <input type="checkbox" checked={needsSig} onChange={e => setNeedsSig(e.target.checked)} /> Ask for an electronic signature
            </label>
            {cannotSign > 0 && <p className="text-[12px] text-amber-700 bg-amber-50 rounded-lg px-3 py-2">{cannotSign} selected {cannotSign === 1 ? 'person cannot' : 'people cannot'} sign in, so their letters will not be made while a signature is asked for.</p>}
          </>
        )}
        <div className="flex gap-2">
          <button onClick={previewPdf} disabled={!tpl || !picked.size} className="pro-btn flex-1 justify-center disabled:opacity-50"><Eye size={14} /> Preview</button>
          <button onClick={issue} disabled={busy || !tpl || !picked.size} className="pro-btn is-primary flex-1 justify-center disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Issue {picked.size || ''}
          </button>
        </div>
        {result && (
          <div className="rounded-xl border border-[#ececf2] p-3 space-y-2 text-[12.5px]">
            <p className="flex items-center gap-1.5 font-semibold text-[#2f8f4e]"><CheckCircle2 size={14} /> {result.issued.length} issued</p>
            {!!result.failed.length && (
              <div>
                <p className="font-semibold text-[#b84a4a]">{result.failed.length} not made</p>
                <ul className="mt-1 space-y-1 max-h-40 overflow-y-auto">{result.failed.map(f => <li key={f.employeeId} className="text-[#4a4a5a]"><b>{f.name}</b>: {f.reason}</li>)}</ul>
              </div>
            )}
            {result.issued.length > 1 && <button onClick={() => saveBlob(`/letters/batches/${result.batchId}/zip`, 'letters.zip')} className="pro-btn is-sm"><FileArchive size={13} /> Download all (ZIP)</button>}
          </div>
        )}
      </aside>
    </div>
  );
}

/* ── Issued letters ──────────────────────────────────────────────────── */

function HrSide({ letter, onChanged }) {
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [rev, setRev] = useState(0);
  const remind = async () => {
    try { const r = await api.post(`/letters/${letter.id}/remind`); toast.success(r.data.message); setRev(n => n + 1); onChanged(); } catch (e) { toast.error(errMsg(e, 'Could not send')); }
  };
  const doVoid = async () => {
    try { const r = await api.post(`/letters/${letter.id}/void`, { reason }); toast.success(r.data.message); setVoiding(false); onChanged(true); } catch (e) { toast.error(errMsg(e, 'Could not withdraw')); }
  };
  return (
    <div className="space-y-4">
      {letter.status !== 'void' && (
        <div className="flex flex-wrap gap-2">
          {letter.status === 'pending_signature' && <button onClick={remind} className="pro-btn is-sm"><BellRing size={13} /> Remind</button>}
          <button onClick={() => setVoiding(true)} className="pro-btn is-sm hover:!text-[#b84a4a]"><Ban size={13} /> Withdraw</button>
          {letter.hasSigned && <button onClick={() => downloadLetter(letter.id, `${letter.title} ${letter.refNo.replace(/\//g, '-')} original`, 'original')} className="pro-btn is-sm"><Download size={13} /> Unsigned original</button>}
        </div>
      )}
      {voiding && (
        <div className="space-y-2">
          <textarea rows={3} className={areaCls} value={reason} onChange={e => setReason(e.target.value)} placeholder="Why is this letter being withdrawn?" />
          <div className="flex gap-2"><button className="pro-btn is-sm" onClick={() => setVoiding(false)}>Cancel</button><button className="pro-btn is-sm !bg-[#b84a4a] !border-[#b84a4a] !text-white disabled:opacity-50" disabled={!reason.trim()} onClick={doVoid}>Withdraw letter</button></div>
        </div>
      )}
      {letter.declinedReason && <p className="text-[12.5px] text-[#b84a4a] bg-rose-50 rounded-lg px-3 py-2">Declined: {letter.declinedReason}</p>}
      <div><h3 className="text-[14px] font-semibold text-[#17113d] mb-3">Audit trail</h3><TrailList key={rev} letterId={letter.id} /></div>
    </div>
  );
}

function Issued({ rev }) {
  const [rows, setRows] = useState(null);
  const [counts, setCounts] = useState({});
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);
  const [batches, setBatches] = useState([]);
  const load = useCallback(() => {
    api.get('/letters/issued', { params: { status: status || undefined, q: q.trim() || undefined } })
      .then(r => { setRows(r.data.data); setCounts(r.data.counts || {}); }).catch(() => setRows([]));
    api.get('/letters/batches').then(r => setBatches(r.data.data)).catch(() => {});
  }, [status, q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load, rev]);
  const total = Object.values(counts).reduce((s, n) => s + n, 0);

  return (
    <div className="space-y-5">
      <section className="pro-card overflow-hidden">
        <div className="px-5 py-3 border-b border-[#efeff4] flex flex-wrap items-center gap-2">
          {[['', 'All', total], ...Object.keys(LETTER_STATUS).map(k => [k, LETTER_STATUS[k].label, counts[k] || 0])].map(([k, l, n]) => (
            <button key={k || 'all'} onClick={() => setStatus(k)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${status === k ? 'bg-[#2a2260] text-white' : 'bg-[#f4f4f8] text-[#4a4a5a] hover:bg-[#ecebf3]'}`}>{l} <span className="opacity-70">{n}</span></button>
          ))}
          <div className="relative w-60 ml-auto">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Name, ID or reference" className={`${inputCls} !h-9 pl-8`} />
          </div>
        </div>
        {rows === null ? <p className="p-5 text-[13px] text-[#8a8a98]">Loading…</p> : !rows.length ? (
          <p className="p-8 text-center text-[13px] text-[#8a8a98]">No letters here yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="text-left text-[12px] text-[#8a8a98] border-b border-[#f1f1f5]">
                <th className="px-5 py-2 font-semibold">Employee</th><th className="px-3 py-2 font-semibold">Letter</th>
                <th className="px-3 py-2 font-semibold">Status</th><th className="px-3 py-2 font-semibold">Issued</th><th className="px-5 py-2" />
              </tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className="border-b border-[#f6f6f9] last:border-0 hover:bg-[#fafafc]">
                    <td className="px-5 py-2.5"><span className="font-semibold text-[#17113d]">{r.employeeCode} - {r.employeeName}</span></td>
                    <td className="px-3 py-2.5"><span className="block text-[#17113d]">{r.title}</span><span className="block text-[11.5px] text-[#8a8a98]">{r.refNo}{r.auto ? ' · automatic' : ''}{r.emailedAt ? ' · emailed' : ''}</span></td>
                    <td className="px-3 py-2.5"><StatusPill status={r.status} />{r.signedAt && <span className="block text-[11px] text-[#8a8a98] mt-0.5">{istTime(r.signedAt)}</span>}</td>
                    <td className="px-3 py-2.5 text-[12px] text-[#6b6b7b]">{istTime(r.issuedAt)}<span className="block">{r.issuedBy || 'System'}</span></td>
                    <td className="px-5 py-2.5 text-right whitespace-nowrap">
                      <button onClick={() => setOpen(r)} className="pro-icon" title="Open"><Eye size={14} /></button>
                      <button onClick={() => downloadLetter(r.id, `${r.employeeCode} ${r.title} ${r.refNo.replace(/\//g, '-')}`)} className="pro-icon ml-1.5" title="Download"><Download size={14} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!!batches.length && (
        <section className="pro-card overflow-hidden">
          <div className="px-5 py-3 border-b border-[#efeff4]"><h2 className="text-[14px] font-semibold text-[#17113d]">Recent runs</h2></div>
          <ul>
            {batches.map(b => (
              <li key={b.id} className="px-5 py-2.5 flex flex-wrap items-center gap-3 border-b border-[#f6f6f9] last:border-0 text-[13px]">
                <span className="flex-1 min-w-[200px]"><b className="text-[#17113d]">{b.templateName || 'Template removed'}</b> <span className="text-[#8a8a98]">· {istTime(b.createdAt)} · {b.createdBy || ''}</span></span>
                <span className="text-[#2f8f4e]">{b.issued} issued</span>
                {!!b.failed.length && <span className="text-[#b84a4a]" title={b.failed.map(f => `${f.name}: ${f.reason}`).join('\n')}>{b.failed.length} failed</span>}
                {b.issued > 0 && <button onClick={() => saveBlob(`/letters/batches/${b.id}/zip`, `letters-${b.id.slice(0, 8)}.zip`)} className="pro-btn is-sm"><FileArchive size={13} /> ZIP</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {open && <LetterViewer letter={open} onClose={() => setOpen(null)} side={<HrSide letter={open} onChanged={(close) => { load(); if (close) setOpen(null); }} />} />}
    </div>
  );
}

/* ── Automatic relieving letter ──────────────────────────────────────── */

function AutoSettings({ templates, onClose }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/letters/settings').then(r => setS(r.data.data)).catch(() => {}); }, []);
  const save = async () => {
    setBusy(true);
    try { const r = await api.put('/letters/settings', s); toast.success(r.data.message); onClose(); } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };
  return (
    <Modal title="Letters at exit" sub="Sent by itself when an exit is completed and the last working day has arrived." onClose={onClose}
      footer={<><button className="pro-btn" onClick={onClose}>Cancel</button><button className="pro-btn is-primary disabled:opacity-50" disabled={busy || !s} onClick={save}>Save</button></>}>
      {!s ? <p className="text-[13px] text-[#8a8a98]">Loading…</p> : (
        <>
          <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={s.autoRelieving} onChange={e => setS({ ...s, autoRelieving: e.target.checked })} /> Issue the relieving letter automatically</label>
          <Field label="Template">
            <select className={inputCls} value={s.relievingTemplateId || ''} onChange={e => setS({ ...s, relievingTemplateId: e.target.value || null })}>
              <option value="">Choose…</option>
              {templates.filter(t => t.isActive).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-[13px] text-[#2d2a45]"><input type="checkbox" checked={s.emailIfNoLogin} onChange={e => setS({ ...s, emailIfNoLogin: e.target.checked })} /> Email the PDF to people who can no longer sign in</label>
          <p className="text-[12px] text-[#8a8a98]">A relieved employee's login is switched off, so the letter goes to their personal email (or work email if there is none). It is also kept in their documents.</p>
        </>
      )}
    </Modal>
  );
}

export default function IssueLetters() {
  const [tab, setTab] = useState('new');
  const [templates, setTemplates] = useState([]);
  const [rev, setRev] = useState(0);
  const [settings, setSettings] = useState(false);
  useEffect(() => { api.get('/letters/templates', { params: { all: true } }).then(r => setTemplates(r.data.data)).catch(() => {}); }, []);

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Issue letters</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">Make letters from a template for one person or many, and follow their signatures.</p>
        </div>
        <div className="inline-flex rounded-xl bg-[#ecebf3] p-1">
          {[['new', 'New letters', FileText], ['issued', 'Issued', CheckCircle2]].map(([v, l, I]) => (
            <button key={v} onClick={() => setTab(v)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1.5 ${tab === v ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}><I size={13} /> {l}</button>
          ))}
        </div>
        <button onClick={() => setSettings(true)} className="pro-btn !h-10"><Settings2 size={15} /> Letters at exit</button>
      </div>
      {tab === 'new' ? <NewLetters templates={templates} onIssued={() => setRev(n => n + 1)} /> : <Issued rev={rev} />}
      {settings && <AutoSettings templates={templates} onClose={() => setSettings(false)} />}
    </div>
  );
}
