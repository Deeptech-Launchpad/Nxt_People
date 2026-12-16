import KioskPinCard from '../components/KioskPinCard';
import React, { useState, useEffect, useRef } from 'react';
import { Pencil, X, Eye, EyeOff, Key, Camera, Trash2, Check, UserRound, Briefcase, Network, Phone, Heart, MapPin, Home, ShieldCheck, Siren, GraduationCap, History, Lock, KeyRound, BadgeCheck, CalendarDays, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { roleLabel } from '../utils/roles';
import MfaSettingsCard from '../components/MfaSettingsCard';
import PhotoCropperModal from '../components/PhotoCropperModal';
import { useFormat } from '../utils/datetime';
import SensitiveChangeRequest from '../components/profile/SensitiveChangeRequest';
import CareerTimeline from '../components/profile/CareerTimeline';
import { RecordsTab } from '../components/profile/EmployeeRecords';
import { askConfirm } from '../utils/confirm';

/* ── helpers ──────────────────────────────────────────────────────────────── */

const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-';

/** Single field row — label on the left, value on the right (Zoho style). */
const Row = ({ label, children }) => (
  <div className="grid grid-cols-[150px_1fr] gap-4 items-start py-3 border-b border-[#f1f1f5] last:border-b-0">
    <span className="text-[12.5px] text-[#8a8a98] pt-0.5">{label}</span>
    <span className="text-[13.5px] text-[#17113d] font-medium break-words">
      {children == null || children === '' ? <span className="text-[#c4c4cf] font-normal">Not added</span> : children}
    </span>
  </div>
);

export const slug = (t) => t.toLowerCase().replace(/[^a-z]+/g, '-');
const SECTION_ICONS = {
  'Basic Information': UserRound, 'Work Information': Briefcase, 'Hierarchy Information': Network,
  'Contact Information': Phone, 'Personal Details': Heart, 'Current Address': MapPin, 'Permanent Address': Home,
  'Identity Information': ShieldCheck, 'Emergency Contact': Siren, 'Education': GraduationCap,
  'Previous Employment': History, 'Privacy': Lock, 'Security': KeyRound,
  'Career Timeline': History,
};
const SECTION_TINT = ['#ecebf6:#2a2260', '#e8f5ec:#2f8f4e', '#e6f6fc:#1b7fa6', '#fdf4e3:#a06a0a', '#f4eefb:#6b4ba8', '#fdeeee:#b84a4a'];
const tintFor = (t) => SECTION_TINT[Object.keys(SECTION_ICONS).indexOf(t) % SECTION_TINT.length]?.split(':') || ['#ecebf6', '#2a2260'];
export function SectionHead({ title, hint }) {
  const Icon = SECTION_ICONS[title] || UserRound;
  const [bg, fg] = tintFor(title);
  return (
    <div className="px-6 py-4 border-b border-[#f1f1f5] flex items-center gap-3">
      <span className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: bg, color: fg }}><Icon size={17} /></span>
      <div>
        <h3 className="text-[15px] font-semibold text-[#17113d]">{title}</h3>
        {hint && <p className="text-[11.5px] text-[#9a9aa8]">{hint}</p>}
      </div>
    </div>
  );
}

/** Card section with title + a 2-column grid of rows. */
/* ── What colleagues may see of you ────────────────────────────────────────
 *  The backend half of this has existed since the privacy_prefs migration and
 *  nothing ever called it, so every employee sat on the "share it" default
 *  with no way to say otherwise — the choice existed only in the database.
 *
 *  Two gates, not one. The organisation decides which of these are offered at
 *  all (Settings -> Organization -> Policy -> Personal Information); only then
 *  does the employee get a say. A field the org does not offer is not shown
 *  here as a disabled switch, because a control you cannot move is a worse
 *  answer than no control.
 */
const PRIVACY_FIELDS = [
  { key: 'mobileNumber',    label: 'Mobile number',    hint: 'Shown in the Directory and on your profile' },
  { key: 'birthday',        label: 'Birthday',         hint: 'Shown in Birthday Folks and the dashboard' },
  { key: 'workAnniversary', label: 'Work anniversary', hint: 'Shown in the dashboard' },
];

function PrivacyCard() {
  const [prefs, setPrefs] = useState(null);
  const [offered, setOffered] = useState({});
  const [saving, setSaving] = useState(null);

  useEffect(() => {
    api.get('/profile/privacy')
      .then(r => { setPrefs(r.data.data.prefs || {}); setOffered(r.data.data.offered || {}); })
      .catch(() => setPrefs({}));
  }, []);

  const toggle = async (key) => {
    const next = !(prefs[key] !== false);
    setSaving(key);
    // Optimistic, then reconciled against what the server actually stored —
    // a switch that springs back is clearer than one that lies.
    setPrefs(p => ({ ...p, [key]: next }));
    try {
      const r = await api.patch('/profile/privacy', { [key]: next });
      setPrefs(r.data.data || {});
    } catch {
      setPrefs(p => ({ ...p, [key]: !next }));
      toast.error('Could not save that preference');
    } finally { setSaving(null); }
  };

  const visible = PRIVACY_FIELDS.filter(f => offered[f.key]);
  if (!prefs || !visible.length) return null;

  return (
    <section id="privacy" className="scroll-mt-[140px] bg-white border border-[#ececf2] rounded-2xl shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
      <SectionHead title="Privacy" hint="Choose what colleagues can see" />
      <div className="px-6 py-2 divide-y divide-slate-100">
        {visible.map(f => {
          const on = prefs[f.key] !== false;
          return (
            <div key={f.key} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-[15px] text-slate-700">{f.label}</p>
                <p className="text-[13px] text-slate-400">{f.hint}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={f.label}
                disabled={saving === f.key}
                onClick={() => toggle(f.key)}
                className={`relative w-11 h-6 rounded-full transition-colors flex-shrink-0 disabled:opacity-60 ${
                  on ? 'bg-[#2f8f4e]' : 'bg-[#d2d1dd]'
                }`}
              >
                <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-all ${
                  on ? 'left-[22px]' : 'left-0.5'
                }`} />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const Section = ({ title, hint, children }) => (
  <section id={slug(title)} className="scroll-mt-[140px] bg-white border border-[#ececf2] rounded-2xl shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
    <SectionHead title={title} hint={hint} />
    <div className="px-6 py-1 grid grid-cols-1 md:grid-cols-2 md:gap-x-12">
      {children}
    </div>
  </section>
);

/** The right-hand side of an EditableRow, in edit mode: a text box, a
 *  textarea, a select, or a date picker, depending on what the field is. */
const FieldInput = ({ type = 'text', value, onChange, options, placeholder, rows }) => {
  const cls = "w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-[14px] "
    + "focus:outline-none focus:border-blue-400 bg-white";
  if (type === 'textarea') {
    return (
      <textarea value={value || ''} onChange={e => onChange(e.target.value)} rows={rows || 2}
        placeholder={placeholder} className={`${cls} resize-none`} />
    );
  }
  if (type === 'select') {
    return (
      <select value={value || ''} onChange={e => onChange(e.target.value)} className={cls}>
        <option value="">Select...</option>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  return (
    <input type={type === 'date' ? 'date' : 'text'} value={value || ''}
      onChange={e => onChange(e.target.value)} placeholder={placeholder} className={cls} />
  );
};

/** A row that becomes an input while editing, and is plain text otherwise —
 *  the same field, the same position, so nothing jumps when edit mode toggles.
 *  Everything HR manages stays a `Row`, which never grows an input; that is
 *  what makes it read-only rather than a rule enforced by a note in a modal
 *  subtitle. */
const EditableRow = ({ label, editing, value, onChange, type, options, placeholder, display }) => (
  <div className={`grid grid-cols-[150px_1fr] gap-4 items-start py-3 border-b border-[#f1f1f5] last:border-b-0 transition-colors ${editing ? 'bg-[#fbfbfe] -mx-2 px-2 rounded-lg' : ''}`}>
    <span className="text-[12.5px] text-[#8a8a98] pt-0.5 flex items-center gap-1.5">{label}{editing && <Pencil size={10} className="text-[#7a74a0]" />}</span>
    <span className="text-[13.5px] text-[#17113d] font-medium break-words">
      {editing
        ? <FieldInput type={type} value={value} onChange={onChange} options={options} placeholder={placeholder} />
        : ((display !== undefined && display !== null && display !== '') ? display
          : (value == null || value === '' || display === null || display === '' ? <span className="text-[#c4c4cf] font-normal">Not added</span> : value))}
    </span>
  </div>
);

/** Masked value with click-to-reveal — used for PAN, bank account, IFSC. */
const Masked = ({ value }) => {
  const [shown, setShown] = useState(false);
  if (!value) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">{shown ? value : '*'.repeat(Math.max(8, String(value).length))}</span>
      <button
        type="button"
        onClick={() => setShown(s => !s)}
        className="text-slate-400 hover:text-slate-700"
        aria-label={shown ? 'Hide' : 'Reveal'}
      >
        {shown ? <EyeOff size={13} /> : <Eye size={13} />}
      </button>
    </span>
  );
};

/* ── page ──────────────────────────────────────────────────────────────────── */

export default function Profile() {
  const fmt = useFormat();
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  /* Editing used to be a modal over the record — a short, disconnected form
   * bearing no visible relation to the forty-odd facts on the page behind it.
   * You could not tell, looking at the record, which five things the modal
   * would let you touch. Edit mode now happens IN the sections: the fields
   * you may change turn into inputs where they already sit, and the fields
   * HR manages stay exactly as printed, in place, because a `Row` never
   * becomes an input regardless of this flag — that is what makes them
   * actually read-only rather than merely unmentioned in a modal's subtitle. */
  const [editing, setEditing] = useState(false);
  const [pwModal, setPwModal] = useState(false);
  const [form, setForm] = useState({});
  // Snapshot of `form` taken when editing starts — compared against on
  // Cancel, both to ask before discarding and to actually discard: the
  // inputs are controlled by `form`, so leaving stale edits in state would
  // have them reappear next time editing opens even after Cancel.
  const [formSnapshot, setFormSnapshot] = useState({});
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [saving, setSaving] = useState(false);

  const openEdit = () => {
    setFormSnapshot(form);
    setEditing(true);
  };
  const cancelEdit = async () => {
    const dirty = JSON.stringify(form) !== JSON.stringify(formSnapshot);
    if (dirty && !await askConfirm('You have unsaved changes. Discard them?')) return;
    setForm(formSnapshot);
    setEditing(false);
  };
  const set = (key, value) => setForm(f => ({ ...f, [key]: value }));

  const fileInputRef = useRef(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  // 0–100 % — drives the progress bar that overlays the avatar while a
  // large photo uploads. Without this users saw a frozen spinner with no
  // feedback for ~5 s on slow connections.
  const [uploadProgress, setUploadProgress] = useState(0);
  // Cropper modal owns its own pos/zoom/areaPixels — we only track the
  // image data URL that triggers it. When cropSrc is non-null the
  // PhotoCropperModal is open.
  const [cropSrc, setCropSrc] = useState(null);
  // Lightbox state — opens when the user clicks their profile photo
  // (the same UX as tapping your DP in WhatsApp / Instagram). Click
  // anywhere on the backdrop or press Escape to close.
  const [viewerOpen, setViewerOpen] = useState(false);
  /* Which section is on screen — lights up the matching item in the side nav. */
  const [activeSec, setActiveSec] = useState('basic-information');
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActiveSec(vis.target.id);
    }, { rootMargin: '-140px 0px -55% 0px' });
    const t = setTimeout(() => document.querySelectorAll('section[id]').forEach(el => io.observe(el)), 400);
    return () => { clearTimeout(t); io.disconnect(); };
  });
  useEffect(() => {
    if (!viewerOpen) return;
    const close = (e) => { if (e.key === 'Escape') setViewerOpen(false); };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [viewerOpen]);

  /** Open the OS file picker programmatically. */
  const triggerPhotoPicker = () => fileInputRef.current?.click();

  /** Upload the chosen image to /api/profile/photo and refresh the profile. */
  // Step 1 — file picked. Validate, then read into a data URL and open
  // the cropper modal. The actual upload waits until the user confirms
  // the crop region (which lets them pick face area vs full body vs centred).
  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Backend allows up to PROFILE_PHOTO_MAX_MB = 10 MB. Stay in sync —
    // a stricter frontend rejection just confuses users who could
    // legitimately upload a higher-res photo.
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Image must be 10 MB or smaller');
      e.target.value = '';
      return;
    }
    if (!/^image\//i.test(file.type)) {
      toast.error('Only image files are allowed');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setCropSrc(reader.result);
    reader.readAsDataURL(file);
    // Reset the file input so picking the same file again re-opens the cropper.
    e.target.value = '';
  };

  // Step 2 — cropper modal called us with the final JPEG blob. Upload it
  // and refresh the profile + auth context so every avatar re-renders.
  const handleCropSave = async (blob) => {
    if (!blob) return;
    setUploadingPhoto(true);
    setUploadProgress(0);
    try {
      const form = new FormData();
      form.append('photo', blob, 'profile.jpg');
      const r = await api.post('/profile/photo', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (e) => {
          if (!e.total) return;
          setUploadProgress(Math.round((e.loaded / e.total) * 100));
        },
      });
      toast.success('Profile picture updated');
      setUser(prev => prev ? { ...prev, photoUrl: r.data.photoUrl } : prev);
      load();
      setCropSrc(null);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Upload failed');
    } finally {
      setUploadingPhoto(false);
      setUploadProgress(0);
    }
  };

  const handlePhotoRemove = async () => {
    if (!await askConfirm('Remove your profile picture?')) return;
    try {
      await api.delete('/profile/photo');
      toast.success('Profile picture removed');
      setUser(prev => prev ? { ...prev, photoUrl: null } : prev);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Remove failed');
    }
  };

  const load = () => {
    setLoading(true);
    api.get('/profile')
      .then((r) => {
        const d = r.data.data || {};
        setProfile(d);
        /* Every field a person may change about themselves, seeded from what
         * the server just returned. Matches backend/routes/profile.js's
         * SELF_EDITABLE list exactly — personal facts (contact details,
         * addresses, how they describe themselves) are theirs; anything with
         * a statutory or payroll consequence (name, DOB, PAN, bank details,
         * role, department, designation) is HR's and stays off this list. */
        setForm({
          nickName: d.nickName || '',
          phone: d.phone || '',
          personalEmail: d.personalEmail || '',
          gender: d.gender || '',
          maritalStatus: d.maritalStatus || '',
          bloodGroup: d.bloodGroup || '',
          nationality: d.nationality || '',
          aboutMe: d.aboutMe || '',
          address: d.address || '',
          addressLine1: d.addressLine1 || '',
          addressLine2: d.addressLine2 || '',
          addressCity: d.addressCity || '',
          addressState: d.addressState || '',
          addressPincode: d.addressPincode || '',
          addressCountry: d.addressCountry || '',
          permanentAddress: d.permanentAddress || '',
          permanentAddressLine1: d.permanentAddressLine1 || '',
          permanentAddressLine2: d.permanentAddressLine2 || '',
          permanentAddressCity: d.permanentAddressCity || '',
          permanentAddressState: d.permanentAddressState || '',
          permanentAddressPincode: d.permanentAddressPincode || '',
          permanentAddressCountry: d.permanentAddressCountry || '',
          emergencyContactName: d.emergencyContactName || '',
          emergencyContactPhone: d.emergencyContactPhone || '',
          emergencyContactRelation: d.emergencyContactRelation || '',
          emergencyContactDob: d.emergencyContactDob ? String(d.emergencyContactDob).slice(0, 10) : '',
        });
      })
      .catch((err) => {
        console.error(err);
        toast.error(err.response?.data?.message || 'Failed to load profile');
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const handleSave = async (e) => {
    e?.preventDefault?.();
    setSaving(true);
    try {
      await api.put('/profile', form);
      toast.success('Profile updated');
      setEditing(false);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update');
    } finally {
      setSaving(false);
    }
  };

  const handlePwChange = async (e) => {
    e.preventDefault();
    if (pwForm.newPassword !== pwForm.confirmPassword) return toast.error('Passwords do not match');
    if (pwForm.newPassword.length < 6) return toast.error('Password must be at least 6 characters');
    setSaving(true);
    try {
      await api.put('/profile/change-password', pwForm);
      toast.success('Password updated');
      setPwModal(false);
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (!profile) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
        <p className="text-[15px] text-slate-500">Couldn't load your profile.</p>
        <button
          type="button"
          onClick={load}
          className="text-[14px] font-semibold text-brand-600 hover:text-brand-500"
        >
          Retry
        </button>
      </div>
    );
  }

  const initials = `${profile.firstName?.[0] || ''}${profile.lastName?.[0] || ''}`.toUpperCase();
  const fullName = `${profile.firstName || ''} ${profile.lastName || ''}`.trim();
  const managerName = profile.manager
    ? `${profile.manager.firstName} ${profile.manager.lastName}${profile.manager.employeeId ? ' ' + profile.manager.employeeId : ''}`
    : null;
  const approverName = profile.approvingAuthority
    ? `${profile.approvingAuthority.firstName} ${profile.approvingAuthority.lastName}${profile.approvingAuthority.employeeId ? ' ' + profile.approvingAuthority.employeeId : ''}`
    : null;

  return (
    <div className="bg-[#f6f7fa] min-h-screen pb-10">
      {/* Hidden file input — opened by the header avatar or the section button */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/jpg,image/webp,image/gif"
        onChange={handlePhotoChange}
        className="hidden"
      />

      {/* ── Profile photo lightbox — Instagram/WhatsApp-style viewer.
       *  Tap the photo, see it big; tap anywhere or press Escape to close. ── */}
      {viewerOpen && profile.photoUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4 cursor-zoom-out"
          onClick={() => setViewerOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            onClick={() => setViewerOpen(false)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
            aria-label="Close"
          >
            <X size={20} />
          </button>
          <img
            src={profile.photoUrl}
            alt={fullName}
            onClick={e => e.stopPropagation()}
            className="max-w-[92vw] max-h-[88vh] rounded-2xl shadow-2xl object-contain cursor-default"
          />
        </div>
      )}

      {/* Shared cropper modal — also used by Dashboard's avatar lightbox */}
      <PhotoCropperModal
        src={cropSrc}
        uploading={uploadingPhoto}
        onSave={handleCropSave}
        onCancel={() => setCropSrc(null)}
      />


      {/* ── Hero ── */}
      <div className="px-6 pt-5">
        <section className="relative rounded-3xl overflow-hidden bg-white border border-[#ececf2] shadow-[0_18px_40px_-30px_rgba(23,17,61,.5)]">
          <div className="pf-cover relative h-[132px] overflow-hidden">
            <span className="pf-blob pf-blob-1" /><span className="pf-blob pf-blob-2" /><span className="pf-blob pf-blob-3" />
            <div className="absolute top-4 right-4 flex items-center gap-2">
              {editing ? (
                <>
                  <button onClick={cancelEdit} disabled={saving} className="h-9 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[13px] font-semibold backdrop-blur disabled:opacity-50">Cancel</button>
                  <button onClick={handleSave} disabled={saving} className="h-9 px-4 rounded-xl bg-white text-[#17113d] text-[13px] font-semibold flex items-center gap-1.5 hover:bg-[#f1f1f6] disabled:opacity-60"><Check size={14} /> {saving ? 'Saving…' : 'Save changes'}</button>
                </>
              ) : (
                <>
                  <button onClick={openEdit} className="h-9 px-3.5 rounded-xl bg-white text-[#17113d] text-[13px] font-semibold flex items-center gap-1.5 hover:bg-[#f1f1f6]"><Pencil size={13} /> Edit profile</button>
                  <button onClick={() => navigate('/')} title="Close" className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center backdrop-blur"><X size={16} /></button>
                </>
              )}
            </div>
          </div>
          <div className="relative px-6 pb-6 flex flex-col lg:flex-row lg:items-end gap-5">
            {/* avatar */}
            <div className="relative w-[112px] h-[112px] flex-shrink-0 -mt-14">
              <span className="absolute -inset-[5px] rounded-full pf-ring" />
              <button type="button" onClick={profile.photoUrl ? () => setViewerOpen(true) : triggerPhotoPicker}
                className="relative w-full h-full rounded-full overflow-hidden ring-[3px] ring-white shadow-[0_14px_30px_-12px_rgba(23,17,61,.55)] group">
                {profile.photoUrl
                  ? <img src={profile.photoUrl} alt="" className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" />
                  : <span className="w-full h-full bg-[#2a2260] text-white flex items-center justify-center text-[34px] font-semibold">{initials}</span>}
                {uploadingPhoto && (
                  <span className="absolute inset-0 bg-white/75 flex flex-col items-center justify-center">
                    <span className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" />
                    {uploadProgress > 0 && <span className="text-[11px] font-semibold text-[#2a2260] mt-1">{uploadProgress}%</span>}
                  </span>
                )}
              </button>
              <button type="button" onClick={triggerPhotoPicker} disabled={uploadingPhoto} title={profile.photoUrl ? 'Change photo' : 'Upload photo'}
                className="absolute bottom-1 right-1 w-9 h-9 rounded-full bg-[#2f8f4e] text-white ring-[3px] ring-white flex items-center justify-center hover:scale-110 transition-transform shadow-md">
                <Camera size={15} />
              </button>
              {profile.photoUrl && (
                <button type="button" onClick={handlePhotoRemove} disabled={uploadingPhoto} title="Remove photo"
                  className="absolute top-1 right-1 w-7 h-7 rounded-full bg-white text-[#c43b3b] ring-2 ring-white shadow flex items-center justify-center opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity"><Trash2 size={12} /></button>
              )}
            </div>

            <div className="flex-1 min-w-0 lg:pb-1">
              <h1 className="text-[24px] font-semibold text-[#17113d] tracking-[-0.01em]">{fullName}</h1>
              <p className="text-[13.5px] text-[#6e6d80]">{profile.designation || roleLabel(profile.role)}{profile.department ? ` · ${profile.department}` : ''}</p>
              <div className="flex flex-wrap gap-1.5 mt-3">
                {[
                  [BadgeCheck, profile.employeeId, '#ecebf6', '#2a2260'],
                  profile.workLocation && [MapPin, profile.workLocation, '#e6f6fc', '#1b7fa6'],
                  profile.joiningDate && [CalendarDays, `Joined ${new Date(profile.joiningDate).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`, '#fdf4e3', '#a06a0a'],
                  managerName && [Network, `Reports to ${managerName}`, '#f4eefb', '#6b4ba8'],
                  profile.status && [Sparkles, profile.status, profile.status === 'active' ? '#e8f5ec' : '#f1f1f5', profile.status === 'active' ? '#2f8f4e' : '#6e6d80'],
                ].filter(Boolean).map(([I, t, bg, fg], i) => (
                  <span key={i} className="nx-qa-item inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[12px] font-medium first-letter:uppercase" style={{ background: bg, color: fg, animationDelay: `${150 + i * 60}ms` }}><I size={12} />{t}</span>
                ))}
              </div>
            </div>

            {/* completeness */}
            {(() => {
              const CHECK = [
                ['Photo', profile.photoUrl], ['Phone', profile.phone], ['Personal email', profile.personalEmail],
                ['Date of birth', profile.dateOfBirth], ['Blood group', profile.bloodGroup], ['Address', profile.address || profile.addressLine1],
                ['Emergency contact', profile.emergencyContactName && profile.emergencyContactPhone], ['About me', profile.aboutMe],
              ];
              const done = CHECK.filter(c => c[1]).length;
              const pct = Math.round((done / CHECK.length) * 100);
              const missing = CHECK.filter(c => !c[1]).map(c => c[0]);
              const R = 30, C = 2 * Math.PI * R;
              return (
                <div className="flex items-center gap-3.5 rounded-2xl bg-[#f8f8fb] border border-[#ececf2] px-4 py-3 lg:w-[300px]">
                  <div className="relative w-[72px] h-[72px] flex-shrink-0">
                    <svg viewBox="0 0 72 72" className="w-full h-full -rotate-90">
                      <circle cx="36" cy="36" r={R} fill="none" stroke="#e6e6ee" strokeWidth="7" />
                      <circle cx="36" cy="36" r={R} fill="none" stroke={pct === 100 ? '#2f8f4e' : '#2a2260'} strokeWidth="7" strokeLinecap="round"
                        strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} style={{ transition: 'stroke-dashoffset 1.2s cubic-bezier(.2,.8,.2,1)' }} />
                    </svg>
                    <span className="absolute inset-0 flex items-center justify-center text-[16px] font-semibold text-[#17113d]">{pct}%</span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[#17113d]">{pct === 100 ? 'Profile complete!' : 'Complete your profile'}</p>
                    <p className="text-[11.5px] text-[#8a8a98] leading-snug mt-0.5">{pct === 100 ? 'Colleagues can find everything they need.' : `Add your ${missing.slice(0, 2).join(' and ').toLowerCase()}${missing.length > 2 ? ` +${missing.length - 2} more` : ''}.`}</p>
                    {pct < 100 && !editing && <button onClick={missing[0] === 'Photo' ? triggerPhotoPicker : openEdit} className="mt-1.5 text-[12px] font-semibold text-[#2a2260] hover:underline">{missing[0] === 'Photo' ? 'Add photo →' : 'Fill in now →'}</button>}
                  </div>
                </div>
              );
            })()}
          </div>
          {editing && (
            <div className="bg-[#f2f1f9] border-t border-[#e6e4f3] px-6 py-2.5 text-[12.5px] text-[#2a2260] flex items-center gap-2">
              <Pencil size={13} /> You can update your contact details, addresses and personal details. Work, identity and bank details are managed by HR.
            </div>
          )}
        </section>
      </div>

      {/* ── Body: section nav + cards ── */}
      <div className="px-6 pt-5 grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-5 items-start">
        <nav className="hidden lg:block sticky top-[124px] bg-white rounded-2xl border border-[#ececf2] p-2">
          {['Basic Information', 'Work Information', 'Hierarchy Information', 'Contact Information', 'Personal Details', 'Current Address', 'Permanent Address', 'Identity Information', 'Emergency Contact', 'Education', 'Previous Employment', 'Career Timeline', 'Privacy', 'Security'].map(t => {
            const Icon = SECTION_ICONS[t];
            const on = activeSec === slug(t);
            return (
              <a key={t} href={`#${slug(t)}`} onClick={e => { e.preventDefault(); document.getElementById(slug(t))?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                className={`relative flex items-center gap-2.5 h-9 px-3 rounded-xl text-[12.5px] transition-all ${on ? 'bg-[#2a2260] text-white font-semibold' : 'text-[#4a4a5a] hover:bg-[#f6f6f9]'}`}>
                <Icon size={14} className={on ? '' : 'text-[#9a9aa8]'} />{t.replace(' Information', '')}
              </a>
            );
          })}
        </nav>
        <div className="space-y-4 min-w-0">
        <Section title="Basic Information">
          <Row label="Employee ID">{profile.employeeId}</Row>
          <Row label="Email Address">{profile.email}</Row>
          <Row label="First Name">{profile.firstName}</Row>
          <EditableRow label="Phone" editing={editing} value={form.phone}
            onChange={v => set('phone', v)} placeholder="+91 98765 43210" display={profile.phone} />
          <Row label="Last Name">{profile.lastName}</Row>
          <EditableRow label="Nickname" editing={editing} value={form.nickName}
            onChange={v => set('nickName', v)} placeholder="What people call you"
            display={profile.nickName} />
          <Row label="Status">
            {profile.status ? (
              <span className={`inline-block px-2 py-0.5 rounded text-[13px] font-semibold ${
                profile.status === 'active'
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-slate-100 text-slate-600'
              }`}>
                {profile.status}
              </span>
            ) : null}
          </Row>
        </Section>

        <Section title="Work Information">
          <Row label="Department">{profile.department}</Row>
          <Row label="Designation">{profile.designation}</Row>
          <Row label="Company">{profile.company}</Row>
          <Row label="Division">{profile.division}</Row>
          <Row label="Work Location">{profile.workLocation}</Row>
          <Row label="Employment Type">{profile.employmentType}</Row>
          <Row label="Source of Hire">{profile.sourceOfHire}</Row>
          <Row label="Role">{profile.role ? roleLabel(profile.role) : null}</Row>
          <Row label="Date of Joining">{fmtDate(profile.joiningDate)}</Row>
          <Row label="Total Experience">{profile.totalExperience}</Row>
          <Row label="Expertise">{profile.expertise}</Row>
          <Row label="Shift">
            {profile.shift?.name
              ? `${profile.shift.name} (${fmt.time(profile.shift.startTime)}–${fmt.time(profile.shift.endTime)})`
              : null}
          </Row>
          <Row label="Exit Date">{profile.exitDate ? fmtDate(profile.exitDate) : null}</Row>
        </Section>

        <Section title="Hierarchy Information">
          <Row label="Reporting Person">{managerName}</Row>
          <Row label="Secondary Reporting Person">{approverName}</Row>
        </Section>

        <Section title="Contact Information">
          <EditableRow label="Personal Email" editing={editing} value={form.personalEmail}
            onChange={v => set('personalEmail', v)} placeholder="you@example.com"
            display={profile.personalEmail} />
          <Row label="Work Phone">{profile.workPhone}</Row>
          <Row label="Extension">{profile.extension}</Row>
        </Section>

        <Section title="Personal Details">
          <Row label="Date of Birth">{profile.dateOfBirth ? fmtDate(profile.dateOfBirth) : null}</Row>
          <EditableRow label="Gender" editing={editing} type="select" value={form.gender}
            onChange={v => set('gender', v)} options={['Male', 'Female', 'Other']}
            display={profile.gender} />
          <EditableRow label="Marital Status" editing={editing} type="select" value={form.maritalStatus}
            onChange={v => set('maritalStatus', v)}
            options={['Single', 'Married', 'Divorced', 'Widowed']} display={profile.maritalStatus} />
          <EditableRow label="Blood Group" editing={editing} type="select" value={form.bloodGroup}
            onChange={v => set('bloodGroup', v)}
            options={['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']} display={profile.bloodGroup} />
          <EditableRow label="Nationality" editing={editing} value={form.nationality}
            onChange={v => set('nationality', v)} placeholder="Indian" display={profile.nationality} />
          <EditableRow label="About Me" editing={editing} type="textarea" value={form.aboutMe}
            onChange={v => set('aboutMe', v)} placeholder="A line or two about yourself"
            display={profile.aboutMe} />
        </Section>

        <Section title="Current Address">
          <EditableRow label="Address" editing={editing} type="textarea" value={form.address}
            onChange={v => set('address', v)} placeholder="Where you currently live"
            display={profile.address} />
          <EditableRow label="Address Line 1" editing={editing} value={form.addressLine1}
            onChange={v => set('addressLine1', v)} display={profile.addressLine1} />
          <EditableRow label="Address Line 2" editing={editing} value={form.addressLine2}
            onChange={v => set('addressLine2', v)} display={profile.addressLine2} />
          <EditableRow label="City" editing={editing} value={form.addressCity}
            onChange={v => set('addressCity', v)} display={profile.addressCity} />
          <EditableRow label="State" editing={editing} value={form.addressState}
            onChange={v => set('addressState', v)} display={profile.addressState} />
          <EditableRow label="Pincode" editing={editing} value={form.addressPincode}
            onChange={v => set('addressPincode', v)} display={profile.addressPincode} />
          <EditableRow label="Country" editing={editing} value={form.addressCountry}
            onChange={v => set('addressCountry', v)} display={profile.addressCountry} />
        </Section>

        <Section title="Permanent Address">
          <EditableRow label="Address" editing={editing} type="textarea" value={form.permanentAddress}
            onChange={v => set('permanentAddress', v)} display={profile.permanentAddress} />
          <EditableRow label="Address Line 1" editing={editing} value={form.permanentAddressLine1}
            onChange={v => set('permanentAddressLine1', v)} display={profile.permanentAddressLine1} />
          <EditableRow label="Address Line 2" editing={editing} value={form.permanentAddressLine2}
            onChange={v => set('permanentAddressLine2', v)} display={profile.permanentAddressLine2} />
          <EditableRow label="City" editing={editing} value={form.permanentAddressCity}
            onChange={v => set('permanentAddressCity', v)} display={profile.permanentAddressCity} />
          <EditableRow label="State" editing={editing} value={form.permanentAddressState}
            onChange={v => set('permanentAddressState', v)} display={profile.permanentAddressState} />
          <EditableRow label="Pincode" editing={editing} value={form.permanentAddressPincode}
            onChange={v => set('permanentAddressPincode', v)} display={profile.permanentAddressPincode} />
          <EditableRow label="Country" editing={editing} value={form.permanentAddressCountry}
            onChange={v => set('permanentAddressCountry', v)} display={profile.permanentAddressCountry} />
        </Section>

        <Section title="Identity Information" hint="Managed by HR · hidden by default">
          <Row label="PAN">{profile.panNumber ? <Masked value={profile.panNumber} /> : null}</Row>
          <Row label="Aadhaar Number">{profile.aadhaarNumber ? <Masked value={profile.aadhaarNumber} /> : null}</Row>
          <Row label="UAN Number">{profile.uanNumber ? <Masked value={profile.uanNumber} /> : null}</Row>
          <Row label="Bank Name">{profile.bankName}</Row>
          <Row label="Bank Account">{profile.bankAccount ? <Masked value={profile.bankAccount} /> : null}</Row>
          <Row label="Bank IFSC">{profile.bankIfsc}</Row>
          <SensitiveChangeRequest profile={profile} onSubmitted={load} />
        </Section>

        <Section title="Emergency Contact" hint="Who we call if something happens">
          <EditableRow label="Contact Name" editing={editing} value={form.emergencyContactName}
            onChange={v => set('emergencyContactName', v)} placeholder="Name"
            display={profile.emergencyContactName} />
          <EditableRow label="Contact Phone" editing={editing} value={form.emergencyContactPhone}
            onChange={v => set('emergencyContactPhone', v)} placeholder="+91 ..."
            display={profile.emergencyContactPhone} />
          <EditableRow label="Relationship" editing={editing} type="select"
            value={form.emergencyContactRelation} onChange={v => set('emergencyContactRelation', v)}
            options={['Spouse', 'Parent', 'Sibling', 'Child', 'Friend', 'Other']}
            display={profile.emergencyContactRelation} />
          <EditableRow label="Date of Birth" editing={editing} type="date" value={form.emergencyContactDob}
            onChange={v => set('emergencyContactDob', v)}
            display={profile.emergencyContactDob ? fmtDate(profile.emergencyContactDob) : null} />
        </Section>

        {/* Education — synced from Zoho's "Education Details" tabular section.
            One card per row so multiple degrees show cleanly. */}
        <section id="education" className="scroll-mt-[140px] bg-white border border-[#ececf2] rounded-2xl shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
          <SectionHead title="Education" />
          {profile.education && profile.education.length > 0 ? (
            <div className="px-6 py-3 space-y-3">
              {profile.education.map((ed, i) => (
                <div key={ed.id || i} className="grid grid-cols-1 md:grid-cols-2 md:gap-x-12">
                  <Row label="Qualification">{ed.qualification}</Row>
                  <Row label="Degree">{ed.degree}</Row>
                  <Row label="Course / Specialization">{ed.course}</Row>
                  <Row label="Institute">{ed.institute}</Row>
                  <Row label="Year of Passing">{ed.yearOfPassing}</Row>
                  <Row label="Percentage / CGPA">{ed.percentageOrCgpa}</Row>
                </div>
              ))}
            </div>
          ) : (
            <p className="px-6 py-5 text-[13px] text-[#9a9aa8]">
              No education records yet. Add a row under <span className="font-medium">Education Details</span> in Zoho People.
            </p>
          )}
        </section>

        {/* Previous Employment — synced from Zoho's "Work experience" tabular section. */}
        <section id="previous-employment" className="scroll-mt-[140px] bg-white border border-[#ececf2] rounded-2xl shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)]">
          <SectionHead title="Previous Employment" />
          {profile.previousEmployment && profile.previousEmployment.length > 0 ? (
            <div className="px-6 py-3 space-y-3">
              {profile.previousEmployment.map((pe, i) => (
                <div key={pe.id || i} className="grid grid-cols-1 md:grid-cols-2 md:gap-x-12">
                  <Row label="Company">{pe.company}</Row>
                  <Row label="Designation">{pe.designation}</Row>
                  <Row label="From">{pe.fromDate ? fmtDate(pe.fromDate) : null}</Row>
                  <Row label="To">{pe.toDate ? fmtDate(pe.toDate) : null}</Row>
                  <Row label="Description">{pe.description}</Row>
                </div>
              ))}
            </div>
          ) : (
            <p className="px-6 py-5 text-[13px] text-[#9a9aa8]">
              No previous employment records yet. Add a row under <span className="font-medium">Work experience</span> in Zoho People.
            </p>
          )}
        </section>

        <CareerTimeline employeeId={profile._id} />

        <RecordsTab employeeId={profile._id} isHr={false} />

        <PrivacyCard />

        <Section title="Security" hint="Keep your account safe">
          <Row label="Password">
            <div className="flex items-center gap-3">
              <span className="text-slate-500">Last changed: unknown</span>
              <button
                type="button"
                onClick={() => setPwModal(true)}
                className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-brand-600 hover:text-brand-500"
              >
                <Key size={12} /> Change
              </button>
            </div>
          </Row>
          <Row label="Account Role">
            <span>{roleLabel(profile.role)}</span>
            <span className="text-slate-400 text-[14px] ml-2">(contact admin to change)</span>
          </Row>
        </Section>

        {/* Two-factor authentication — own card so the toggle is prominent */}
        <MfaSettingsCard mfaEnabled={!!profile.mfaEnabled} onChange={load} />
        <KioskPinCard />
        </div>
      </div>


      {/* ── Change Password Modal (unchanged behaviour) ─────────────────────── */}
      {pwModal && (
        <div className="fixed inset-0 bg-[#0e0a26]/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl">
            <div className="flex items-center justify-between p-6 border-b border-slate-100">
              <h3 className="font-semibold text-slate-800 text-xl">Change Password</h3>
              <button
                onClick={() => setPwModal(false)}
                className="w-8 h-8 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handlePwChange} className="p-6 space-y-4">
              {[
                ['Current Password', 'currentPassword'],
                ['New Password', 'newPassword'],
                ['Confirm New Password', 'confirmPassword'],
              ].map(([label, key]) => (
                <div key={key}>
                  <label className="block text-sm font-medium text-slate-600 mb-1.5">{label}</label>
                  <input
                    type="password"
                    value={pwForm[key]}
                    onChange={(e) => setPwForm({ ...pwForm, [key]: e.target.value })}
                    required
                    className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-base focus:outline-none focus:border-blue-400"
                  />
                </div>
              ))}
              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setPwModal(false)}
                  className="flex-1 border border-slate-200 text-slate-600 py-2.5 rounded-xl text-base font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 bg-brand-600 hover:bg-brand-500 text-white py-2.5 rounded-xl text-base font-medium transition-colors disabled:opacity-60"
                >
                  {saving ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
