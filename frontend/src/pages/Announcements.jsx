import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Megaphone, Plus, Trash2, Pin, PinOff, X, AlertTriangle, Info, Calendar,
  MoreHorizontal, Pencil, Link2, Bold, Italic, Underline, Strikethrough,
  List, ListOrdered, ArrowRight, UserPlus, PartyPopper, Sparkles, Cake, ImagePlus, ImageOff,
} from 'lucide-react';
import CountUp from '../components/home/CountUp';
import { holidayInfo } from '../components/HolidayArt';
import './announcements/announcements.css';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { useFunctionAccess } from '../context/FunctionAccessContext';
import { isFullAccess } from '../utils/roles';
import { PhotoAvatar } from '../components/ui';
import AnnouncementDetailModal from '../components/AnnouncementDetailModal';
import { renderRichText } from '../utils/richText';
import { askConfirm } from '../utils/confirm';

const TYPE_CONFIG = {
  general: { label: 'General', icon: Megaphone,     badge: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300' },
  urgent:  { label: 'Urgent',  icon: AlertTriangle, badge: 'bg-red-100 text-red-600 dark:bg-red-500/20 dark:text-red-300' },
  info:    { label: 'Info',    icon: Info,          badge: 'bg-blue-100 text-blue-600 dark:bg-blue-500/20 dark:text-blue-300' },
  event:   { label: 'Event',   icon: Calendar,      badge: 'bg-purple-100 text-purple-600 dark:bg-purple-500/20 dark:text-purple-300' },
};

const EMPTY_FORM = { title: '', body: '', type: 'general', isPinned: false, pinnedUntil: '', expiresAt: '' };

// Same allowlist and limit as the backend's multer config (routes/announcements.js) —
// a stricter client-side rejection just confuses people who could legitimately
// upload a slightly larger image, so these stay in sync with the server.
const ANNOUNCEMENT_IMAGE_MAX_MB = 8;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const dmy = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function timeAgo(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days > 30) return dmy(dateStr);
  if (days > 0) return `${days} day${days > 1 ? 's' : ''} ago`;
  if (hrs > 0) return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
  if (mins > 0) return `${mins} min ago`;
  return 'Just now';
}

/* Wraps the selection in the textarea rather than swapping in a
 * contenteditable — the stored value has to stay plain text, see
 * utils/richText. */
function RichTextArea({ value, onChange }) {
  const ref = useRef(null);

  const wrap = (before, after = before) => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const selected = value.slice(s, e) || 'text';
    const next = `${value.slice(0, s)}${before}${selected}${after}${value.slice(e)}`;
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + before.length, s + before.length + selected.length);
    });
  };

  const prefixLines = (marker) => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const start = value.lastIndexOf('\n', s - 1) + 1;
    const end = value.indexOf('\n', e) === -1 ? value.length : value.indexOf('\n', e);
    const block = value.slice(start, end) || 'item';
    const numbered = marker === '1. ';
    const lines = block.split('\n').map((l, i) => `${numbered ? `${i + 1}. ` : marker}${l}`);
    const next = `${value.slice(0, start)}${lines.join('\n')}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => el.focus());
  };

  const TOOLS = [
    { icon: Bold,          title: 'Bold',      run: () => wrap('**') },
    { icon: Italic,        title: 'Italic',    run: () => wrap('*') },
    { icon: Underline,     title: 'Underline', run: () => wrap('__') },
    { icon: Strikethrough, title: 'Strike',    run: () => wrap('~~') },
    { icon: List,          title: 'Bulleted list', run: () => prefixLines('- ') },
    { icon: ListOrdered,   title: 'Numbered list', run: () => prefixLines('1. ') },
    { icon: Link2,         title: 'Link',      run: () => wrap('[', '](https://)') },
  ];

  return (
    <div className="border border-slate-200 dark:border-[#374151] rounded-xl overflow-hidden focus-within:border-brand-400">
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        rows={7}
        placeholder="Write your announcement..."
        className="w-full px-3 py-2.5 text-base bg-transparent text-slate-800 dark:text-slate-100 focus:outline-none resize-y"
      />
      <div className="flex items-center gap-0.5 flex-wrap px-2 py-1.5 border-t border-slate-200 dark:border-[#374151] bg-slate-50 dark:bg-[#111827]">
        {TOOLS.map(({ icon: Icon, title, run }) => (
          <button key={title} type="button" title={title} onClick={run}
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-[#374151] hover:text-slate-800 dark:hover:text-slate-100 transition-colors">
            <Icon size={15} />
          </button>
        ))}
      </div>
    </div>
  );
}

function RowMenu({ a, canManage, onEdit, onTogglePin, onDelete, onCopyLink, light }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  const items = [
    { label: 'Copy post link', icon: Link2, run: onCopyLink },
    ...(canManage ? [
      { label: 'Edit', icon: Pencil, run: onEdit },
      { label: a.isPinned ? 'Unpin' : 'Pin to top', icon: a.isPinned ? PinOff : Pin, run: onTogglePin },
      { label: 'Delete', icon: Trash2, run: onDelete, danger: true },
    ] : []),
  ];

  return (
    <div className="relative flex-shrink-0" ref={ref}>
      <button type="button" onClick={() => setOpen(v => !v)} title="More"
        className={`p-2 rounded-lg transition-colors ${light ? 'text-white/60 hover:text-white hover:bg-white/10' : 'hover:bg-black/5 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-44 bg-white dark:bg-[#1f2937] border border-slate-100 dark:border-[#374151] rounded-xl shadow-xl z-20 py-1 overflow-hidden">
          {items.map(({ label, icon: Icon, run, danger }) => (
            <button key={label} type="button"
              onClick={() => { setOpen(false); run(); }}
              className={`w-full text-left px-3 py-2 text-[14px] flex items-center gap-2.5 transition-colors hover:bg-slate-50 dark:hover:bg-[#374151] ${
                danger ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-200'
              }`}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Announcements() {
  const { user } = useAuth();
  /* Add / Edit / Delete is the sub-control beside Announcements under Function
   * Based Permissions. It narrows the existing role guard and never widens it,
   * so both have to pass. The API enforces the same pair. */
  const { can, optionOf } = useFunctionAccess();
  const canManage = isFullAccess(user) && can('announcements') && !!optionOf('announcements').manage;
  const [announcements, setAnnouncements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [reading, setReading] = useState(null);
  const [kind, setKind] = useState('all');
  // imageFile: a newly-picked File, not yet uploaded. existingImageUrl: what's
  // already saved on the announcement being edited (null when creating).
  // removeImage: user asked to clear an existing image without picking a new one.
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [existingImageUrl, setExistingImageUrl] = useState(null);
  const [removeImage, setRemoveImage] = useState(false);
  const imageInputRef = useRef(null);

  // Revoke the object URL for a picked file when it's replaced or the modal closes.
  useEffect(() => () => { if (imageFile) URL.revokeObjectURL(imagePreview); }, [imageFile, imagePreview]);

  const resetImageState = () => {
    setImageFile(null); setImagePreview(null); setExistingImageUrl(null); setRemoveImage(false);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const pickImage = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow picking the same file again later
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      toast.error('Only JPG, PNG or WEBP images are allowed');
      return;
    }
    if (file.size > ANNOUNCEMENT_IMAGE_MAX_MB * 1024 * 1024) {
      toast.error(`Image must be ${ANNOUNCEMENT_IMAGE_MAX_MB}MB or smaller`);
      return;
    }
    if (imageFile) URL.revokeObjectURL(imagePreview);
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
    setRemoveImage(false);
  };

  const clearImage = () => {
    if (imageFile) URL.revokeObjectURL(imagePreview);
    setImageFile(null);
    setImagePreview(null);
    if (existingImageUrl) setRemoveImage(true);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const load = useCallback(() => {
    setLoading(true);
    api.get('/announcements').then(r => setAnnouncements(r.data.data || [])).catch(console.error).finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  /* ?open=<id> arrives from the bell: clicking "New Announcement" should show
     the announcement, not just the list it sits in. Waits for the fetch,
     because the id means nothing until the rows are here. The param is
     cleared afterwards so closing the dialog and reloading does not reopen
     it, and so the back button does not either. */
  const [openParams, setOpenParams] = useSearchParams();
  const openId = openParams.get('open');
  useEffect(() => {
    if (!openId || loading) return;
    const found = announcements.find(a => String(a._id) === String(openId));
    if (found) setReading(found);
    setOpenParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('open');
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, loading, announcements]);

  const openCreate = () => { setEditing(null); setForm(EMPTY_FORM); resetImageState(); setModal(true); };

  const openEdit = (a) => {
    setEditing(a);
    setForm({
      title: a.title || '',
      body: a.body || '',
      type: a.type || 'general',
      isPinned: !!a.isPinned,
      pinnedUntil: a.pinnedUntil ? String(a.pinnedUntil).slice(0, 10) : '',
      expiresAt: a.expiresAt ? String(a.expiresAt).slice(0, 10) : '',
    });
    resetImageState();
    setExistingImageUrl(a.imageUrl || null);
    setModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault(); setSaving(true);
    try {
      // Both dates are always sent, including as null — the API treats a key
      // that is present as "set it to exactly this", which is what makes
      // clearing a date possible at all. Always posted as multipart so an
      // image (new, unchanged, or explicitly removed) travels the same way
      // every other field does — matches the existing cover-image upload
      // pattern (CoverImagePicker.jsx) rather than inventing a second one.
      const payload = new FormData();
      payload.append('title', form.title);
      payload.append('body', form.body);
      payload.append('type', form.type);
      payload.append('isPinned', String(form.isPinned));
      payload.append('pinnedUntil', form.isPinned && form.pinnedUntil ? form.pinnedUntil : '');
      payload.append('expiresAt', form.expiresAt || '');
      if (imageFile) payload.append('image', imageFile);
      else if (removeImage) payload.append('removeImage', 'true');

      if (editing) {
        await api.put(`/announcements/${editing._id}`, payload, { headers: { 'Content-Type': 'multipart/form-data' } });
        toast.success('Announcement updated');
      } else {
        await api.post('/announcements', payload, { headers: { 'Content-Type': 'multipart/form-data' } });
        toast.success('Announcement posted!');
      }
      setModal(false); setEditing(null); setForm(EMPTY_FORM); resetImageState();
      load();
    } catch (err) { toast.error(err.response?.data?.message || 'Failed'); }
    finally { setSaving(false); }
  };

  const handleDelete = async (id) => {
    if (!await askConfirm('Delete this announcement?')) return;
    setBusyId(id);
    try { await api.delete(`/announcements/${id}`); toast.success('Deleted'); load(); }
    catch { toast.error('Failed to delete'); }
    finally { setBusyId(null); }
  };

  const handleTogglePin = async (a) => {
    setBusyId(a._id);
    try {
      await api.put(`/announcements/${a._id}`, {
        isPinned: !a.isPinned,
        pinnedUntil: a.isPinned ? null : a.pinnedUntil || null,
      });
      toast.success(a.isPinned ? 'Unpinned' : 'Pinned');
      load();
    } catch { toast.error('Failed to update'); }
    finally { setBusyId(null); }
  };

  const copyLink = async (a) => {
    const url = `${window.location.origin}/announcements#${a._id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      // Clipboard is blocked without https or a user-gesture in some browsers.
      toast.error(url);
    }
  };

  const LOOK = {
    general: { bg: '#ecebf6', fg: '#2a2260', soft: '#f6f5fc' },
    urgent:  { bg: '#fdecec', fg: '#c43b3b', soft: '#fff7f7' },
    info:    { bg: '#e6f6fc', fg: '#1b7fa6', soft: '#f3fbfe' },
    event:   { bg: '#fdf4e3', fg: '#a06a0a', soft: '#fffaf0' },
  };
  const featured = announcements.find(a => a.isPinned) || null;
  const rest = announcements.filter(a => a !== featured && (kind === 'all' || (a.type || 'general') === kind));
  const countOf = (k) => announcements.filter(a => (a.type || 'general') === k).length;
  const thisWeek = announcements.filter(a => Date.now() - new Date(a.createdAt).getTime() < 7 * 864e5).length;
  const posterName = (a) => `${a.postedBy?.firstName || ''} ${a.postedBy?.lastName || ''}`.trim() || 'HR';
  const isNew = (a) => Date.now() - new Date(a.createdAt).getTime() < 2 * 864e5;
  const menu = (a, light) => (
    <RowMenu a={a} light={light} canManage={canManage && busyId !== a._id}
      onEdit={() => openEdit(a)} onTogglePin={() => handleTogglePin(a)} onDelete={() => handleDelete(a._id)} onCopyLink={() => copyLink(a)} />
  );
  const startWith = (preset) => { setEditing(null); setForm({ ...EMPTY_FORM, ...preset }); resetImageState(); setModal(true); };
  const TEMPLATES = [
    { icon: UserPlus, label: 'Welcome a new joiner', preset: { type: 'general', title: 'Please welcome our new team member!', body: 'We are happy to welcome **Name** who joins us as **Role** in the **Team** team.\n\nSay hello and help them settle in!' } },
    { icon: PartyPopper, label: 'Holiday reminder', preset: { type: 'info', title: 'Holiday reminder', body: 'The office will be closed on **Date** for **Holiday**.\n\n- Plan your work ahead\n- Wishing you and your family a wonderful time!' } },
    { icon: Calendar, label: 'Team event', preset: { type: 'event', title: 'Join us: team event', body: '**When:** Date, time\n**Where:** Place\n\nCome along — everyone is welcome!' } },
    { icon: AlertTriangle, label: 'Urgent notice', preset: { type: 'urgent', title: 'Important: please read', body: 'Please note: **what changes** from **date**.\n\nReach out to HR if you have any questions.' } },
  ];

  /* Around the company — real data beside the feed, so the page is never empty. */
  const [around, setAround] = useState({ bdays: [], joiners: [], hol: null });
  useEffect(() => {
    const now = new Date();
    Promise.all([
      api.get(`/org/birthdays?month=${now.getMonth() + 1}`).then(r => r.data.data || []).catch(() => []),
      api.get('/org/new-hires?days=30').then(r => r.data.data || []).catch(() => []),
      api.get(`/holidays?year=${now.getFullYear()}`).then(r => r.data.data || []).catch(() => []),
    ]).then(([b, j, h]) => {
      const t0 = new Date(); t0.setHours(0, 0, 0, 0);
      const hol = h.filter(x => x.type !== 'working_day').map(x => ({ ...x, d: new Date(String(x.date).slice(0, 10) + 'T00:00:00') }))
        .filter(x => x.d >= t0).sort((a, b2) => a.d - b2.d)[0] || null;
      const day = now.getDate();
      const bdays = b.map(p => ({ ...p, day: Number(String(p.dateOfBirth).slice(8, 10)) })).filter(p => p.day >= day).slice(0, 6);
      setAround({ bdays, joiners: j.slice(0, 5), hol });
    });
  }, []);
  const holInfo = around.hol ? holidayInfo(around.hol.name) : null;
  const holAway = around.hol ? Math.round((around.hol.d - new Date(new Date().toDateString())) / 864e5) : 0;
  const pname = (p) => `${p.firstName || ''} ${p.lastName || ''}`.trim();

  return (
    <div className="an-page">
      {/* ── Hero ── */}
      <section className="an-hero">
        <div className="an-hero-l">
          <span className="an-eyebrow"><Megaphone size={13} /> Company buzz</span>
          <h1>Announcements</h1>
          <p>News, events and the things you shouldn’t miss — all in one place.</p>
          <div className="an-stats">
            {[['Posts', announcements.length], ['This week', thisWeek], ['Pinned', announcements.filter(a => a.isPinned).length], ['Events', countOf('event')]].map(([l, v], i) => (
              <span key={l} style={{ '--i': i }}><b><CountUp value={v} /></b>{l}</span>
            ))}
          </div>
          {canManage && <button onClick={openCreate} className="an-cta"><span><Plus size={15} /></span> New announcement</button>}
        </div>
        <div className="an-art" aria-hidden>
          <span className="an-wave w1" /><span className="an-wave w2" /><span className="an-wave w3" />
          <span className="an-mega"><Megaphone size={54} strokeWidth={1.6} /></span>
          {['#9cc23a', '#7c64e6', '#e3a21a', '#ff7fa3', '#1b8fbf', '#9cc23a'].map((c, i) => <i key={i} className={`an-conf c${i}`} style={{ background: c }} />)}
        </div>
      </section>

      {canManage && (
        <div className="an-composer">
          <PhotoAvatar photoUrl={user?.photoUrl} firstName={user?.firstName} lastName={user?.lastName} className="w-10 h-10" textClassName="text-xs" />
          <button onClick={openCreate} className="an-composer-in">Share news, an event or a reminder with everyone…</button>
          <div className="an-composer-types">
            {Object.entries(TYPE_CONFIG).map(([k, c]) => (
              <button key={k} onClick={() => startWith({ type: k })} style={{ '--bg': LOOK[k].bg, '--fg': LOOK[k].fg }} title={`New ${c.label.toLowerCase()} post`}><c.icon size={13} />{c.label}</button>
            ))}
          </div>
        </div>
      )}

      <div className="an-body">
        <div className="min-w-0 an-feed">
          {loading ? (
            <div className="an-skel">{[0, 1, 2].map(i => <span key={i} style={{ '--i': i }} />)}</div>
          ) : announcements.length === 0 ? (
            <div className="an-empty">
              <div className="an-empty-art"><Megaphone size={30} /><i /><i /><i /></div>
              <b>It’s quiet here… for now</b>
              <p>{canManage ? 'Be the first to share something — it lands on everyone’s home page.' : 'When HR shares news, events or reminders, they’ll appear here. Meanwhile, here’s what’s happening around the company →'}</p>
              {canManage && (
                <div className="an-templates">
                  {TEMPLATES.map((t, i) => (
                    <button key={t.label} onClick={() => startWith(t.preset)} style={{ '--i': i, '--bg': LOOK[t.preset.type].bg, '--fg': LOOK[t.preset.type].fg }}>
                      <span><t.icon size={15} /></span>{t.label}<ArrowRight size={13} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              {featured && (() => {
                const cfg = TYPE_CONFIG[featured.type] || TYPE_CONFIG.general;
                const L = LOOK[featured.type] || LOOK.general;
                return (
                  <section className="an-feature" style={{ '--bg': L.bg, '--fg': L.fg, '--soft': L.soft }}>
                    <span className="an-feature-ico"><cfg.icon size={180} strokeWidth={1.2} /></span>
                    <div className="an-feature-top">
                      <span className="an-pin"><Pin size={12} /> Pinned</span>
                      <span className="an-type"><cfg.icon size={11} />{cfg.label}</span>
                      <span className="ml-auto">{menu(featured)}</span>
                    </div>
                    <button onClick={() => setReading(featured)} className="an-feature-t">{featured.title}</button>
                    {featured.imageUrl && (
                      <button type="button" onClick={() => setReading(featured)} className="an-feature-img"><img src={featured.imageUrl} alt="" /></button>
                    )}
                    <div className="an-feature-b" dangerouslySetInnerHTML={{ __html: renderRichText(featured.body) }} />
                    <div className="an-feature-foot">
                      <PhotoAvatar photoUrl={featured.postedBy?.photoUrl} firstName={featured.postedBy?.firstName} lastName={featured.postedBy?.lastName} className="w-9 h-9" textClassName="text-xs" />
                      <span><b>{posterName(featured)}</b><small>{timeAgo(featured.createdAt)}</small></span>
                      <button onClick={() => setReading(featured)} className="an-read">Read it <ArrowRight size={14} /></button>
                    </div>
                  </section>
                );
              })()}

              <div className="an-filter">
                {[['all', 'All', announcements.length], ...Object.entries(TYPE_CONFIG).map(([k, c]) => [k, c.label, countOf(k)])].map(([k, l, n]) => (
                  <button key={k} onClick={() => setKind(k)} className={kind === k ? 'is-on' : ''} style={k !== 'all' ? { '--fg': LOOK[k].fg } : undefined}>
                    {k !== 'all' && <i />}{l}<span>{n}</span>
                  </button>
                ))}
              </div>

              {rest.length === 0 ? (
                <div className="an-none">Nothing in this category yet.</div>
              ) : rest.map((a, i) => {
                const cfg = TYPE_CONFIG[a.type] || TYPE_CONFIG.general;
                const L = LOOK[a.type] || LOOK.general;
                const d = new Date(a.createdAt);
                return (
                  <article key={a._id} id={a._id} className="an-card" style={{ '--bg': L.bg, '--fg': L.fg, '--i': Math.min(i, 10) }}>
                    <span className="an-date"><small>{d.toLocaleDateString('en-US', { month: 'short' })}</small><b>{d.getDate()}</b></span>
                    <div className="flex-1 min-w-0">
                      <div className="an-meta">
                        <span className="an-type"><cfg.icon size={11} />{cfg.label}</span>
                        {isNew(a) && <span className="an-new">New</span>}
                        {a.isPinned && <span className="an-pinmini"><Pin size={10} /> Pinned</span>}
                        <span className="an-by">{posterName(a)} · {timeAgo(a.createdAt)}</span>
                      </div>
                      <button type="button" onClick={() => setReading(a)} className="an-title">{a.title}</button>
                      <div className="an-text" dangerouslySetInnerHTML={{ __html: renderRichText(a.body) }} />
                      <div className="an-foot">
                        <button type="button" onClick={() => setReading(a)} className="an-more">Read more <ArrowRight size={13} /></button>
                        {a.expiresAt && <span>Visible till {dmy(a.expiresAt)}</span>}
                      </div>
                    </div>
                    {a.imageUrl && (
                      <button type="button" onClick={() => setReading(a)} className="an-thumb"><img src={a.imageUrl} alt="" /></button>
                    )}
                    {menu(a)}
                  </article>
                );
              })}
            </>
          )}
        </div>

        {/* ── Around the company ── */}
        <aside className="an-side">
          <p className="an-side-h"><Sparkles size={13} /> Around the company</p>
          {around.hol && (
            <a href="/leave-tracker/holidays" className="an-hol">
              {holInfo?.photo && <img src={`/holidays/${holInfo.photo}.jpg`} alt="" style={{ objectPosition: holInfo.pos || 'center' }} />}
              <span className="an-hol-shade" />
              <span className="an-hol-chip"><PartyPopper size={11} /> Next holiday</span>
              <span className="an-hol-body"><b>{around.hol.name}</b><small>{around.hol.d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</small></span>
              <span className="an-hol-n"><b>{holAway}</b><small>{holAway === 1 ? 'day' : 'days'}</small></span>
            </a>
          )}
          <div className="an-box">
            <p className="an-box-h"><Cake size={14} /> Birthdays this month</p>
            {around.bdays.length === 0 ? <p className="an-box-none">No more birthdays this month.</p> : around.bdays.map((p, i) => {
              const today = p.day === new Date().getDate();
              return (
                <div key={p._id} className={`an-person ${today ? 'is-today' : ''}`} style={{ '--i': i }}>
                  <PhotoAvatar photoUrl={p.photoUrl} firstName={p.firstName} lastName={p.lastName} className="w-8 h-8" textClassName="text-[11px]" />
                  <span className="min-w-0 flex-1"><b>{pname(p)}</b><small>{p.designation || p.department}</small></span>
                  <em>{today ? 'Today 🎂' : `${p.day} ${new Date().toLocaleDateString('en-US', { month: 'short' })}`}</em>
                </div>
              );
            })}
          </div>
          <div className="an-box">
            <p className="an-box-h"><UserPlus size={14} /> New joiners</p>
            {around.joiners.length === 0 ? <p className="an-box-none">No one joined in the last 30 days.</p> : around.joiners.map((p, i) => (
              <div key={p._id} className="an-person" style={{ '--i': i }}>
                <PhotoAvatar photoUrl={p.photoUrl} firstName={p.firstName} lastName={p.lastName} className="w-8 h-8" textClassName="text-[11px]" />
                <span className="min-w-0 flex-1"><b>{pname(p)}</b><small>{p.designation || p.department}</small></span>
                <em className="is-new">Welcome!</em>
              </div>
            ))}
          </div>
        </aside>
      </div>

      {reading && <AnnouncementDetailModal announcement={reading} onClose={() => setReading(null)} />}

      {modal && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4">
          <div className="an-modal bg-white dark:bg-[#1f2937] rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between p-6 border-b border-slate-100 dark:border-[#374151]">
              <h3 className="font-display font-semibold text-slate-800 dark:text-slate-100 text-xl">
                {editing ? 'Edit Announcement' : 'Post Announcement'}
              </h3>
              <button onClick={() => { setModal(false); setEditing(null); resetImageState(); }} className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-[#374151] hover:bg-slate-200 text-slate-600 dark:text-slate-300"><X size={16} /></button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">Title *</label>
                <input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} required
                  placeholder="Announcement title..." className="w-full border border-slate-200 dark:border-[#374151] bg-transparent text-slate-800 dark:text-slate-100 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-brand-400" />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">Message *</label>
                <RichTextArea value={form.body} onChange={body => setForm({ ...form, body })} />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  Image <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={pickImage} className="hidden" />
                {(imagePreview || (existingImageUrl && !removeImage)) ? (
                  <div className="flex items-center gap-3 border border-slate-200 dark:border-[#374151] rounded-xl p-2">
                    <img src={imagePreview || existingImageUrl} alt="" className="w-16 h-16 rounded-lg object-cover flex-shrink-0" />
                    <div className="flex-1 min-w-0 flex items-center gap-2">
                      <button type="button" onClick={() => imageInputRef.current?.click()}
                        className="text-[13px] font-medium text-brand-600 dark:text-brand-400 hover:underline">
                        Replace
                      </button>
                      <span className="text-slate-300 dark:text-slate-600">·</span>
                      <button type="button" onClick={clearImage}
                        className="text-[13px] font-medium text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-1">
                        <ImageOff size={13} /> Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => imageInputRef.current?.click()}
                    className="w-full flex items-center justify-center gap-2 border border-dashed border-slate-300 dark:border-[#374151] rounded-xl py-3 text-[13.5px] text-slate-500 dark:text-slate-400 hover:border-brand-400 hover:text-brand-600 dark:hover:text-brand-400 transition-colors">
                    <ImagePlus size={16} /> Add an image
                  </button>
                )}
                <p className="text-[12px] text-slate-400 mt-1">JPG, PNG or WEBP, up to {ANNOUNCEMENT_IMAGE_MAX_MB}MB.</p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">Type</label>
                  <div className="an-typepick">
                    {Object.entries(TYPE_CONFIG).map(([v, c]) => (
                      <button type="button" key={v} onClick={() => setForm({ ...form, type: v })} className={form.type === v ? 'is-on' : ''}><c.icon size={12} />{c.label}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Expires on <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input type="date" value={form.expiresAt} min={new Date().toISOString().slice(0, 10)}
                    onChange={e => setForm({ ...form, expiresAt: e.target.value })}
                    className="w-full border border-slate-200 dark:border-[#374151] bg-transparent text-slate-800 dark:text-slate-100 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-brand-400" />
                </div>
              </div>
              <p className="text-[13px] text-slate-400 -mt-2">
                After the expiry date the announcement stops appearing for everyone. Leave blank to keep it indefinitely.
              </p>
              <label className="flex items-center gap-3 cursor-pointer">
                <input type="checkbox" checked={form.isPinned}
                  onChange={e => setForm({ ...form, isPinned: e.target.checked, pinnedUntil: e.target.checked ? form.pinnedUntil : '' })}
                  className="w-4 h-4 accent-brand-600" />
                <span>
                  <span className="block text-base font-medium text-slate-700 dark:text-slate-200">Pin to top</span>
                  <span className="block text-sm text-slate-400">Show above others</span>
                </span>
              </label>
              {form.isPinned && (
                <div>
                  <label className="block text-sm font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Keep pinned until <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    type="date"
                    value={form.pinnedUntil}
                    min={new Date().toISOString().slice(0, 10)}
                    onChange={e => setForm({ ...form, pinnedUntil: e.target.value })}
                    className="w-full border border-slate-200 dark:border-[#374151] bg-transparent text-slate-800 dark:text-slate-100 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-brand-400"
                  />
                  <p className="text-[13px] text-slate-400 mt-1">
                    Leave blank to pin indefinitely. The pin badge disappears automatically once this date passes — the announcement itself stays visible.
                  </p>
                </div>
              )}
              <div className="flex gap-3 pt-1">
                <button type="button" onClick={() => { setModal(false); setEditing(null); resetImageState(); }} className="flex-1 border border-slate-200 dark:border-[#374151] text-slate-600 dark:text-slate-300 py-2.5 rounded-xl text-base font-medium hover:bg-slate-50 dark:hover:bg-[#374151]">Cancel</button>
                <button type="submit" disabled={saving} className="flex-1 bg-[#2a2260] hover:bg-[#1f184d] text-white py-2.5 rounded-xl text-base font-medium transition-colors disabled:opacity-60">
                  {saving ? 'Saving...' : editing ? 'Save changes' : 'Post Announcement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
