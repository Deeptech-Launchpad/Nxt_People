import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Cake, Search, Mail, MessageCircle, UserPlus, Crown, ArrowDown, PartyPopper, Sun, Sparkles, X } from 'lucide-react';
import api from '../utils/api';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { tintOf } from '../components/page/Kit';
import { holidayInfo } from '../components/HolidayArt';
import { useFormat, formatInstantTime } from '../utils/datetime';
import CountUp from '../components/home/CountUp';
import './team/teamspace.css';

/* My Team — the people you actually work with: your manager, everyone who
 * shares that manager, and your own reports, with who is in right now.
 * The department roster is one tab away. Everything is live data. */

const STATUS = {
  in:      { label: 'In now',          color: '#2f9e5b' },
  yet:     { label: 'Not in yet',      color: '#e3a21a' },
  leave:   { label: 'On leave',        color: '#7a5fd3' },
  out:     { label: 'Checked out',     color: '#a3a2b5' },
};
const statusOf = (p) => (p.checkIn && !p.checkOut ? 'in' : p.checkOut ? 'out' : p.onLeave ? 'leave' : 'yet');
const nameOf = (p) => `${p.firstName || ''} ${p.lastName || ''}`.trim();

function Face({ p, size = 44, ring }) {
  const [bg, fg] = tintOf(nameOf(p));
  const [err, setErr] = useState(false);
  const ini = nameOf(p).split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span className={`ts-face ${ring ? 'has-ring' : ''}`} style={{ width: size, height: size, '--ring': ring, background: bg, color: fg, fontSize: size * 0.36 }}>
      {p.photoUrl && !err ? <img src={p.photoUrl} alt="" onError={() => setErr(true)} /> : ini || '?'}
    </span>
  );
}

export default function TeamSpace() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { timeFormat } = useFormat();
  const [data, setData] = useState(null);
  const [dept, setDept] = useState([]);
  const [hols, setHols] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState('circle');   // circle | dept
  const [filter, setFilter] = useState('all'); // all | in | yet | leave | out

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    api.get('/team/space')
      .then(r => {
        const d = r.data.data; setData(d);
        const dn = d?.department || user?.department;
        if (dn) api.get(`/org/directory?scope=team&department=${encodeURIComponent(dn)}`).then(m => setDept(m.data.data || [])).catch(() => setDept([]));
      })
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load your team'))
      .finally(() => setLoading(false));
    api.get(`/holidays?year=${new Date().getFullYear()}`).then(r => setHols(r.data.data || [])).catch(() => {});
  }, [user?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const circle = data?.circle || [];
  const manager = circle.find(p => p.rel === 'manager');
  const reports = circle.filter(p => p.rel === 'report');
  const peers = circle.filter(p => p.rel === 'peer');
  const counts = useMemo(() => circle.reduce((m, p) => { m[statusOf(p)]++; return m; }, { in: 0, yet: 0, leave: 0, out: 0 }), [circle]);
  const total = circle.length || 1;

  const deptName = data?.department || user?.department || 'Your team';
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const nextHol = hols.filter(h => h.type !== 'working_day').map(h => ({ ...h, d: new Date(String(h.date).slice(0, 10) + 'T00:00:00') }))
    .filter(h => h.d >= today0).sort((a, b) => a.d - b.d)[0];
  const holAway = nextHol ? Math.round((nextHol.d - today0) / 864e5) : 0;
  const holInfo = nextHol ? holidayInfo(nextHol.name) : null;

  const celebrate = [
    ...circle.filter(p => p.birthdayIn != null && p.birthdayIn <= 30).sort((a, b) => a.birthdayIn - b.birthdayIn)
      .map(p => ({ p, kind: 'bday', when: p.birthdayIn === 0 ? 'Today! 🎂' : p.birthdayIn === 1 ? 'Tomorrow' : `in ${p.birthdayIn} days` })),
    ...(data?.newHires || []).map(p => ({ p, kind: 'new', when: 'Joined recently' })),
  ].slice(0, 5);

  const list = (tab === 'circle' ? circle : dept.map(m => ({ ...m, id: m._id || m.id, rel: 'dept' })))
    .filter(p => tab !== 'circle' || filter === 'all' || statusOf(p) === filter)
    .filter(p => `${nameOf(p)} ${p.designation || ''}`.toLowerCase().includes(q.trim().toLowerCase()));

  const line = (p) => {
    const st = statusOf(p);
    if (st === 'in') return `In since ${formatInstantTime(p.checkIn, timeFormat)}`;
    if (st === 'out') return `Left at ${formatInstantTime(p.checkOut, timeFormat)}`;
    return STATUS[st].label;
  };

  return (
    <div className="ts-page">
      {/* ── Hero ── */}
      <section className="ts-hero">
        <div className="ts-hero-art" aria-hidden><i /><i /><i /></div>
        <div className="ts-hero-l">
          <span className="ts-eyebrow"><Users size={13} /> My team · {deptName}</span>
          <h1>{hello}, {user?.firstName || 'there'} 👋</h1>
          <p className="ts-sub">
            {loading ? 'Loading your team…' : circle.length
              ? <>You work with <b>{circle.length}</b> people{manager ? <> · reporting to <b>{nameOf(manager)}</b></> : ''}{reports.length ? <> · <b>{reports.length}</b> report to you</> : ''}</>
              : 'Your team will show here once a reporting manager is set.'}
          </p>
          <div className="ts-stack">
            {circle.slice(0, 8).map((p, i) => (
              <span key={p.id} style={{ '--i': i }} title={nameOf(p)}><Face p={p} size={36} ring={STATUS[statusOf(p)].color} /></span>
            ))}
            {circle.length > 8 && <span className="ts-more" style={{ '--i': 8 }}>+{circle.length - 8}</span>}
          </div>
        </div>
        <div className="ts-today">
          <p className="ts-today-h">Right now</p>
          <p className="ts-today-big"><b><CountUp value={counts.in} /></b><span>of {circle.length} in</span></p>
          <div className="ts-bar">
            {['in', 'yet', 'leave', 'out'].map((k, i) => counts[k] > 0 && (
              <i key={k} style={{ flexGrow: counts[k], background: STATUS[k].color, '--i': i }} title={`${STATUS[k].label}: ${counts[k]}`} />
            ))}
            {!circle.length && <i style={{ flexGrow: 1, background: 'rgba(255,255,255,.15)' }} />}
          </div>
          <div className="ts-legend">
            {['in', 'yet', 'leave', 'out'].map(k => (
              <button key={k} onClick={() => { setTab('circle'); setFilter(f => f === k ? 'all' : k); }} className={filter === k ? 'is-on' : ''}>
                <i style={{ background: STATUS[k].color }} />{STATUS[k].label}<b>{counts[k]}</b>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ── Row: reporting line · next holiday · celebrate ── */}
      <div className="ts-row">
        <section className="ts-card ts-line">
          <p className="ts-h">Reporting line</p>
          {manager ? (
            <button className="ts-node is-mgr" onClick={() => navigate(`/employees/${manager.id}`)}>
              <Face p={manager} size={40} ring={STATUS[statusOf(manager)].color} />
              <span className="min-w-0 flex-1"><b>{nameOf(manager)}</b><small>{manager.designation || 'Manager'}</small></span>
              <Crown size={14} className="ts-crown" />
            </button>
          ) : <p className="ts-none">No reporting manager set.</p>}
          <span className="ts-arrow"><ArrowDown size={13} /></span>
          <div className="ts-node is-me">
            <Face p={{ firstName: user?.firstName, lastName: user?.lastName, photoUrl: user?.photoUrl }} size={40} />
            <span className="min-w-0 flex-1"><b>You</b><small>{user?.designation || deptName}</small></span>
            <em>{peers.length} peer{peers.length === 1 ? '' : 's'}</em>
          </div>
          {reports.length > 0 && (
            <>
              <span className="ts-arrow"><ArrowDown size={13} /></span>
              <div className="ts-reports">
                {reports.slice(0, 6).map(p => <Face key={p.id} p={p} size={30} ring={STATUS[statusOf(p)].color} />)}
                <small>{reports.length} report{reports.length === 1 ? 's' : ''} to you</small>
              </div>
            </>
          )}
        </section>

        {nextHol ? (
          <section className="ts-card ts-hol" onClick={() => navigate('/leave-tracker/holidays')} role="button">
            {holInfo.photo && <img src={`/holidays/${holInfo.photo}.jpg`} alt="" className="ts-hol-img" style={{ objectPosition: holInfo.pos || 'center' }} />}
            <span className="ts-hol-shade" />
            <span className="ts-hol-chip"><PartyPopper size={12} /> Next team holiday</span>
            <div className="ts-hol-body">
              <div className="min-w-0">
                <b>{nextHol.name}</b>
                <small>{nextHol.d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}{[1, 5].includes(nextHol.d.getDay()) && <span className="ts-long"><Sun size={10} /> Long weekend</span>}</small>
              </div>
              <span className="ts-hol-count"><b>{holAway === 0 ? '🎉' : <CountUp value={holAway} />}</b><small>{holAway === 0 ? 'today' : holAway === 1 ? 'day' : 'days'}</small></span>
            </div>
          </section>
        ) : <section className="ts-card ts-hol ts-hol-empty"><PartyPopper size={20} /><p>No more holidays this year.</p></section>}

        <section className="ts-card ts-cele">
          <p className="ts-h"><Sparkles size={13} /> Worth celebrating</p>
          {celebrate.length === 0 ? (
            <div className="ts-cele-empty"><span><Cake size={20} /></span><p>No birthdays in the next 30 days and no new joiners.</p></div>
          ) : celebrate.map(({ p, kind, when }, i) => (
            <div key={`${kind}-${p.id}`} className="ts-cele-row" style={{ '--i': i }}>
              <Face p={p} size={34} />
              <span className="min-w-0 flex-1"><b>{nameOf(p)}</b><small>{kind === 'bday' ? 'Birthday' : p.designation || 'New joiner'}</small></span>
              <em className={kind === 'bday' ? (p.birthdayIn === 0 ? 'is-today' : '') : 'is-new'}>{kind === 'bday' ? <Cake size={11} /> : <UserPlus size={11} />}{when}</em>
            </div>
          ))}
        </section>
      </div>

      {/* ── People ── */}
      <section className="ts-card ts-people">
        <div className="ts-people-head">
          <div className="ts-tabs">
            <button onClick={() => setTab('circle')} className={tab === 'circle' ? 'is-on' : ''}>My circle <span>{circle.length}</span></button>
            <button onClick={() => { setTab('dept'); setFilter('all'); }} className={tab === 'dept' ? 'is-on' : ''}>{deptName} <span>{dept.length}</span></button>
          </div>
          {tab === 'circle' && filter !== 'all' && (
            <span className="ts-ftag" style={{ '--c': STATUS[filter].color }}>{STATUS[filter].label}<button onClick={() => setFilter('all')} aria-label="Clear filter"><X size={11} /></button></span>
          )}
          <label className="ts-search"><Search size={14} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a teammate…" /></label>
        </div>
        {loading ? (
          <div className="ts-grid">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="ts-sk" />)}</div>
        ) : list.length === 0 ? (
          <div className="ts-empty"><Users size={22} /><p>{q ? 'No one matches that name.' : 'No one to show here yet.'}</p></div>
        ) : (
          <div className="ts-grid">
            {list.map((p, i) => {
              const st = tab === 'circle' ? statusOf(p) : null;
              const S = st ? STATUS[st] : null;
              return (
                <div key={p.id} className="ts-person" style={{ '--i': Math.min(i, 18), '--c': S?.color || '#d9d8e6' }}>
                  <button className="ts-person-top" onClick={() => navigate(`/employees/${p.id}`)}>
                    <Face p={p} size={48} ring={S?.color} />
                    {st === 'in' && <span className="ts-live" />}
                    <span className="min-w-0 flex-1 text-left">
                      <b>{nameOf(p)}</b>
                      <small>{p.designation || '—'}</small>
                      {S && <span className="ts-st"><i />{line(p)}</span>}
                    </span>
                    {p.rel === 'manager' && <em className="ts-rel"><Crown size={10} /> Manager</em>}
                    {p.rel === 'report' && <em className="ts-rel is-rep">Reports to you</em>}
                  </button>
                  <div className="ts-acts">
                    <button onClick={() => navigate(`/chat?user=${p.id}`)} className="is-primary"><MessageCircle size={13} /> Message</button>
                    {p.email ? <a href={`mailto:${p.email}`} title={p.email} aria-label="Email"><Mail size={13} /></a> : <span className="is-off"><Mail size={13} /></span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
