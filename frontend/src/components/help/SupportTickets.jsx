import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, LifeBuoy, Plus, ShieldCheck, UserRound, X } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';

const ADMIN_ROLES = ['admin', 'director', 'hr_admin'];
const CATEGORIES = [['it', 'IT & devices'], ['hr', 'HR support'], ['payroll', 'Pay & tax'], ['facilities', 'Facilities'], ['other', 'Other']];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const STATUS_LOOK = {
  open: 'bg-[#fdf4e3] text-[#a06a0a]', in_progress: 'bg-[#e6f6fc] text-[#117c99]',
  resolved: 'bg-[#e8f5ec] text-[#2f8f4e]', closed: 'bg-[#f1f1f5] text-[#5f5f70]',
};
const pretty = value => String(value || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const dateTime = value => value ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Not set';

export default function SupportTickets({ onBack }) {
  const { user } = useAuth();
  const isAdmin = ADMIN_ROLES.includes(user?.role);
  const [view, setView] = useState('mine');
  const [tickets, setTickets] = useState([]);
  const [owners, setOwners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ category: 'it', subject: '', description: '', priority: 'normal' });
  const [editing, setEditing] = useState(null);
  const [decision, setDecision] = useState({ status: 'in_progress', ownerId: '', dueAt: '', resolution: '' });

  const load = useCallback(() => {
    setLoading(true);
    api.get(isAdmin && view === 'queue' ? '/support-tickets' : '/support-tickets/my')
      .then(r => setTickets(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Could not load support tickets'))
      .finally(() => setLoading(false));
  }, [isAdmin, view]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!isAdmin) return;
    api.get('/employees?status=active&limit=500').then(r => setOwners((r.data.data || []).filter(e => ADMIN_ROLES.includes(e.role)))).catch(() => {});
  }, [isAdmin]);

  const stats = useMemo(() => ({
    active: tickets.filter(t => ['open', 'in_progress'].includes(t.status)).length,
    urgent: tickets.filter(t => t.priority === 'urgent' && !['resolved', 'closed'].includes(t.status)).length,
    resolved: tickets.filter(t => ['resolved', 'closed'].includes(t.status)).length,
  }), [tickets]);

  const submit = async e => {
    e.preventDefault(); setSaving(true);
    try {
      await api.post('/support-tickets', form);
      toast.success('Support ticket submitted');
      setForm({ category: 'it', subject: '', description: '', priority: 'normal' });
      setShowNew(false); setView('mine'); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not submit ticket'); }
    finally { setSaving(false); }
  };

  const openEdit = ticket => {
    setEditing(ticket);
    setDecision({
      status: ticket.status === 'open' ? 'in_progress' : ticket.status,
      ownerId: ticket.owner?._id || user?._id || '',
      dueAt: ticket.dueAt ? new Date(new Date(ticket.dueAt).getTime() - new Date(ticket.dueAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '',
      resolution: ticket.resolution || '',
    });
  };

  const update = async e => {
    e.preventDefault(); setSaving(true);
    try {
      await api.put(`/support-tickets/${editing._id}`, { ...decision, dueAt: decision.dueAt ? new Date(decision.dueAt).toISOString() : null });
      toast.success('Ticket updated'); setEditing(null); load();
    } catch (err) { toast.error(err.response?.data?.message || 'Could not update ticket'); }
    finally { setSaving(false); }
  };

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className="att-icon-btn" aria-label="Back to Help Center"><ArrowLeft size={17} /></button>
        <div className="mr-auto"><h1 className="text-[22px] font-semibold text-[#17113d]">Support tickets</h1><p className="text-[13px] text-[#8a8a98] mt-0.5">Get help from the right team and track the response in one place.</p></div>
        {isAdmin && <div className="inline-flex rounded-xl bg-[#ececf2] p-1"><button onClick={() => setView('mine')} className={`h-8 px-3 rounded-lg text-[12.5px] font-semibold ${view === 'mine' ? 'bg-white shadow-sm text-[#17113d]' : 'text-[#7a7989]'}`}>My tickets</button><button onClick={() => setView('queue')} className={`h-8 px-3 rounded-lg text-[12.5px] font-semibold ${view === 'queue' ? 'bg-white shadow-sm text-[#17113d]' : 'text-[#7a7989]'}`}>Support queue</button></div>}
        <button onClick={() => setShowNew(true)} className="pro-btn is-primary"><Plus size={14} /> New ticket</button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[[LifeBuoy, 'Active', stats.active, '#ecebf6', '#2a2260'], [Clock3, 'Urgent', stats.urgent, '#fdeeee', '#b84a4a'], [CheckCircle2, 'Resolved', stats.resolved, '#e8f5ec', '#2f8f4e']].map(([Icon, label, value, bg, fg]) => <div key={label} className="pro-card p-4 flex items-center gap-3"><span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: bg, color: fg }}><Icon size={18} /></span><div><p className="text-[11.5px] text-[#8a8a98]">{label}</p><p className="text-[20px] leading-tight font-semibold text-[#17113d]">{loading ? '–' : value}</p></div></div>)}
      </div>

      <section className="pro-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[#efeff4]"><h2 className="text-[15px] font-semibold text-[#17113d]">{view === 'queue' ? 'Organization support queue' : 'Your requests'}</h2></div>
        {loading ? <div className="py-16 flex justify-center"><span className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
          : tickets.length === 0 ? <div className="py-16 text-center px-6"><LifeBuoy size={28} className="mx-auto text-[#c4c4cf]" /><p className="text-[14px] font-semibold text-[#17113d] mt-3">No support tickets yet</p><p className="text-[12.5px] text-[#8a8a98] mt-1">Create one when you need help with IT, HR, payroll, or facilities.</p></div>
          : <div className="divide-y divide-[#f0f0f4]">{tickets.map(t => <button key={t._id} onClick={() => isAdmin && view === 'queue' && openEdit(t)} className={`w-full px-5 py-4 text-left flex items-start gap-4 ${isAdmin && view === 'queue' ? 'hover:bg-[#fafafc]' : 'cursor-default'}`}><span className="w-10 h-10 rounded-xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center flex-shrink-0"><LifeBuoy size={17} /></span><div className="min-w-0 flex-1"><div className="flex items-center gap-2 flex-wrap"><p className="text-[14px] font-semibold text-[#17113d]">{t.subject}</p><span className={`text-[10.5px] px-2 py-0.5 rounded-full font-semibold ${STATUS_LOOK[t.status]}`}>{pretty(t.status)}</span>{['high', 'urgent'].includes(t.priority) && <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#fdeeee] text-[#b84a4a] font-semibold">{pretty(t.priority)}</span>}</div><p className="text-[12.5px] text-[#6e6d80] mt-1 line-clamp-2">{t.description}</p><p className="text-[11.5px] text-[#9a9aa8] mt-1.5">{pretty(t.category)} · opened {dateTime(t.createdAt)}{view === 'queue' ? ` · ${t.requester?.firstName || ''} ${t.requester?.lastName || ''}` : ''}</p>{t.resolution && <p className="text-[12px] text-[#2f8f4e] mt-1.5"><span className="font-semibold">Resolution:</span> {t.resolution}</p>}</div><div className="hidden sm:block text-right text-[11.5px] text-[#8a8a98] flex-shrink-0"><p>{t.owner ? `${t.owner.firstName} ${t.owner.lastName}` : 'Unassigned'}</p><p className="mt-1">Due: {dateTime(t.dueAt)}</p></div></button>)}</div>}
      </section>

      {showNew && <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4"><form onSubmit={submit} className="bg-white rounded-2xl w-full max-w-lg shadow-2xl p-6 space-y-4"><div className="flex items-center"><div className="mr-auto"><h3 className="text-[18px] font-semibold text-[#17113d]">New support ticket</h3><p className="text-[12.5px] text-[#8a8a98]">Tell us what happened and how urgent it is.</p></div><button type="button" onClick={() => setShowNew(false)} className="att-icon-btn"><X size={16} /></button></div><div className="grid grid-cols-2 gap-3"><label className="pro-field"><span>Category</span><select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label><label className="pro-field"><span>Priority</span><select value={form.priority} onChange={e => setForm(f => ({ ...f, priority: e.target.value }))}>{PRIORITIES.map(v => <option key={v} value={v}>{pretty(v)}</option>)}</select></label></div><label className="pro-field"><span>Subject</span><input required minLength={3} maxLength={180} value={form.subject} onChange={e => setForm(f => ({ ...f, subject: e.target.value }))} placeholder="Example: Laptop cannot connect to Wi-Fi" /></label><label className="pro-field"><span>Details</span><textarea required minLength={10} rows={5} maxLength={5000} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="What happened, when it started, and what you already tried" /></label><div className="flex justify-end gap-2"><button type="button" onClick={() => setShowNew(false)} className="pro-btn">Cancel</button><button disabled={saving} className="pro-btn is-primary disabled:opacity-50">{saving ? 'Submitting…' : 'Submit ticket'}</button></div></form></div>}

      {editing && <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4"><form onSubmit={update} className="bg-white rounded-2xl w-full max-w-xl shadow-2xl p-6 space-y-4"><div className="flex items-start"><div className="mr-auto"><span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6b4ba8]"><ShieldCheck size={12} /> Support queue</span><h3 className="text-[18px] font-semibold text-[#17113d] mt-1">{editing.subject}</h3><p className="text-[12.5px] text-[#8a8a98]">{editing.requester?.firstName} {editing.requester?.lastName} · {pretty(editing.category)} · {pretty(editing.priority)}</p></div><button type="button" onClick={() => setEditing(null)} className="att-icon-btn"><X size={16} /></button></div><p className="rounded-xl bg-[#f8f8fb] p-4 text-[13px] text-[#4a4a5a]">{editing.description}</p><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><label className="pro-field"><span>Status</span><select value={decision.status} onChange={e => setDecision(d => ({ ...d, status: e.target.value }))}>{STATUSES.map(v => <option key={v} value={v}>{pretty(v)}</option>)}</select></label><label className="pro-field"><span>Owner</span><select value={decision.ownerId} onChange={e => setDecision(d => ({ ...d, ownerId: e.target.value }))}><option value="">Unassigned</option>{owners.map(o => <option key={o._id} value={o._id}>{o.firstName} {o.lastName}</option>)}</select></label></div><label className="pro-field"><span>Due by</span><input type="datetime-local" value={decision.dueAt} onChange={e => setDecision(d => ({ ...d, dueAt: e.target.value }))} /></label><label className="pro-field"><span>Resolution {['resolved', 'closed'].includes(decision.status) ? '(required)' : '(optional)'}</span><textarea rows={4} required={['resolved', 'closed'].includes(decision.status)} value={decision.resolution} onChange={e => setDecision(d => ({ ...d, resolution: e.target.value }))} placeholder="Explain the fix or next step" /></label><div className="flex justify-end gap-2"><button type="button" onClick={() => setEditing(null)} className="pro-btn">Cancel</button><button disabled={saving} className="pro-btn is-primary disabled:opacity-50">{saving ? 'Saving…' : 'Save update'}</button></div></form></div>}
    </div>
  );
}
