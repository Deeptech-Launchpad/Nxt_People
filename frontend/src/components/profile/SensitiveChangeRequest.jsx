import React, { useEffect, useState } from 'react';
import { Clock3, FileEdit, ShieldCheck, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { askConfirm } from '../../utils/confirm';

const empty = { firstName: '', lastName: '', panNumber: '', bankName: '', bankAccount: '', bankIfsc: '' };

export default function SensitiveChangeRequest({ profile, onSubmitted }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(null);
  const [form, setForm] = useState(empty);

  const loadPending = () => api.get('/record-approvals/queue?form=employee&status=pending')
    .then(r => setPending((r.data.data || []).find(x => String(x.recordId) === String(profile?._id)) || null))
    .catch(() => setPending(null));
  useEffect(() => { if (profile?._id) loadPending(); }, [profile?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    setForm({
      firstName: profile?.firstName || '', lastName: profile?.lastName || '',
      panNumber: profile?.panNumber || '', bankName: profile?.bankName || '',
      bankAccount: profile?.bankAccount || '', bankIfsc: profile?.bankIfsc || '',
    });
    setOpen(true);
  };

  const submit = async e => {
    e.preventDefault(); setSaving(true);
    try {
      const changed = Object.fromEntries(Object.entries(form).filter(([key, value]) => String(value || '').trim() !== String(profile?.[key] || '').trim()));
      await api.post('/profile/change-request', changed);
      toast.success('Profile change sent to HR'); setOpen(false); loadPending(); onSubmitted?.();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not submit change'); }
    finally { setSaving(false); }
  };

  const withdraw = async () => {
    if (!pending || !await askConfirm('Withdraw this profile change request?')) return;
    try { await api.delete(`/record-approvals/queue/${pending._id}`); toast.success('Request withdrawn'); setPending(null); }
    catch (err) { toast.error(err.response?.data?.message || 'Could not withdraw request'); }
  };

  return (
    <>
      <div className="mt-4 rounded-xl border border-[#e7e5f0] bg-[#faf9fd] p-4 flex flex-wrap items-center gap-3">
        <span className="w-9 h-9 rounded-xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center"><ShieldCheck size={17} /></span>
        <div className="min-w-0 mr-auto"><p className="text-[13px] font-semibold text-[#17113d]">Need to change a legal or bank detail?</p><p className="text-[11.5px] text-[#8a8a98] mt-0.5">Name, PAN and bank changes are applied only after HR reviews them.</p></div>
        {pending ? <><span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#a06a0a] bg-[#fdf4e3] px-2.5 py-1 rounded-full"><Clock3 size={12} /> Waiting for HR</span><button onClick={withdraw} className="pro-btn is-sm">Withdraw</button></> : <button onClick={start} className="pro-btn is-primary is-sm"><FileEdit size={13} /> Request a change</button>}
      </div>

      {open && <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4"><form onSubmit={submit} className="bg-white rounded-2xl w-full max-w-xl shadow-2xl p-6 space-y-4"><div className="flex items-start"><div className="mr-auto"><h3 className="text-[18px] font-semibold text-[#17113d]">Request profile change</h3><p className="text-[12.5px] text-[#8a8a98] mt-0.5">Only changed fields will be sent to HR.</p></div><button type="button" onClick={() => setOpen(false)} className="att-icon-btn"><X size={16} /></button></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><label className="pro-field"><span>First name</span><input required value={form.firstName} onChange={e => setForm(f => ({ ...f, firstName: e.target.value }))} /></label><label className="pro-field"><span>Last name</span><input required value={form.lastName} onChange={e => setForm(f => ({ ...f, lastName: e.target.value }))} /></label><label className="pro-field"><span>PAN</span><input value={form.panNumber} maxLength={10} onChange={e => setForm(f => ({ ...f, panNumber: e.target.value.toUpperCase() }))} placeholder="ABCDE1234F" /></label><label className="pro-field"><span>Bank name</span><input value={form.bankName} onChange={e => setForm(f => ({ ...f, bankName: e.target.value }))} /></label><label className="pro-field"><span>Bank account</span><input value={form.bankAccount} onChange={e => setForm(f => ({ ...f, bankAccount: e.target.value }))} /></label><label className="pro-field"><span>Bank IFSC</span><input value={form.bankIfsc} maxLength={11} onChange={e => setForm(f => ({ ...f, bankIfsc: e.target.value.toUpperCase() }))} placeholder="ABCD0123456" /></label></div><div className="flex justify-end gap-2 pt-1"><button type="button" onClick={() => setOpen(false)} className="pro-btn">Cancel</button><button disabled={saving} className="pro-btn is-primary disabled:opacity-50">{saving ? 'Sending…' : 'Send for review'}</button></div></form></div>}
    </>
  );
}
