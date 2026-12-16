/**
 * Documents — your important papers, stored safely and encrypted.
 *
 * Clean, professional layout in the app's palette: a library with category
 * filters, search and drag-and-drop upload on the left; the essentials
 * checklist and storage facts on the right. Preview/download always go
 * through the entitlement-checking endpoint (never a raw file URL).
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  FileText, Upload, Trash2, Download, Eye, X, Check, Plus, Search, ShieldCheck, UploadCloud,
  Contact, Briefcase, GraduationCap, Wallet, FolderOpen, Loader2, Lock, HardDrive, AlertTriangle, CalendarClock,
} from 'lucide-react';
import api from '../utils/api';
import { downloadEmployeeDocument } from '../utils/employeeDocument';
import DocumentPreview from '../components/DocumentPreview';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { isApprover } from '../utils/roles';
import { Portal } from '../components/celebrate/Celebrate';

const DOC_TYPES = ['resume', 'photo', 'offer_letter', 'id_proof', 'address_proof', 'educational', 'experience', 'payslip', 'contract', 'nda', 'other'];
const DOC_TYPE_LABELS = {
  resume: 'Resume / CV', photo: 'Photo', offer_letter: 'Offer letter', id_proof: 'ID proof (Aadhaar / PAN)',
  address_proof: 'Address proof', educational: 'Educational certificate', experience: 'Experience certificate',
  payslip: 'Pay slip', contract: 'Contract', nda: 'NDA', other: 'Other',
};
const CATEGORIES = [
  { key: 'all', label: 'All', icon: FolderOpen, types: null },
  { key: 'identity', label: 'Identity', icon: Contact, types: ['id_proof', 'address_proof', 'photo'] },
  { key: 'employment', label: 'Employment', icon: Briefcase, types: ['offer_letter', 'contract', 'nda', 'experience', 'resume'] },
  { key: 'education', label: 'Education', icon: GraduationCap, types: ['educational'] },
  { key: 'pay', label: 'Pay', icon: Wallet, types: ['payslip'] },
  { key: 'other', label: 'Other', icon: FileText, types: ['other'] },
];
const ESSENTIAL = [
  ['id_proof', 'ID proof', 'Aadhaar, PAN or passport'],
  ['address_proof', 'Address proof', 'A recent utility bill or lease'],
  ['educational', 'Education', 'Your highest degree certificate'],
  ['offer_letter', 'Offer letter', 'Signed copy of your offer'],
  ['resume', 'Resume', 'Your latest CV'],
];
const ACCEPT = '.pdf,.doc,.docx,.jpg,.jpeg,.png,.xlsx,.xls';
const MAX_BYTES = 10 * 1024 * 1024;

const extOf = (doc) => String(doc?.fileUrl || doc?.name || '').split('?')[0].split('.').pop().toLowerCase();
const KIND = {
  pdf: { label: 'PDF', fg: '#b84a4a', bg: '#fdeeee' },
  doc: { label: 'DOC', fg: '#2f6fc0', bg: '#e6f0fc' }, docx: { label: 'DOC', fg: '#2f6fc0', bg: '#e6f0fc' },
  xls: { label: 'XLS', fg: '#2f8f4e', bg: '#e8f5ec' }, xlsx: { label: 'XLS', fg: '#2f8f4e', bg: '#e8f5ec' },
  jpg: { label: 'IMG', fg: '#6b4ba8', bg: '#f4eefb' }, jpeg: { label: 'IMG', fg: '#6b4ba8', bg: '#f4eefb' }, png: { label: 'IMG', fg: '#6b4ba8', bg: '#f4eefb' },
};
const kindOf = (doc) => KIND[extOf(doc)] || { label: 'FILE', fg: '#6b6b7b', bg: '#f1f1f6' };
const formatSize = (b) => (!b ? '—' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

// Passports, visas, permits and licences lapse: a dated badge, red once past.
function expiryBadge(on) {
  if (!on) return null;
  const days = Math.round((new Date(`${on}T00:00:00`) - new Date(new Date().toDateString())) / 86400000);
  const tone = days < 0 ? 'text-[#b84a4a] bg-[#fdeeee]' : days <= 30 ? 'text-[#a06a0a] bg-[#fdf1d8]' : 'text-[#5e5687] bg-[#f1f0f7]';
  const text = days < 0 ? `Expired ${fmtDate(on)}` : days === 0 ? 'Expires today' : days <= 60 ? `Expires in ${days} day${days === 1 ? '' : 's'}` : `Valid till ${fmtDate(on)}`;
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 h-5 text-[11px] font-semibold ${tone}`}><CalendarClock size={11} /> {text}</span>;
}

export default function Documents({ employeeId: propEmpId }) {
  const { user } = useAuth();
  const empId = propEmpId || user?._id;
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [previewing, setPreviewing] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [form, setForm] = useState({ name: '', type: 'other', file: null });
  const [modal, setModal] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [expEdit, setExpEdit] = useState(null);
  const [cat, setCat] = useState('all');
  const [search, setSearch] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef();

  const load = useCallback(() => {
    if (!empId) return;
    setLoading(true);
    api.get(`/documents/${empId}`).then(r => setDocs(r.data.data || [])).catch(err => toast.error(err.response?.data?.message || 'Failed to load documents')).finally(() => setLoading(false));
  }, [empId]);
  useEffect(load, [load]);

  const canUpload = isApprover(user) || user?._id === empId;

  const pickFile = (file, preset = {}) => {
    if (!file) return;
    if (file.size > MAX_BYTES) { toast.error('That file is over 10 MB'); return; }
    const base = file.name.replace(/\.[^.]+$/, '');
    // Inside the open dialog: keep what was typed. From the library: start fresh.
    setForm(f => (modal ? { ...f, file, name: f.name || base } : { name: base, type: 'other', ...preset, file }));
    setModal(true);
  };
  const openUpload = (preset = {}) => { setForm({ name: '', type: 'other', file: null, ...preset }); setModal(true); };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!form.file) return toast.error('Please choose a file');
    setUploading(true); setProgress(0);
    const fd = new FormData();
    fd.append('file', form.file);
    fd.append('name', form.name || form.file.name);
    fd.append('type', form.type);
    if (form.expiresOn) fd.append('expiresOn', form.expiresOn);
    try {
      await api.post(`/documents/${empId}`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => setProgress(Math.round((evt.loaded * 100) / evt.total)),
      });
      toast.success('Document uploaded');
      setModal(false); setForm({ name: '', type: 'other', file: null });
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Upload failed'); }
    finally { setUploading(false); setProgress(0); }
  };

  const saveExpiry = async () => {
    try {
      const r = await api.patch(`/documents/${empId}/${expEdit.doc._id}/expiry`, { expiresOn: expEdit.value || null });
      toast.success(r.data.message); setExpEdit(null); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not save the date'); }
  };

  const handleDelete = async (doc) => {
    try { await api.delete(`/documents/${empId}/${doc._id}`); toast.success('Deleted'); setConfirmDel(null); load(); }
    catch { toast.error('Failed to delete'); }
  };

  // Drag & drop anywhere on the library.
  const onDrop = (e) => { e.preventDefault(); setDragging(false); if (canUpload) pickFile(e.dataTransfer.files?.[0]); };
  const dragProps = canUpload ? {
    onDragOver: (e) => { e.preventDefault(); setDragging(true); },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
    onDrop,
  } : {};

  const bucket = (d) => (DOC_TYPES.includes(d.type) ? d.type : 'other');
  const have = new Set(docs.map(d => d.type));
  const done = ESSENTIAL.filter(([k]) => have.has(k)).length;
  const pct = Math.round((done / ESSENTIAL.length) * 100);
  const totalSize = docs.reduce((s, d) => s + (+d.fileSize || 0), 0);
  const catCount = (c) => (c.types ? docs.filter(d => c.types.includes(bucket(d))).length : docs.length);
  const active = CATEGORIES.find(c => c.key === cat);
  const q = search.trim().toLowerCase();
  const shown = docs
    .filter(d => !active.types || active.types.includes(bucket(d)))
    .filter(d => !q || `${d.name} ${DOC_TYPE_LABELS[bucket(d)]}`.toLowerCase().includes(q))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const R = 30, C = 2 * Math.PI * R;
  const field = 'w-full h-10 px-3 rounded-xl border border-[#e4e4ec] text-[13.5px] text-[#17113d] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 bg-white';

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">Documents</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5 inline-flex items-center gap-1.5"><ShieldCheck size={14} className="text-[#2f8f4e]" /> Your important papers, stored safely and encrypted.</p>
        </div>
        <div className="relative w-64 max-w-full">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search documents…"
            className="h-10 w-full pl-8 pr-8 rounded-xl bg-white border border-[#e6e6ee] text-[13px] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 transition" />
          {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-[#f4f4f8] flex items-center justify-center text-[#9a9aa8]"><X size={13} /></button>}
        </div>
        {canUpload && <button onClick={() => openUpload()} className="pro-btn is-primary !h-10 !px-4"><Upload size={15} /> Upload</button>}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_330px] gap-5 items-start">
        {/* ── Library ─────────────────────────────────────────────────────── */}
        <section className={`pro-card overflow-hidden relative ${dragging ? 'dc-dragging' : ''}`} {...dragProps}>
          <div className="px-4 pt-3 border-b border-[#efeff4] flex items-center gap-1 overflow-x-auto">
            {CATEGORIES.map(c => {
              const n = catCount(c);
              const on = cat === c.key;
              return (
                <button key={c.key} onClick={() => setCat(c.key)} className={`dc-tab ${on ? 'is-on' : ''}`}>
                  <c.icon size={14} /> {c.label}
                  <span className="dc-tab-n">{loading ? '–' : n}</span>
                </button>
              );
            })}
          </div>

          {loading ? (
            <div className="p-5 space-y-2">{[0, 1, 2, 3].map(i => <div key={i} className="h-14 rounded-xl bg-[#f4f4f8] animate-pulse" />)}</div>
          ) : docs.length === 0 ? (
            <div className="p-6">
              <button disabled={!canUpload} onClick={() => fileRef.current?.click()} className="dc-drop w-full">
                <span className="w-14 h-14 rounded-2xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center mx-auto"><UploadCloud size={26} /></span>
                <span className="block text-[15px] font-semibold text-[#17113d] mt-4">{canUpload ? 'Drop your first document here' : 'Nothing shared yet'}</span>
                <span className="block text-[12.5px] text-[#8a8a98] mt-1">{canUpload ? <>or <span className="text-[#2a2260] font-semibold underline underline-offset-2">browse your files</span> · PDF, Word, images, Excel · up to 10 MB</> : 'Documents HR shares with you will appear here.'}</span>
              </button>
            </div>
          ) : shown.length === 0 ? (
            <div className="text-center py-14 px-6">
              <p className="text-[14px] font-semibold text-[#17113d]">{q ? 'No documents match' : `No ${active.label.toLowerCase()} documents yet`}</p>
              <p className="text-[12.5px] text-[#8a8a98] mt-1">{q ? 'Try another name.' : 'Upload one, or pick another category.'}</p>
              {canUpload && !q && active.types && <button onClick={() => openUpload({ type: active.types[0] })} className="pro-btn mt-4"><Plus size={14} /> Upload {active.label.toLowerCase()} document</button>}
            </div>
          ) : (
            <>
              <div className="dc-row pro-head hidden md:grid !border-t-0"><span>Name</span><span>Type</span><span>Size</span><span>Added</span><span className="text-right">Actions</span></div>
              <ul>
                {shown.map(doc => {
                  const k = kindOf(doc);
                  return (
                    <li key={doc._id} className="dc-row pro-item group">
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="dc-kind" style={{ color: k.fg, background: k.bg }}>{k.label}</span>
                        <span className="min-w-0">
                          <button onClick={() => !doc.fileMissing && setPreviewing(doc)} className="block text-[13.5px] font-medium text-[#17113d] truncate hover:text-[#2a2260] hover:underline text-left max-w-full" title={doc.name}>{doc.name}</button>
                          <span className="flex items-center gap-2 text-[11.5px] text-[#9a9aa8] min-w-0">
                            {doc.expiresOn && expiryBadge(doc.expiresOn)}
                            <span className="truncate">{doc.uploadedBy?.firstName ? `by ${doc.uploadedBy.firstName} ${doc.uploadedBy.lastName || ''}` : ''}</span>
                          </span>
                        </span>
                      </span>
                      <span className="text-[12.5px] text-[#4a4a5a] truncate">{DOC_TYPE_LABELS[bucket(doc)]}</span>
                      <span className="text-[12.5px] text-[#6b6b7b] tabular-nums">{formatSize(doc.fileSize)}</span>
                      <span className="text-[12.5px] text-[#6b6b7b]">{fmtDate(doc.createdAt)}</span>
                      <span className="flex items-center gap-1.5 md:justify-end">
                        {/* A row whose bytes are gone offers nothing to press. */}
                        {doc.fileMissing ? (
                          <span title="The record is here but the file is no longer on the server." className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#a06a0a] bg-[#fdf1d8] rounded-md px-2 h-6"><AlertTriangle size={12} /> File missing</span>
                        ) : (
                          <>
                            <button onClick={() => setPreviewing(doc)} title="Preview" className="pro-icon"><Eye size={14} /></button>
                            <button onClick={() => downloadEmployeeDocument(empId, doc._id, doc.name)} title="Download" className="pro-icon"><Download size={14} /></button>
                          </>
                        )}
                        {canUpload && <button onClick={() => setExpEdit({ doc, value: doc.expiresOn || '' })} title={doc.expiresOn ? 'Change expiry date' : 'Set expiry date'} className="pro-icon"><CalendarClock size={14} /></button>}
                        {canUpload && <button onClick={() => setConfirmDel(doc)} title="Delete" className="pro-icon hover:!text-[#b84a4a] hover:!border-[#f1c9c9]"><Trash2 size={14} /></button>}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {canUpload && (
                <button onClick={() => fileRef.current?.click()} className="dc-drop-slim">
                  <UploadCloud size={16} /> Drag a file here or <span className="font-semibold text-[#2a2260]">browse</span>
                </button>
              )}
            </>
          )}

          {dragging && (
            <div className="dc-drop-overlay">
              <UploadCloud size={30} />
              <p className="text-[15px] font-semibold mt-2">Drop to upload</p>
            </div>
          )}
          <input ref={fileRef} type="file" className="hidden" accept={ACCEPT} onChange={e => { pickFile(e.target.files[0]); e.target.value = ''; }} />
        </section>

        {/* ── Side rail ───────────────────────────────────────────────────── */}
        <aside className="space-y-5">
          <section className="pro-card overflow-hidden">
            <div className="p-5 flex items-center gap-4 border-b border-[#efeff4]">
              <div className="relative w-[72px] h-[72px] flex-shrink-0">
                <svg viewBox="0 0 72 72" className="w-full h-full -rotate-90">
                  <circle cx="36" cy="36" r={R} fill="none" stroke="#eeeef3" strokeWidth="7" />
                  <circle cx="36" cy="36" r={R} fill="none" stroke={pct === 100 ? '#2f8f4e' : '#2a2260'} strokeWidth="7" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} style={{ transition: 'stroke-dashoffset 1s ease' }} />
                </svg>
                <span className="absolute inset-0 flex items-center justify-center text-[15px] font-semibold text-[#17113d] tabular-nums">{done}/{ESSENTIAL.length}</span>
              </div>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-[#17113d]">{pct === 100 ? 'All set!' : 'Essentials checklist'}</p>
                <p className="text-[12.5px] text-[#8a8a98] mt-0.5">{pct === 100 ? 'Every essential document is on file.' : `${ESSENTIAL.length - done} of ${ESSENTIAL.length} still missing`}</p>
              </div>
            </div>
            <ul className="p-2">
              {ESSENTIAL.map(([k, label, hint]) => {
                const ok = have.has(k);
                const doc = ok ? docs.find(d => d.type === k) : null;
                return (
                  <li key={k} className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-[#f7f7fa]">
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 ${ok ? 'bg-[#2f8f4e] text-white' : 'border-[1.5px] border-dashed border-[#c9c6dc] text-transparent'}`}>{ok && <Check size={13} strokeWidth={3} />}</span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[13px] font-medium ${ok ? 'text-[#17113d]' : 'text-[#17113d]'}`}>{label}</span>
                      <span className="block text-[11.5px] text-[#9a9aa8] truncate">{ok ? `Added ${fmtDate(doc.createdAt)}` : hint}</span>
                    </span>
                    {!ok && canUpload && <button onClick={() => openUpload({ type: k, name: label })} className="pro-btn is-sm !h-7 !px-2.5"><Plus size={12} /> Add</button>}
                    {ok && !doc.fileMissing && <button onClick={() => setPreviewing(doc)} className="text-[12px] font-semibold text-[#2a2260] hover:underline">View</button>}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="pro-card p-5">
            <p className="pro-label">Storage</p>
            <div className="grid grid-cols-2 gap-3 mt-3">
              <div><p className="text-[22px] font-semibold text-[#17113d] leading-none tabular-nums">{docs.length}</p><p className="text-[11.5px] text-[#8a8a98] mt-1">{docs.length === 1 ? 'document' : 'documents'}</p></div>
              <div><p className="text-[22px] font-semibold text-[#17113d] leading-none tabular-nums">{formatSize(totalSize)}</p><p className="text-[11.5px] text-[#8a8a98] mt-1">total size</p></div>
            </div>
            <ul className="mt-4 pt-4 border-t border-[#efeff4] space-y-2.5 text-[12.5px] text-[#4a4a5a]">
              <li className="flex items-start gap-2"><Lock size={14} className="text-[#2f8f4e] mt-0.5 flex-shrink-0" /> Encrypted at rest; only you and HR can open them.</li>
              <li className="flex items-start gap-2"><HardDrive size={14} className="text-[#8a8a98] mt-0.5 flex-shrink-0" /> Up to 10 MB per file.</li>
            </ul>
            <div className="flex flex-wrap gap-1.5 mt-3">
              {['PDF', 'DOC', 'IMG', 'XLS'].map(l => { const k = Object.values(KIND).find(x => x.label === l); return <span key={l} className="dc-kind !w-auto !px-2 !h-6" style={{ color: k.fg, background: k.bg }}>{l}</span>; })}
            </div>
          </section>
        </aside>
      </div>

      {previewing && <DocumentPreview employeeId={empId} doc={previewing} onClose={() => setPreviewing(null)} />}

      {/* Delete confirmation */}
      {confirmDel && (
        <Portal><div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setConfirmDel(null)}>
          <div className="bd-modal w-full max-w-[400px] p-6">
            <span className="w-11 h-11 rounded-xl bg-[#fdeeee] text-[#b84a4a] flex items-center justify-center"><Trash2 size={20} /></span>
            <h3 className="text-[16px] font-semibold text-[#17113d] mt-4">Delete this document?</h3>
            <p className="text-[13px] text-[#6b6b7b] mt-1"><b className="text-[#17113d] font-medium">{confirmDel.name}</b> will be removed permanently.</p>
            <div className="flex justify-end gap-2 mt-6">
              <button onClick={() => setConfirmDel(null)} className="pro-btn">Cancel</button>
              <button onClick={() => handleDelete(confirmDel)} className="pro-btn !bg-[#b84a4a] !border-[#b84a4a] !text-white hover:!bg-[#9e3d3d]"><Trash2 size={14} /> Delete</button>
            </div>
          </div>
        </div></Portal>
      )}

      {expEdit && (
        <Portal><div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && setExpEdit(null)}>
          <div className="bd-modal w-full max-w-[400px] p-6">
            <span className="w-11 h-11 rounded-xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><CalendarClock size={20} /></span>
            <h3 className="text-[16px] font-semibold text-[#17113d] mt-4">Expiry date</h3>
            <p className="text-[13px] text-[#6b6b7b] mt-1">For <b className="text-[#17113d] font-medium">{expEdit.doc.name}</b>. You and HR get reminders before it lapses.</p>
            <input type="date" value={expEdit.value} onChange={e => setExpEdit({ ...expEdit, value: e.target.value })} className={`${field} mt-4`} />
            <div className="flex justify-end gap-2 mt-6">
              {expEdit.doc.expiresOn && <button onClick={() => setExpEdit({ ...expEdit, value: '' })} className="pro-btn mr-auto">Clear</button>}
              <button onClick={() => setExpEdit(null)} className="pro-btn">Cancel</button>
              <button onClick={saveExpiry} className="pro-btn is-primary">Save</button>
            </div>
          </div>
        </div></Portal>
      )}

      {/* Upload */}
      {modal && (
        <Portal><div className="bd-overlay fixed inset-0 z-[1000] flex items-center justify-center p-4" onMouseDown={(e) => e.target === e.currentTarget && !uploading && setModal(false)}>
          <form onSubmit={handleUpload} className="bd-modal w-full max-w-[480px] overflow-hidden">
            <div className="px-6 py-4 border-b border-[#efeff4] flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#17113d]">Upload document</h3>
              <button type="button" disabled={uploading} onClick={() => setModal(false)} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-[#f4f4f8] flex items-center justify-center text-[#6b6b7b]"><X size={16} /></button>
            </div>
            <div className="p-6 space-y-4">
              <div
                onClick={() => !uploading && fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); pickFile(e.dataTransfer.files?.[0]); }}
                className={`dc-drop !py-6 cursor-pointer ${form.file ? '!border-solid !border-[#cfe9d7] !bg-[#f6fbf8]' : ''}`}>
                {form.file ? (
                  <span className="flex items-center gap-3 text-left">
                    <span className="dc-kind" style={{ color: kindOf({ name: form.file.name }).fg, background: kindOf({ name: form.file.name }).bg }}>{kindOf({ name: form.file.name }).label}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-medium text-[#17113d] truncate">{form.file.name}</span>
                      <span className="block text-[12px] text-[#8a8a98]">{formatSize(form.file.size)} · click to change</span>
                    </span>
                    <Check size={18} className="text-[#2f8f4e]" />
                  </span>
                ) : (
                  <>
                    <UploadCloud size={26} className="mx-auto text-[#2a2260]" />
                    <span className="block text-[13.5px] font-semibold text-[#17113d] mt-2">Drop a file or click to browse</span>
                    <span className="block text-[12px] text-[#8a8a98] mt-0.5">PDF, Word, images, Excel · up to 10 MB</span>
                  </>
                )}
              </div>
              <label className="block">
                <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Document name</span>
                <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. Offer letter 2026" className={field} />
              </label>
              <label className="block">
                <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Type</span>
                <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} className={field}>
                  {DOC_TYPES.map(t => <option key={t} value={t}>{DOC_TYPE_LABELS[t]}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="block text-[12.5px] font-medium text-[#4a4a5a] mb-1.5">Expires on <span className="font-normal text-[#9a9aa8]">(passport, visa, permit, licence — optional)</span></span>
                <input type="date" value={form.expiresOn || ''} onChange={e => setForm({ ...form, expiresOn: e.target.value })} className={field} />
              </label>
              {uploading && (
                <div>
                  <div className="flex justify-between text-[12px] mb-1"><span className="text-[#6b6b7b]">Uploading…</span><span className="font-semibold text-[#17113d] tabular-nums">{progress}%</span></div>
                  <div className="pro-bar !h-1.5"><span style={{ width: `${progress}%` }} /></div>
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-[#efeff4] flex justify-end gap-2 bg-[#fafafc]">
              <button type="button" disabled={uploading} onClick={() => setModal(false)} className="pro-btn">Cancel</button>
              <button type="submit" disabled={uploading || !form.file} className="pro-btn is-primary disabled:opacity-50">{uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Upload</button>
            </div>
          </form>
        </div></Portal>
      )}
    </div>
  );
}
