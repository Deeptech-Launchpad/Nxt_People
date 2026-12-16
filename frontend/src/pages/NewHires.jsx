/**
 * NewHires — the welcome wall.
 *
 * Clean, professional layout in the app's own palette: a slim metrics strip,
 * a compact spotlight on the newest teammate with their first-90-days
 * progress, a roster table for the chosen window, and a side rail with the
 * hiring pulse and the welcome playbook. A welcome note is two clicks
 * (composer → chat or email).
 */
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { UserPlus, Hand, Coffee, MessageCircle, CalendarDays, Users, TrendingUp, Search, X, Mail, Award, Briefcase, Check } from 'lucide-react';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { Page, PageHeader, Avatar, seg } from '../components/page/Kit';
import { Confetti, MessageComposer } from '../components/celebrate/Celebrate';

const DAY_MS = 86400000;
const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const D = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00');
const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };
const daysSince = (d) => Math.max(0, Math.round((startOfToday() - d) / DAY_MS));
const agoLabel = (n) => n === 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? `${n} days ago`
  : n < 60 ? `${Math.round(n / 7)} week${Math.round(n / 7) === 1 ? '' : 's'} ago`
  : n < 365 ? `${Math.round(n / 30)} months ago` : `${(n / 365).toFixed(1).replace('.0', '')} years ago`;
const fmtDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const norm = (e) => ({
  id: e._id || e.id,
  first: e.firstName || e.first_name || '',
  last: e.lastName || e.last_name || '',
  photo: e.photoUrl || e.photo_url,
  email: e.email || e.workEmail || '',
  title: e.designation || '',
  dept: e.department || '',
  joined: e.joiningDate ? D(e.joiningDate) : null,
});

const WELCOMES = [
  { k: 'warm',   label: 'Warm',   text: (f) => `Welcome to the team, ${f}! 👋 So glad to have you here. If you need anything at all — where things are, who to ask — just ping me.` },
  { k: 'coffee', label: 'Coffee', text: (f) => `Hi ${f}! ☕ Welcome aboard. Fancy a quick 15-minute coffee chat this week so we can get to know each other?` },
  { k: 'formal', label: 'Formal', text: (f) => `Dear ${f}, a very warm welcome to the organisation. Wishing you a smooth start and every success in your new role.` },
  { k: 'tamil',  label: 'தமிழ்',  text: (f) => `எங்கள் அணிக்கு அன்புடன் வரவேற்கிறோம் ${f}! 🙌 உங்களுக்கு எந்த உதவி வேண்டுமானாலும் தயங்காமல் கேளுங்கள்.` },
];

/* ── First-90-days progress ────────────────────────────────────────────── */
const MILESTONES = [[0, 'Day 1', Hand], [7, 'Week 1', Coffee], [30, 'Month 1', Briefcase], [90, 'Day 90', Award]];
const journeyPct = (d) => {
  if (d >= 90) return 100;
  for (let k = 0; k < MILESTONES.length - 1; k++) {
    const [a] = MILESTONES[k], [b] = MILESTONES[k + 1];
    if (d >= a && d < b) return ((k + (d - a) / (b - a)) / (MILESTONES.length - 1)) * 100;
  }
  return 0;
};

function Journey({ days }) {
  const pct = journeyPct(days);
  const settled = days >= 90;
  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="pro-label">First 90 days</p>
        <span className={`pro-status ${settled ? 'is-ok' : ''}`}>{settled ? <><Check size={12} /> Completed</> : `Day ${days + 1} of 90`}</span>
      </div>
      <div className="relative mt-5 mx-3.5">
        <div className="pro-track"><span style={{ width: `${pct}%` }} /></div>
        {MILESTONES.map(([d, label, Icon], i) => (
          <span key={label} className={`pro-node ${days >= d ? 'is-done' : ''}`} style={{ left: `${(i / (MILESTONES.length - 1)) * 100}%` }}>
            <Icon size={13} strokeWidth={2.2} />
          </span>
        ))}
      </div>
      <div className="relative h-4 mt-5 mx-3.5">
        {MILESTONES.map(([d, label], i) => (
          <span key={label} className={`absolute text-[11.5px] whitespace-nowrap ${i === 0 ? '' : i === MILESTONES.length - 1 ? '-translate-x-full' : '-translate-x-1/2'} ${days >= d ? 'text-[#17113d] font-medium' : 'text-[#9a9aa8]'}`}
            style={{ left: `${(i / (MILESTONES.length - 1)) * 100}%`, marginLeft: i === 0 ? -14 : i === MILESTONES.length - 1 ? 14 : 0 }}>{label}</span>
        ))}
      </div>
    </div>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */
export default function NewHires() {
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const me = user?._id || user?.id;
  const [all, setAll] = useState([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState(30);
  const [search, setSearch] = useState('');
  const [welcomeFor, setWelcomeFor] = useState(null);
  const [burst, setBurst] = useState(0);

  useEffect(() => {
    api.get('/employees?limit=500&status=active')
      .then(r => setAll((r.data.data || []).map(norm).filter(p => p.joined && !Number.isNaN(p.joined.getTime())).sort((a, b) => b.joined - a.joined)))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load new hires'))
      .finally(() => setLoading(false));
  }, []);

  const isMe = (p) => me && String(p.id) === String(me);
  const yearStart = new Date(new Date().getFullYear(), 0, 1);
  const inRange = (p, r) => (r === 365 ? p.joined >= yearStart : daysSince(p.joined) <= r);

  const recent = all.filter(p => inRange(p, range));
  const fallback = !recent.length && all.length > 0;
  const base = recent.length ? recent : all.slice(0, 6);
  const q = search.trim().toLowerCase();
  const shown = q ? base.filter(p => `${p.first} ${p.last} ${p.title} ${p.dept}`.toLowerCase().includes(q)) : base;
  const spotlight = all[0];
  const rangeLabel = range === 365 ? 'this year' : `the last ${range} days`;

  const stats = [
    { icon: UserPlus, label: 'Joined · last 30 days', value: all.filter(p => daysSince(p.joined) <= 30).length, r: 30 },
    { icon: TrendingUp, label: 'Joined · last 90 days', value: all.filter(p => daysSince(p.joined) <= 90).length, r: 90 },
    { icon: CalendarDays, label: `Joined in ${new Date().getFullYear()}`, value: all.filter(p => p.joined >= yearStart).length, r: 365 },
    { icon: Users, label: 'Teams hiring', value: new Set(recent.map(p => p.dept).filter(Boolean)).size },
  ];

  const pulse = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, i) => {
      const m = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
      const n = all.filter(p => p.joined.getFullYear() === m.getFullYear() && p.joined.getMonth() === m.getMonth()).length;
      return { label: MONTHS_S[m.getMonth()], n, current: i === 5 };
    });
  }, [all]);
  const pulseMax = Math.max(1, ...pulse.map(p => p.n));
  const pulseTotal = pulse.reduce((a, m) => a + m.n, 0);

  return (
    <Page>
      <Confetti burst={burst} />
      {welcomeFor && (
        <MessageComposer person={welcomeFor} eyebrow="Say welcome to" headClass="pro-modal-head"
          detail={`${[welcomeFor.title, welcomeFor.dept].filter(Boolean).join(' · ') || 'New teammate'} · joined ${agoLabel(daysSince(welcomeFor.joined))}`}
          templates={WELCOMES} subject="Welcome to the team!"
          onClose={() => setWelcomeFor(null)} onSent={() => setBurst(b => b + 1)} />
      )}

      <PageHeader title="New hires" subtitle="Say hello to the people who joined recently. A small welcome goes a long way."
        actions={
          <>
            <div className="relative w-56">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Find a teammate…"
                className="h-10 w-full pl-8 pr-8 rounded-xl bg-white border border-[#e6e6ee] text-[13px] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 transition" />
              {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-[#f4f4f8] flex items-center justify-center text-[#9a9aa8]"><X size={13} /></button>}
            </div>
            <div className="inline-flex rounded-xl bg-[#ecebf3] p-1">
              {[[30, '30 days'], [90, '90 days'], [365, 'This year']].map(([v, l]) => <button key={v} onClick={() => setRange(v)} className={seg(range === v)}>{l}</button>)}
            </div>
          </>
        } />

      {/* ── Metrics strip ─────────────────────────────────────────────────── */}
      <section className="pro-card grid grid-cols-2 lg:grid-cols-4">
        {stats.map(s => (
          <button key={s.label} onClick={s.r ? () => setRange(s.r) : undefined} disabled={!s.r}
            className={`pro-metric text-left disabled:cursor-default ${s.r === range ? 'is-active' : ''}`}>
            <span className="flex items-center gap-2 text-[12.5px] text-[#6b6b7b]"><s.icon size={15} className="text-[#8a8a98]" /> {s.label}</span>
            <span className="block text-[26px] font-semibold text-[#17113d] leading-none tabular-nums mt-2.5">{loading ? '–' : s.value}</span>
          </button>
        ))}
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        {/* ── Main column ─────────────────────────────────────────────────── */}
        <div className="space-y-5 min-w-0">
          {/* Spotlight */}
          <section className="pro-card">
            {loading ? (
              <div className="p-5 flex items-center gap-4 animate-pulse">
                <span className="w-14 h-14 rounded-full bg-[#eef0f4]" />
                <div className="space-y-2"><div className="h-3 w-24 rounded bg-[#eef0f4]" /><div className="h-5 w-48 rounded bg-[#e6e8ee]" /></div>
              </div>
            ) : spotlight ? (
              <div className="grid grid-cols-1 lg:grid-cols-2">
                <div className="p-5 flex items-center gap-4 min-w-0">
                  <Avatar first={spotlight.first} last={spotlight.last} photo={spotlight.photo} size={56} />
                  <div className="min-w-0 flex-1">
                    <p className="pro-label">Newest teammate</p>
                    <p className="text-[17px] font-semibold text-[#17113d] mt-1 truncate">
                      {spotlight.first} {spotlight.last}
                      {isMe(spotlight) && <span className="pro-tag ml-2 align-middle">You</span>}
                    </p>
                    <p className="text-[12.5px] text-[#6b6b7b] truncate">{[spotlight.title, spotlight.dept].filter(Boolean).join(' · ') || 'Team member'}</p>
                    <p className="text-[12px] text-[#9a9aa8] mt-0.5">Joined {fmtDate(spotlight.joined)} · {agoLabel(daysSince(spotlight.joined))}</p>
                  </div>
                  {!isMe(spotlight) && (
                    <div className="flex flex-col gap-2 flex-shrink-0">
                      <button onClick={() => setWelcomeFor(spotlight)} className="pro-btn is-primary"><Hand size={14} /> Say welcome</button>
                      <button onClick={() => navigate(`/chat?user=${spotlight.id}`)} className="pro-btn"><Coffee size={14} /> Invite for coffee</button>
                    </div>
                  )}
                </div>
                <div className="p-5 border-t lg:border-t-0 lg:border-l border-[#efeff4]">
                  <Journey days={daysSince(spotlight.joined)} />
                </div>
              </div>
            ) : (
              <div className="p-5 flex items-center gap-4">
                <span className="w-12 h-12 rounded-xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><UserPlus size={20} /></span>
                <div>
                  <p className="text-[15px] font-semibold text-[#17113d]">No new hires yet</p>
                  <p className="text-[12.5px] text-[#8a8a98] mt-0.5">When someone joins, they'll be welcomed right here.</p>
                </div>
              </div>
            )}
          </section>

          {/* Roster */}
          <section className="pro-card overflow-hidden">
            <div className="flex flex-wrap items-center gap-3 px-5 py-4">
              <div className="mr-auto min-w-0">
                <h2 className="text-[15px] font-semibold text-[#17113d]">{q ? `Results for “${search.trim()}”` : fallback ? 'Most recently joined' : `Joined in ${rangeLabel}`}</h2>
                <p className="text-[12.5px] text-[#8a8a98] mt-0.5">
                  {fallback ? `No one joined in ${rangeLabel}. Showing the latest joiners instead.` : `${shown.length} ${shown.length === 1 ? 'person' : 'people'}`}
                </p>
              </div>
              {fallback && range !== 365 && <button onClick={() => setRange(365)} className="pro-btn">Show this year</button>}
            </div>

            <div className="pro-row pro-head hidden md:grid">
              <span>Employee</span><span>Role & department</span><span>Joined</span><span>Onboarding</span><span className="text-right">Actions</span>
            </div>

            {loading ? (
              <div className="p-5 space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-12 rounded-lg bg-[#f4f4f8] animate-pulse" />)}</div>
            ) : shown.length === 0 ? (
              <div className="text-center py-12 px-6 border-t border-[#efeff4]">
                <p className="text-[14px] font-semibold text-[#17113d]">{q ? 'No matches' : 'No new hires yet'}</p>
                <p className="text-[12.5px] text-[#8a8a98] mt-1">{q ? 'Try a first name, role or department.' : "When someone joins, they'll appear here."}</p>
              </div>
            ) : (
              <ul>
                {shown.map(p => {
                  const n = daysSince(p.joined);
                  const fresh = n <= 14;
                  const pct = Math.min(100, Math.round((n / 90) * 100));
                  return (
                    <li key={p.id} className="pro-row pro-item">
                      <span className="flex items-center gap-3 min-w-0">
                        <Avatar first={p.first} last={p.last} photo={p.photo} size={36} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <span className="text-[13.5px] font-semibold text-[#17113d] truncate">{p.first} {p.last}</span>
                            {isMe(p) && <span className="pro-tag">You</span>}
                            {fresh && <span className="pro-tag is-new">New</span>}
                          </span>
                          <span className="block text-[12px] text-[#8a8a98] truncate">{p.email || '—'}</span>
                        </span>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] text-[#17113d] truncate">{p.title || '—'}</span>
                        <span className="block text-[12px] text-[#8a8a98] truncate">{p.dept || '—'}</span>
                      </span>
                      <span>
                        <span className="block text-[13px] text-[#17113d]">{fmtDate(p.joined)}</span>
                        <span className="block text-[12px] text-[#8a8a98]">{agoLabel(n)}</span>
                      </span>
                      <span className="pr-4">
                        <span className="flex justify-between text-[12px]">
                          <span className={pct >= 100 ? 'text-[#2f8f4e] font-medium' : 'text-[#4a4a5a]'}>{pct >= 100 ? 'Completed' : `Day ${n + 1}`}</span>
                          <span className="text-[#9a9aa8] tabular-nums">{pct}%</span>
                        </span>
                        <span className="pro-bar block mt-1.5"><span className={pct >= 100 ? 'is-ok' : ''} style={{ width: `${Math.max(4, pct)}%` }} /></span>
                      </span>
                      <span className="flex items-center gap-1.5 md:justify-end">
                        {!isMe(p) && <button onClick={() => setWelcomeFor(p)} className="pro-btn is-sm">Welcome</button>}
                        <button onClick={() => navigate(`/chat?user=${p.id}`)} title={`Message ${p.first}`} aria-label={`Message ${p.first}`} className="pro-icon"><MessageCircle size={15} /></button>
                        {p.email && <a href={`mailto:${p.email}?subject=${encodeURIComponent('Welcome to the team!')}`} title={`Email ${p.first}`} aria-label={`Email ${p.first}`} className="pro-icon"><Mail size={15} /></a>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* ── Side rail ───────────────────────────────────────────────────── */}
        <aside className="space-y-5">
          <section className="pro-card">
            <div className="px-5 pt-4 flex items-baseline justify-between">
              <h2 className="text-[14px] font-semibold text-[#17113d]">Hiring pulse</h2>
              <span className="text-[12px] text-[#9a9aa8]">{pulseTotal} in 6 months</span>
            </div>
            <div className="px-5 pt-4 pb-4">
              <div className="flex items-end justify-between gap-2 h-[96px]">
                {pulse.map(m => (
                  <div key={m.label} className="flex-1 h-full flex flex-col items-center justify-end gap-1">
                    <span className="text-[11px] font-medium text-[#6b6b7b] tabular-nums">{m.n || ''}</span>
                    <span className={`pro-col ${m.current ? 'is-current' : ''} ${m.n ? '' : 'is-zero'}`} style={{ height: `${m.n ? 18 + (m.n / pulseMax) * 72 : 4}%` }} />
                  </div>
                ))}
              </div>
              <div className="flex justify-between gap-2 mt-2 border-t border-[#efeff4] pt-2">
                {pulse.map(m => <span key={m.label} className={`flex-1 text-center text-[11px] ${m.current ? 'text-[#17113d] font-semibold' : 'text-[#9a9aa8]'}`}>{m.label}</span>)}
              </div>
            </div>
          </section>

          <section className="pro-card">
            <h2 className="px-5 pt-4 text-[14px] font-semibold text-[#17113d]">Welcome playbook</h2>
            <ol className="px-5 pt-3 pb-4 space-y-4">
              {[
                ['Say hi', 'A two-line hello on day one beats a long email in week three.'],
                ['Invite for coffee', 'Fifteen minutes, no agenda. Ask what they worked on before.'],
                ['Make them feel at home', 'Add them to team channels and share one tip you wish you knew.'],
              ].map(([t, d], i) => (
                <li key={t} className="flex gap-3">
                  <span className="pro-step">{i + 1}</span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-[#17113d]">{t}</span>
                    <span className="block text-[12px] text-[#8a8a98] leading-snug mt-0.5">{d}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </Page>
  );
}
