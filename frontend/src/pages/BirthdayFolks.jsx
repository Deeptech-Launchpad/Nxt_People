/**
 * BirthdayFolks — the year of birthdays at a glance, made to feel like a party.
 *
 * One list of people is loaded once; the hero countdown, the month ribbon, the
 * "coming up" timeline and the month's cards are all views of it, so switching
 * months is instant. Wishes are written in a small composer and sent through
 * in-app chat (copied to the clipboard first) or email.
 */
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Cake, Search, Star, Mail, PartyPopper, ChevronLeft, ChevronRight, MessageCircle,
  Gift, CalendarDays, Sparkles, X, Copy, Bell, Users, CalendarHeart,
} from 'lucide-react';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { Page, PageHeader, Avatar, tintOf } from '../components/page/Kit';
import { Confetti, MessageComposer } from '../components/celebrate/Celebrate';

const STARRED_KEY = 'birthdayFolks.starred';
const CONFETTI_KEY = 'birthdayFolks.confettiDay';
const loadStarred = () => { try { return JSON.parse(localStorage.getItem(STARRED_KEY)) || {}; } catch { return {}; } };
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_MS = 86400000;
// A seasonal mark for each month so the year ribbon has character even when quiet.
const SEASON = ['❄️', '💝', '🌸', '🌼', '☀️', '🌧️', '⛅', '🌻', '🍂', '🎃', '🪔', '🎄'];

// Card band colours — festive pairs, picked per person so each card feels personal.
const BANDS = [
  ['#7c6cf0', '#b65fd6'], ['#ff9a8b', '#ff6a88'], ['#f6b93b', '#f08a24'],
  ['#4fc3a1', '#2f8f9d'], ['#6aa8ff', '#5a6cf0'], ['#f78fb3', '#c56cf0'],
];
const bandOf = (name = '') => BANDS[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % BANDS.length];

const norm = (e) => ({
  id: e._id || e.id,
  first: e.firstName || e.first_name || '',
  last: e.lastName || e.last_name || '',
  photo: e.photoUrl || e.photo_url,
  email: e.email || e.workEmail || '',
  title: e.designation || '',
  dept: e.department || '',
  dob: e.dateOfBirth ? new Date(String(e.dateOfBirth).slice(0, 10) + 'T00:00:00') : null,
});

const fmtDay = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const weekday = (d) => d.toLocaleDateString('en-GB', { weekday: 'long' });

/* ── Live flip countdown ────────────────────────────────────────────────── */
function LiveCountdown({ target }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const ms = Math.max(0, target - now);
  const days = Math.floor(ms / 864e5);
  const parts = [['Days', days], ['Hours', Math.floor(ms / 36e5) % 24], ['Mins', Math.floor(ms / 6e4) % 60], ['Secs', Math.floor(ms / 1e3) % 60]];
  const pct = Math.min(100, Math.max(3, Math.round((1 - days / 365) * 100)));
  return (
    <div className="flex flex-col items-center">
      <p className="text-[10.5px] font-bold uppercase tracking-[.22em] text-white/60">Countdown to the big day</p>
      <div className="flex gap-2 sm:gap-2.5 mt-3">
        {parts.map(([label, v], i) => (
          <React.Fragment key={label}>
            {i > 0 && <span className="self-center text-[22px] font-bold text-white/30 -mx-0.5 pb-4">:</span>}
            <div className={`bd-tile ${label === 'Days' ? 'is-main' : ''}`}>
              <span key={v} className="bd-tile-num">{String(v).padStart(2, '0')}</span>
              <span className="bd-tile-label">{label}</span>
            </div>
          </React.Fragment>
        ))}
      </div>
      <div className="w-full mt-4 flex items-center gap-3">
        <div className="bd-journey flex-1"><span style={{ width: `${pct}%` }} /></div>
        <span className="text-[11px] font-semibold text-white/70 tabular-nums">{pct}%</span>
      </div>
      <p className="text-[11px] text-white/50 mt-1.5">of the way to the next celebration</p>
    </div>
  );
}

/* ── Hero illustration: balloons tied to a gift, a cake with live candles ─ */
function HeroArt() {
  return (
    <svg viewBox="0 0 260 214" className="w-[250px] h-auto drop-shadow-[0_20px_30px_rgba(0,0,0,.25)]" aria-hidden="true">
      <ellipse cx="140" cy="203" rx="118" ry="8" fill="rgba(0,0,0,.18)" />
      {/* balloons */}
      <g className="bd-art-float">
        <path d="M38 78 C44 110 52 130 55 154" stroke="rgba(255,255,255,.55)" strokeWidth="1.4" fill="none" />
        <path d="M80 62 C72 100 60 128 56 154" stroke="rgba(255,255,255,.55)" strokeWidth="1.4" fill="none" />
        <path d="M60 113 C58 128 56 140 56 154" stroke="rgba(255,255,255,.55)" strokeWidth="1.4" fill="none" />
        <ellipse cx="38" cy="52" rx="21" ry="26" fill="#ff8fb1" /><ellipse cx="31" cy="42" rx="5" ry="7" fill="#fff" opacity=".55" />
        <ellipse cx="80" cy="34" rx="23" ry="28" fill="#9b8cff" /><ellipse cx="72" cy="23" rx="5.5" ry="8" fill="#fff" opacity=".5" />
        <ellipse cx="60" cy="92" rx="17" ry="21" fill="#7fd49b" /><ellipse cx="54" cy="84" rx="4" ry="6" fill="#fff" opacity=".5" />
      </g>
      {/* gift */}
      <rect x="30" y="160" width="52" height="40" rx="6" fill="#ffd27a" />
      <rect x="25" y="151" width="62" height="13" rx="4" fill="#f6b93b" />
      <rect x="52" y="151" width="8" height="49" fill="#ff6a88" />
      <path d="M56 151 C44 136 34 146 48 151 M56 151 C68 136 78 146 64 151" stroke="#ff6a88" strokeWidth="5" fill="none" strokeLinecap="round" />
      {/* cake */}
      <ellipse cx="170" cy="199" rx="70" ry="7" fill="rgba(255,255,255,.22)" />
      <rect x="108" y="150" width="124" height="48" rx="12" fill="#7c6cf0" />
      <path d="M108 164 q10 10 20 0 t20 0 t21 0 t21 0 t21 0 t21 0" stroke="#fff" strokeWidth="5" fill="none" opacity=".5" strokeLinecap="round" />
      <rect x="128" y="112" width="84" height="42" rx="10" fill="#ff8fb1" />
      <path d="M128 124 q7 8 14 0 t14 0 t14 0 t14 0 t14 0 t14 0" stroke="#fff" strokeWidth="4.5" fill="none" opacity=".65" strokeLinecap="round" />
      <circle cx="122" cy="182" r="2.5" fill="#ffd27a" /><circle cx="150" cy="186" r="2.5" fill="#7fd49b" /><circle cx="186" cy="180" r="2.5" fill="#fff" /><circle cx="214" cy="186" r="2.5" fill="#ffd27a" />
      <circle cx="146" cy="140" r="2" fill="#fff" /><circle cx="170" cy="144" r="2" fill="#ffd27a" /><circle cx="194" cy="139" r="2" fill="#9b8cff" />
      {[150, 170, 190].map((x, i) => (
        <g key={x}>
          <rect x={x - 3} y="88" width="6" height="26" rx="3" fill={['#ffd27a', '#7fd49b', '#6aa8ff'][i]} />
          <g className="bd-flame" style={{ animationDelay: `${i * .25}s` }}>
            <path d={`M${x} 70 c5 6 6 10 0 15 c-6 -5 -5 -9 0 -15z`} fill="#f08a24" />
            <path d={`M${x} 75 c2.5 3 3 5 0 8 c-3 -3 -2.5 -5 0 -8z`} fill="#ffe7a8" />
          </g>
        </g>
      ))}
      {/* confetti */}
      <rect x="112" y="40" width="6" height="10" rx="1.5" fill="#ffd27a" transform="rotate(25 115 45)" className="bd-art-twinkle" />
      <rect x="232" y="70" width="6" height="10" rx="1.5" fill="#ff8fb1" transform="rotate(-30 235 75)" className="bd-art-twinkle" style={{ animationDelay: '.8s' }} />
      <circle cx="214" cy="40" r="4" fill="#7fd49b" className="bd-art-twinkle" style={{ animationDelay: '1.4s' }} />
      <circle cx="132" cy="78" r="3" fill="#fff" className="bd-art-twinkle" style={{ animationDelay: '.4s' }} />
    </svg>
  );
}

/* ── Empty month illustration ───────────────────────────────────────────── */
function CakeArt() {
  return (
    <svg width="120" height="112" viewBox="0 0 120 112" aria-hidden="true">
      <ellipse cx="60" cy="104" rx="46" ry="6" fill="#ecebf3" />
      <rect x="20" y="62" width="80" height="38" rx="10" fill="#7c6cf0" />
      <path d="M20 74c8 6 12 6 20 0s12-6 20 0 12 6 20 0 12-6 20 0" stroke="#fff" strokeWidth="4" fill="none" opacity=".6" />
      <rect x="30" y="38" width="60" height="28" rx="9" fill="#ff8fb1" />
      <path d="M30 48c6 5 9 5 15 0s9-5 15 0 9 5 15 0 9-5 15 0" stroke="#fff" strokeWidth="3.5" fill="none" opacity=".7" />
      <rect x="57" y="20" width="6" height="20" rx="3" fill="#ffd27a" />
      <g className="bd-flame"><path d="M60 4c5 6 6 10 0 15-6-5-5-9 0-15z" fill="#f08a24" /><path d="M60 9c2.5 3 3 5 0 8-3-3-2.5-5 0-8z" fill="#ffd27a" /></g>
      <circle cx="16" cy="28" r="3" fill="#7fd49b" /><circle cx="104" cy="22" r="3.5" fill="#6aa8ff" /><circle cx="98" cy="46" r="2.5" fill="#ffd27a" />
    </svg>
  );
}

/* ── Wish templates ─────────────────────────────────────────────────── */
const TEMPLATES = [
  { k: 'warm',   label: 'Warm',   text: (f) => `Happy birthday, ${f}! 🎂 Wishing you a wonderful year ahead — full of joy, good health and lots of reasons to smile.` },
  { k: 'fun',    label: 'Fun',    text: (f) => `Happy birthday ${f}! 🥳 Another trip around the sun — hope it's packed with cake, laughs and zero bugs in production! 🎈` },
  { k: 'formal', label: 'Formal', text: (f) => `Dear ${f}, wishing you a very happy birthday and continued success in the year ahead. Best regards.` },
  { k: 'tamil',  label: 'தமிழ்',  text: (f) => `இனிய பிறந்தநாள் வாழ்த்துகள் ${f}! 🎉 இந்த ஆண்டு உங்களுக்கு மகிழ்ச்சியும் வெற்றியும் நிறைந்ததாக அமையட்டும். 🎂` },
];

/* ── Page ───────────────────────────────────────────────────────────────── */
export default function BirthdayFolks() {
  const navigate = useNavigate();
  const { user } = useAuth() || {};
  const me = user?._id || user?.id;
  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);
  const [month, setMonth] = useState(today.getMonth());
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [starred, setStarred] = useState(loadStarred);
  const [wishFor, setWishFor] = useState(null);
  const [burst, setBurst] = useState(0);
  const [flash, setFlash] = useState(null);

  useEffect(() => {
    api.get('/employees?limit=500&status=active')
      .then(r => setPeople((r.data.data || []).map(norm).filter(p => p.dob && !Number.isNaN(p.dob.getTime()))))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load birthdays'))
      .finally(() => setLoading(false));
  }, []);

  const toggleStar = (p) => {
    const on = !starred[p.id];
    const next = { ...starred, [p.id]: on };
    setStarred(next);
    try { localStorage.setItem(STARRED_KEY, JSON.stringify(next)); } catch (_) {}
    toast(on ? `⭐ We'll keep ${p.first} at the top for you` : `Removed ${p.first} from your list`);
  };

  const nextDate = useCallback((p) => {
    let n = new Date(today.getFullYear(), p.dob.getMonth(), p.dob.getDate());
    if (n < today) n = new Date(today.getFullYear() + 1, p.dob.getMonth(), p.dob.getDate());
    return n;
  }, [today]);
  const nextIn = useCallback((p) => Math.round((nextDate(p) - today) / DAY_MS), [nextDate, today]);

  const byMonth = useMemo(() => MONTHS.map((_, m) => people.filter(p => p.dob.getMonth() === m).sort((a, b) => a.dob.getDate() - b.dob.getDate())), [people]);
  const upcoming = useMemo(() => [...people].sort((a, b) => nextIn(a) - nextIn(b)), [people, nextIn]);
  const todays = upcoming.filter(p => nextIn(p) === 0);
  const next = upcoming.find(p => nextIn(p) > 0);
  const in30 = upcoming.filter(p => nextIn(p) <= 30).length;
  const celebrated = people.filter(p => new Date(today.getFullYear(), p.dob.getMonth(), p.dob.getDate()) < today).length;
  const starCount = people.filter(p => starred[p.id]).length;

  // Confetti once a day when someone's celebrating.
  useEffect(() => {
    if (!todays.length) return;
    const key = today.toDateString();
    try { if (sessionStorage.getItem(CONFETTI_KEY) === key) return; sessionStorage.setItem(CONFETTI_KEY, key); } catch (_) {}
    setBurst(b => b + 1);
  }, [todays.length, today]);

  // ← / → move between months (when not typing).
  useEffect(() => {
    const onKey = (e) => {
      if (wishFor || /input|textarea|select/i.test(e.target.tagName)) return;
      if (e.key === 'ArrowLeft') setMonth(m => (m + 11) % 12);
      if (e.key === 'ArrowRight') setMonth(m => (m + 1) % 12);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [wishFor]);

  const q = search.trim().toLowerCase();
  const list = (q
    ? upcoming.filter(p => `${p.first} ${p.last} ${p.dept} ${p.title}`.toLowerCase().includes(q))
    : [...byMonth[month]].sort((a, b) => (starred[b.id] ? 1 : 0) - (starred[a.id] ? 1 : 0) || a.dob.getDate() - b.dob.getDate()));

  const jumpTo = (p) => {
    setSearch('');
    setMonth(p.dob.getMonth());
    setFlash(p.id);
    setTimeout(() => document.getElementById(`bd-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    setTimeout(() => setFlash(null), 1700);
  };
  const openWish = (p) => setWishFor(p);
  const isMe = (p) => me && String(p.id) === String(me);

  const statusOf = (p) => {
    const n = nextIn(p);
    if (n === 0) return { text: '🎂 Birthday today!', cls: 'bg-[#fdf1d8] text-[#a06a0a]' };
    if (n === 1) return { text: '🎈 Tomorrow', cls: 'bg-[#e8f5ec] text-[#2f8f4e]' };
    if (n <= 7)  return { text: `In ${n} days · ${weekday(nextDate(p))}`, cls: 'bg-[#e8f5ec] text-[#2f8f4e]' };
    if (n <= 31) return { text: `In ${n} days`, cls: 'bg-[#ecebf6] text-[#2a2260]' };
    const passed = new Date(today.getFullYear(), p.dob.getMonth(), p.dob.getDate()) < today;
    return passed ? { text: '✓ Celebrated this year', cls: 'bg-[#f2f2f6] text-[#8a8a98]' } : { text: `In ${n} days`, cls: 'bg-[#f2f2f6] text-[#6b6b7b]' };
  };

  return (
    <Page>
      <Confetti burst={burst} />
      {wishFor && <MessageComposer person={wishFor} eyebrow="Send wishes to" detail={`🎂 ${fmtDay(wishFor.dob)}${wishFor.dept ? ` · ${wishFor.dept}` : ''}`} templates={TEMPLATES} subject="Happy birthday! 🎂" onClose={() => setWishFor(null)} onSent={() => setBurst(b => b + 1)} />}

      <PageHeader title="Birthdays" subtitle="Never miss a chance to make someone's day."
        actions={
          <div className="relative w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Find a person or team…"
              className="h-10 w-full pl-8 pr-8 rounded-xl bg-white border border-[#e6e6ee] text-[13px] outline-none focus:border-[#8b7ad6] focus:ring-4 focus:ring-[#8b7ad6]/15 transition" />
            {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-[#f4f4f8] flex items-center justify-center text-[#9a9aa8]"><X size={13} /></button>}
          </div>
        } />

      {/* ── Hero: person · live countdown · illustration, stats along the base ── */}
      <section className="bd-hero bd-rise">
        <Sparkles size={18} className="bd-spark" style={{ top: 24, left: '38%', '--d': '.3s' }} />
        <Sparkles size={13} className="bd-spark" style={{ top: 120, left: '30%', '--d': '1.2s' }} />
        <Sparkles size={15} className="bd-spark" style={{ top: 26, right: 32, '--d': '2s' }} />

        <div className="relative grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,0.8fr)] items-center gap-8 px-6 md:px-9 pt-7 md:pt-8 pb-7">
          {/* Left — who */}
          {loading ? (
            <div className="flex items-center gap-5 animate-pulse">
              <span className="w-[88px] h-[88px] rounded-full bg-white/15" />
              <div className="space-y-2.5"><div className="h-3 w-28 rounded bg-white/15" /><div className="h-7 w-56 rounded bg-white/20" /><div className="h-3 w-44 rounded bg-white/15" /></div>
            </div>
          ) : todays.length > 0 ? (
            <div className="min-w-0">
              <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.22em] text-[#ffd27a]"><PartyPopper size={14} /> Today we celebrate</p>
              <h2 className="text-[30px] md:text-[36px] font-extrabold mt-2 leading-[1.1]">Happy birthday,<br />{todays.map(p => p.first).join(' & ')}! 🎉</h2>
              <p className="text-[14px] text-white/70 mt-2">A wish takes ten seconds and makes their whole day.</p>
            </div>
          ) : next ? (
            <div className="flex items-center gap-5 min-w-0">
              <span className="bd-halo relative flex-shrink-0">
                <Avatar first={next.first} last={next.last} photo={next.photo} size={88} className="ring-4 ring-[#2a2260]" />
                <span className="bd-cake-badge"><Cake size={15} /></span>
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffd27a]">{isMe(next) ? 'Your birthday is next' : 'Next birthday'}</p>
                <h2 className="text-[28px] md:text-[32px] font-extrabold mt-1 leading-tight truncate">{next.first} {next.last}</h2>
                <p className="text-[13px] text-white/70 mt-1 inline-flex items-center gap-1.5"><CalendarDays size={14} /> {weekday(nextDate(next))}, {fmtDay(next.dob)}</p>
                {(next.title || next.dept) && <p className="text-[12.5px] text-white/50 mt-0.5 truncate">{[next.title, next.dept].filter(Boolean).join(' · ')}</p>}
                <div className="flex flex-wrap gap-2 mt-4">
                  {isMe(next) ? (
                    <span className="bd-glass h-10 px-4 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-2">🥳 Get ready — confetti is booked for your day</span>
                  ) : (
                    <>
                      <button onClick={() => openWish(next)} className="bd-btn-light h-10 px-4 rounded-xl text-[13px] font-semibold inline-flex items-center gap-2"><Gift size={15} /> Plan a wish</button>
                      <button onClick={() => toggleStar(next)} className="bd-glass h-10 px-4 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-2 hover:bg-white/20 transition">
                        <Bell size={14} className={starred[next.id] ? 'fill-[#ffd27a] text-[#ffd27a]' : ''} /> {starred[next.id] ? 'On your list' : 'Remind me'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[.22em] text-[#ffd27a]">Birthdays</p>
              <h2 className="text-[26px] font-extrabold mt-1">The party starts soon</h2>
              <p className="text-[13.5px] text-white/70 mt-1 max-w-md">Once people add their date of birth to their profile, every celebration shows up here. 🎈</p>
            </div>
          )}

          {/* Middle — countdown or today's celebrants */}
          {!loading && (todays.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {todays.slice(0, 3).map(p => (
                <div key={p.id} className="bd-glass rounded-2xl p-2.5 pr-3 flex items-center gap-3 min-w-[260px]">
                  <span className="bd-halo relative"><Avatar first={p.first} last={p.last} photo={p.photo} size={42} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold truncate">{p.first} {p.last}</p>
                    <p className="text-[11px] text-white/60 truncate">{p.dept || p.title || 'Team member'}</p>
                  </div>
                  {isMe(p)
                    ? <span className="text-[12px] font-semibold text-[#ffd27a]">That's you! 🥳</span>
                    : <button onClick={() => openWish(p)} className="bd-btn-light h-9 px-3.5 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-1.5"><Gift size={14} /> Wish</button>}
                </div>
              ))}
            </div>
          ) : next ? <LiveCountdown target={nextDate(next).getTime()} /> : null)}

          {/* Right — illustration */}
          <div className="hidden xl:flex justify-end"><HeroArt /></div>
        </div>

        {/* Stats along the base */}
        <div className="bd-hero-stats grid grid-cols-2 md:grid-cols-4">
          {[
            { icon: CalendarHeart, label: `In ${MONTHS[today.getMonth()]}`, value: byMonth[today.getMonth()]?.length || 0, onClick: () => { setSearch(''); setMonth(today.getMonth()); } },
            { icon: PartyPopper, label: 'Next 30 days', value: in30 },
            { icon: Cake, label: 'Celebrated this year', value: celebrated },
            { icon: Users, label: 'Birthdays on file', value: people.length },
          ].map(s => (
            <button key={s.label} onClick={s.onClick} disabled={!s.onClick} className="bd-hero-stat flex items-center gap-3 px-6 md:px-9 py-4 text-left disabled:cursor-default">
              <span className="w-10 h-10 rounded-xl bd-glass flex items-center justify-center flex-shrink-0 text-[#ffd27a]"><s.icon size={18} /></span>
              <span className="min-w-0">
                <span className="block text-[20px] font-bold leading-none tabular-nums">{loading ? '–' : s.value}</span>
                <span className="block text-[11.5px] text-white/60 mt-1 truncate">{s.label}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* ── Month ribbon ─────────────────────────────────────────────────── */}
      <section className="bd-surface bd-rise p-3 md:p-4" style={{ animationDelay: '200ms' }}>
        <div className="flex items-center gap-2">
          <button onClick={() => setMonth(m => (m + 11) % 12)} aria-label="Previous month" className="w-9 h-9 rounded-xl hover:bg-[#f4f4f8] flex items-center justify-center flex-shrink-0 text-[#4a4a5a]"><ChevronLeft size={18} /></button>
          <div className="flex-1 grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-12 gap-1.5">
            {MONTHS.map((m, i) => {
              const folks = byMonth[i] || [];
              const on = month === i && !q;
              return (
                <button key={m} onClick={() => { setSearch(''); setMonth(i); }} aria-pressed={on}
                  className={`bd-month px-1 pt-3 pb-2.5 flex flex-col items-center gap-1.5 ${on ? 'is-on' : ''} ${i === today.getMonth() && !on ? 'is-now' : ''} ${folks.length ? 'has-folks' : ''}`}>
                  {i === today.getMonth() && <span className="bd-now">Now</span>}
                  {folks.length > 0 && <span className="bd-count">{folks.length}</span>}
                  <span className="bd-month-emoji">{SEASON[i]}</span>
                  <span className={`text-[12.5px] font-semibold ${on ? '' : 'text-[#4a4a5a]'}`}>{m.slice(0, 3)}</span>
                  <span className="h-[22px] flex items-center justify-center">
                    {folks.length > 0 && (
                      <span className="bd-stack flex items-center">
                        {folks.slice(0, 3).map(p => <Avatar key={p.id} first={p.first} last={p.last} photo={p.photo} size={22} />)}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <button onClick={() => setMonth(m => (m + 1) % 12)} aria-label="Next month" className="w-9 h-9 rounded-xl hover:bg-[#f4f4f8] flex items-center justify-center flex-shrink-0 text-[#4a4a5a]"><ChevronRight size={18} /></button>
        </div>
      </section>

      {/* ── Month cards + coming-up timeline ─────────────────────────────── */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-5 items-start">
        <section className="bd-surface bd-rise overflow-hidden" style={{ animationDelay: '260ms' }}>
          <div className="flex items-center gap-3 px-5 py-4 border-b border-[#efeff4]">
            <div className="mr-auto min-w-0">
              <h2 className="text-[16px] font-semibold text-[#17113d]">{q ? `Results for “${search.trim()}”` : `${MONTHS[month]} birthdays`}</h2>
              <p className="text-[12.5px] text-[#8a8a98] mt-0.5">
                {list.length ? `${list.length} ${list.length === 1 ? 'person' : 'people'} to celebrate${q ? '' : ' · starred first'}` : q ? 'No one matches that search' : 'A quiet month — for now'}
              </p>
            </div>
            {!q && <span className="hidden sm:inline-flex text-[11.5px] text-[#9a9aa8] items-center gap-1.5"><kbd className="px-1.5 py-0.5 rounded border border-[#e2e2ea] text-[10px]">←</kbd><kbd className="px-1.5 py-0.5 rounded border border-[#e2e2ea] text-[10px]">→</kbd> to switch months</span>}
          </div>

          {loading ? (
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4">
              {[0, 1, 2].map(i => <div key={i} className="h-[230px] rounded-[20px] bg-[#f4f4f8] animate-pulse" />)}
            </div>
          ) : list.length === 0 ? (
            <div className="text-center py-12 px-6">
              <div className="mx-auto w-fit"><CakeArt /></div>
              <p className="text-[16px] font-semibold text-[#17113d] mt-3">{q ? 'Nobody found' : `No birthdays in ${MONTHS[month]}`}</p>
              <p className="text-[13px] text-[#8a8a98] mt-1 max-w-sm mx-auto">
                {q ? 'Try a first name, last name or department.' : next ? <>The next celebration is <b className="text-[#2a2260]">{next.first}'s</b> on {fmtDay(next.dob)} — {nextIn(next)} day{nextIn(next) === 1 ? '' : 's'} away.</> : 'Pick another month above.'}
              </p>
              {!q && next && (
                <button onClick={() => jumpTo(next)} className="bd-wish-btn mt-5 h-10 px-5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-2">
                  <CalendarDays size={15} /> Take me to {MONTHS[next.dob.getMonth()]}
                </button>
              )}
            </div>
          ) : (
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4">
              {list.map((p, idx) => {
                const st = statusOf(p);
                const today0 = nextIn(p) === 0;
                const [c1, c2] = bandOf(`${p.first}${p.last}`);
                return (
                  <div id={`bd-${p.id}`} key={p.id} className={`bd-card bd-rise ${today0 ? 'is-today' : ''} ${flash === p.id ? 'is-flash' : ''}`} style={{ animationDelay: `${Math.min(idx, 8) * 50}ms` }}>
                    <div className="bd-band" style={{ '--c1': c1, '--c2': c2 }}>
                      <span className="bd-date">
                        <span className="text-[17px] font-bold leading-none">{p.dob.getDate()}</span>
                        <span className="text-[9.5px] font-bold uppercase text-[#8a8a98] mt-0.5">{MONTHS[p.dob.getMonth()].slice(0, 3)}</span>
                      </span>
                      <button onClick={() => toggleStar(p)} title={starred[p.id] ? 'Remove from my list' : 'Keep on my list'} aria-pressed={!!starred[p.id]} className={`bd-star ${starred[p.id] ? 'is-on' : ''}`}>
                        <Star size={16} className={starred[p.id] ? 'text-[#e3a21a] fill-[#e3a21a]' : 'text-[#9a9aa8]'} />
                      </button>
                    </div>
                    <div className="px-4 pb-4 -mt-9 text-center">
                      <Avatar first={p.first} last={p.last} photo={p.photo} size={72} className="mx-auto ring-[5px] ring-white shadow-[0_12px_22px_-12px_rgba(23,17,61,.55)]" />
                      <p className="text-[15px] font-semibold text-[#17113d] mt-2.5 truncate">{p.first} {p.last}{isMe(p) ? ' (you)' : ''}</p>
                      <p className="text-[12px] text-[#8a8a98] truncate">{[p.title, p.dept].filter(Boolean).join(' · ') || 'Team member'}</p>
                      <span className={`bd-chip mt-2.5 ${st.cls}`}>{st.text}</span>
                      {isMe(p) ? (
                        <p className="mt-3 h-10 flex items-center justify-center text-[12.5px] font-semibold text-[#6b4ba8]">It's your day to be celebrated 🥳</p>
                      ) : (
                        <div className="mt-3 flex gap-2">
                          <button onClick={() => openWish(p)} className={`flex-1 h-10 rounded-xl text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 ${today0 ? 'bd-wish-btn' : 'bd-ghost-btn'}`}>
                            <Gift size={14} /> {today0 ? 'Wish now' : 'Send wishes'}
                          </button>
                          <button onClick={() => navigate(`/chat?user=${p.id}`)} title={`Message ${p.first}`} aria-label={`Message ${p.first}`} className="bd-ghost-btn w-10 h-10 rounded-xl inline-flex items-center justify-center"><MessageCircle size={15} /></button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Coming up */}
        <aside className="bd-surface bd-rise overflow-hidden" style={{ animationDelay: '320ms' }}>
          <div className="px-5 py-4 border-b border-[#efeff4] flex items-center gap-2">
            <PartyPopper size={16} className="text-[#e3a21a]" />
            <h2 className="text-[15px] font-semibold text-[#17113d] mr-auto">Coming up</h2>
            {upcoming.length > 0 && <span className="text-[11.5px] text-[#9a9aa8]">{Math.min(6, upcoming.length)} upcoming</span>}
          </div>
          {loading ? (
            <div className="p-4 space-y-3">{[0, 1, 2].map(i => <div key={i} className="h-12 rounded-xl bg-[#f4f4f8] animate-pulse" />)}</div>
          ) : upcoming.length === 0 ? (
            <p className="p-6 text-center text-[12.5px] text-[#8a8a98]">Nothing on the calendar yet.</p>
          ) : (
            <div className="bd-timeline p-2">
              {upcoming.slice(0, 6).map(p => {
                const n = nextIn(p);
                const d = nextDate(p);
                const [bg, fg] = tintOf(`${p.first} ${p.last}`);
                return (
                  <button key={p.id} onClick={() => jumpTo(p)} className="bd-tl-row w-full flex items-center gap-3 p-2.5 text-left">
                    <span className="relative z-[1] w-[34px] h-[38px] rounded-xl flex flex-col items-center justify-center flex-shrink-0" style={{ background: bg, color: fg }}>
                      <span className="text-[13px] font-bold leading-none">{d.getDate()}</span>
                      <span className="text-[8.5px] font-bold uppercase mt-0.5">{MONTHS[d.getMonth()].slice(0, 3)}</span>
                    </span>
                    <Avatar first={p.first} last={p.last} photo={p.photo} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold text-[#17113d] truncate">{p.first} {p.last}{isMe(p) ? ' (you)' : ''}</span>
                      <span className="block text-[11.5px] text-[#8a8a98] truncate">{weekday(d)}</span>
                    </span>
                    <span className={`bd-chip !h-6 !px-2 !text-[10.5px] ${n === 0 ? 'bg-[#fdf1d8] text-[#a06a0a]' : n <= 7 ? 'bg-[#e8f5ec] text-[#2f8f4e]' : 'bg-[#f2f2f6] text-[#6b6b7b]'}`}>
                      {n === 0 ? 'Today' : n === 1 ? 'Tmrw' : `${n}d`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="px-5 py-3 border-t border-[#efeff4] text-[11.5px] text-[#9a9aa8] flex items-center gap-1.5">
            <Star size={12} className="text-[#e3a21a] fill-[#e3a21a]" /> {starCount ? `${starCount} on your list` : 'Star someone to keep them at the top'}
          </div>
        </aside>
      </div>
    </Page>
  );
}
