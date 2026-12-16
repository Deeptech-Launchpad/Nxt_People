import React, { useEffect, useRef, useState } from 'react';
import { Eye, FileSignature, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import Modal, { Field, inputCls, areaCls, errMsg } from '../../components/page/Modal';
import { askConfirm } from '../../utils/confirm';

/* HR's letter templates: text with {{placeholders}}, previewed against a
 * real employee before it is used. */

export const CATEGORY_LABELS = {
  appointment: 'Appointment', offer: 'Offer', confirmation: 'Confirmation', increment: 'Salary revision',
  relieving: 'Relieving', experience: 'Experience', employment_verification: 'Employment verification',
  warning: 'Warning', custom: 'Other',
};

const BLANK = { name: '', category: 'custom', title: '', body: '', requiresSignature: false, signatoryName: 'HR Department', signatoryDesignation: 'Human Resources', isActive: true };

function useEmployees() {
  const [list, setList] = useState([]);
  useEffect(() => { api.get('/letters/employees', { params: { scope: 'all' } }).then(r => setList(r.data.data)).catch(() => {}); }, []);
  return list;
}

function Editor({ initial, placeholders, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ ...BLANK, ...initial }));
  const [busy, setBusy] = useState(false);
  const [previewFor, setPreviewFor] = useState('');
  const [preview, setPreview] = useState(null);
  const [extra, setExtra] = useState({});
  const bodyRef = useRef(null);
  const employees = useEmployees();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const inputs = [...new Set([...`${f.title}\n${f.body}`.matchAll(/\{\{\s*input\.(\w+)\s*\}\}/g)].map(m => m[1]))];

  const insert = (key) => {
    const el = bodyRef.current;
    const token = `{{${key}}}`;
    if (!el) return setF(x => ({ ...x, body: x.body + token }));
    const start = el.selectionStart ?? f.body.length;
    const end = el.selectionEnd ?? start;
    const body = f.body.slice(0, start) + token + f.body.slice(end);
    setF({ ...f, body });
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = start + token.length; });
  };

  const save = async () => {
    setBusy(true);
    try {
      if (f.id) await api.put(`/letters/templates/${f.id}`, f);
      else await api.post('/letters/templates', f);
      toast.success('Template saved');
      onSaved();
    } catch (e) { toast.error(errMsg(e, 'Could not save')); } finally { setBusy(false); }
  };

  const runPreview = async (pdf) => {
    if (!previewFor) return toast.error('Pick an employee to preview with');
    try {
      const payload = { title: f.title, body: f.body, requiresSignature: f.requiresSignature, signatoryName: f.signatoryName, signatoryDesignation: f.signatoryDesignation, employeeId: previewFor, extra };
      if (pdf) {
        const r = await api.post('/letters/templates/preview', { ...payload, format: 'pdf' }, { responseType: 'blob' });
        window.open(URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' })), '_blank', 'noopener');
      } else {
        const r = await api.post('/letters/templates/preview', payload);
        setPreview(r.data.data);
      }
    } catch (e) {
      let msg = 'Could not preview';
      if (e.response?.data instanceof Blob) { try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* keep */ } } else msg = errMsg(e, msg);
      toast.error(msg);
    }
  };

  return (
    <Modal wide title={f.id ? 'Edit template' : 'New template'} sub="Use {{placeholders}} for details from the employee's record. A blank line starts a new paragraph, “- ” a bullet, and **text** is bold." onClose={onClose}
      footer={<><button className="pro-btn" onClick={onClose}>Cancel</button><button className="pro-btn is-primary disabled:opacity-50" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save template'}</button></>}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Template name"><input className={inputCls} value={f.name} onChange={set('name')} placeholder="e.g. Experience certificate" /></Field>
        <Field label="Kind">
          <select className={inputCls} value={f.category} onChange={set('category')}>{Object.entries(CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </Field>
      </div>
      <Field label="Letter heading"><input className={inputCls} value={f.title} onChange={set('title')} placeholder="e.g. Experience Certificate" /></Field>
      <div>
        <p className="text-[12.5px] font-semibold text-[#2d2a45] mb-1">Insert a detail</p>
        <div className="flex flex-wrap gap-1.5">
          {placeholders.map(p => (
            <button key={p.key} type="button" onClick={() => insert(p.key)} title={`{{${p.key}}}`}
              className="h-7 px-2.5 rounded-lg border border-[#e4e4ec] bg-[#fafafc] text-[11.5px] text-[#2d2a45] hover:border-[#2a2260] hover:text-[#2a2260]">{p.label}</button>
          ))}
          <button type="button" onClick={() => { const n = window.prompt('Name of the value HR types when issuing (letters and digits, e.g. effectiveDate)'); if (n && /^\w+$/.test(n)) insert(`input.${n}`); }}
            className="h-7 px-2.5 rounded-lg border border-dashed border-[#c9c6e0] text-[11.5px] text-[#5e5687] hover:border-[#2a2260]">+ Typed when issuing…</button>
        </div>
      </div>
      <Field label="Letter text"><textarea ref={bodyRef} rows={12} className={`${areaCls} font-mono !text-[12.5px] leading-relaxed`} value={f.body} onChange={set('body')} /></Field>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Signed for the company by"><input className={inputCls} value={f.signatoryName || ''} onChange={set('signatoryName')} /></Field>
        <Field label="Their designation"><input className={inputCls} value={f.signatoryDesignation || ''} onChange={set('signatoryDesignation')} /></Field>
      </div>
      <div className="flex flex-wrap gap-5 text-[13px] text-slate-700">
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.requiresSignature} onChange={set('requiresSignature')} /> Employee must sign it electronically</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.isActive} onChange={set('isActive')} /> In use</label>
      </div>

      <div className="rounded-2xl border border-[#ececf2] bg-[#fafafc] p-4 space-y-3">
        <p className="text-[13px] font-semibold text-[#17113d]">Preview</p>
        <div className="grid sm:grid-cols-[1fr_auto_auto] gap-2 items-end">
          <Field label="As if issued to">
            <select className={inputCls} value={previewFor} onChange={e => setPreviewFor(e.target.value)}>
              <option value="">Choose an employee…</option>
              {employees.map(e => <option key={e.id} value={e.id}>{e.code} - {e.name}</option>)}
            </select>
          </Field>
          <button type="button" className="pro-btn h-10" onClick={() => runPreview(false)}><Eye size={14} /> Check</button>
          <button type="button" className="pro-btn h-10" onClick={() => runPreview(true)}><FileText size={14} /> PDF</button>
        </div>
        {!!inputs.length && (
          <div className="grid sm:grid-cols-2 gap-2">
            {inputs.map(k => (
              <Field key={k} label={k}><input type={/date/i.test(k) ? 'date' : 'text'} className={inputCls} value={extra[k] || ''} onChange={e => setExtra({ ...extra, [k]: e.target.value })} /></Field>
            ))}
          </div>
        )}
        {preview && (
          <div className="bg-white rounded-xl border border-[#ececf2] p-4">
            {preview.missing.length > 0 && <p className="mb-2 text-[12.5px] text-amber-700 bg-amber-50 rounded-lg px-3 py-2">No value for: {preview.missingText}. Letters to this person would not be made until it is filled in.</p>}
            <p className="text-[14px] font-semibold text-center text-[#17113d] mb-2">{preview.title}</p>
            <div className="text-[13px] text-[#2d2a45] whitespace-pre-wrap leading-relaxed">{preview.body.replace(/\*\*/g, '')}</div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function LetterTemplates() {
  const [rows, setRows] = useState(null);
  const [placeholders, setPlaceholders] = useState([]);
  const [edit, setEdit] = useState(null);
  const load = () => api.get('/letters/templates', { params: { all: true } }).then(r => setRows(r.data.data)).catch(e => { setRows([]); toast.error(errMsg(e, 'Could not load templates')); });
  useEffect(() => {
    load();
    api.get('/letters/placeholders').then(r => setPlaceholders(r.data.data)).catch(() => {});
  }, []);
  const remove = async (t) => {
    if (!await askConfirm(`Delete the template "${t.name}"? If letters were issued from it, it is switched off instead.`)) return;
    try { const r = await api.delete(`/letters/templates/${t.id}`); toast.success(r.data.message); load(); } catch (e) { toast.error(errMsg(e, 'Could not delete')); }
  };

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Letter templates</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">The wording of every letter HR issues. Details are filled in from each employee's record.</p>
        </div>
        <button onClick={() => setEdit({})} className="pro-btn is-primary !h-10 !px-4"><Plus size={15} /> New template</button>
      </div>

      {rows === null ? (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{[0, 1, 2].map(i => <div key={i} className="h-36 rounded-2xl bg-white animate-pulse" />)}</div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {rows.map(t => (
            <article key={t.id} className={`pro-card p-5 flex flex-col ${t.isActive ? '' : 'opacity-60'}`}>
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center flex-shrink-0">{t.requiresSignature ? <FileSignature size={18} /> : <FileText size={18} />}</span>
                <div className="flex-1 min-w-0">
                  <h2 className="text-[14px] font-semibold text-[#17113d] truncate">{t.name}</h2>
                  <p className="text-[12px] text-[#8a8a98]">{CATEGORY_LABELS[t.category] || t.category}{t.requiresSignature ? ' · needs signature' : ''}{!t.isActive ? ' · switched off' : ''}</p>
                </div>
              </div>
              <p className="text-[12.5px] text-[#4a4a5a] mt-3 line-clamp-3 whitespace-pre-line flex-1">{t.body.replace(/\*\*/g, '').slice(0, 220)}</p>
              <div className="flex items-center gap-2 mt-4 text-[11.5px] text-[#8a8a98]">
                <span className="mr-auto">{t.usedCount ? `${t.usedCount} issued` : 'Not used yet'}{t.inputs.length ? ` · asks for ${t.inputs.join(', ')}` : ''}</span>
                <button onClick={() => setEdit(t)} className="pro-icon" title="Edit"><Pencil size={14} /></button>
                <button onClick={() => remove(t)} className="pro-icon hover:!text-[#b84a4a]" title="Delete"><Trash2 size={14} /></button>
              </div>
            </article>
          ))}
        </div>
      )}
      {edit && <Editor initial={edit} placeholders={placeholders} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}
