import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, FileText, Briefcase, Calendar, Square, PlayCircle, Hourglass, ArrowRight, Plus, Sparkles, TrendingUp } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import './timetracker.css';

const todayStr = () => new Date().toLocaleDateString('en-CA');
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const fmtShort = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const fmtHrs = (h) => `${(Number(h) || 0).toFixed(1)}h`;

const SHEET_STATUS = {
  draft:     { label: 'Draft',     bg: '#f1f1f5', fg: '#6b6b7b' },
  submitted: { label: 'Submitted', bg: '#fdf4e3', fg: '#a06a0a' },
  approved:  { label: 'Approved',  bg: '#e8f5ec', fg: '#2f8f4e' },
  rejected:  { label: 'Rejected',  bg: '#fdecec', fg: '#c43b3b' },
};

export default function TimeTrackerLanding() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canSeeTeam = ['admin', 'director', 'hr_admin', 'manager'].includes(user?.role);
  const [running, setRunning] = useState(undefined);   // undefined = loading, null = none, object = live
  const [elapsed, setElapsed] = useState(0);
  const [stopping, setStopping] = useState(false);
  const [week, setWeek] = useState(null);               // 7 real {date,total_hours} rows, this week
  const [recent, setRecent] = useState(null);           // real recent time_logs
  const [sheets, setSheets] = useState(null);           // real timesheets
  const [projects, setProjects] = useState(null);       // real projects (active)

  const load = () => {
    api.get('/time-logs/running').then(r => setRunning(r.data.data || null)).catch(() => setRunning(null));

    const now = new Date();
    const sun = new Date(now); sun.setDate(now.getDate() - now.getDay());
    const sat = new Date(sun); sat.setDate(sun.getDate() + 6);
    const from = sun.toLocaleDateString('en-CA'), to = sat.toLocaleDateString('en-CA');
    // Logged hours (time logs) next to hours actually attended, per day.
    Promise.all([
      api.get(`/time-logs/daily-summary?from=${from}&to=${to}`),
      api.get(`/project-hours/my?from=${from}&to=${to}`).catch(() => ({ data: { data: [] } })),
    ]).then(([r, a]) => {
      const byDate = Object.fromEntries((r.data.data || []).map(d => [d.date, Number(d.total_hours) || 0]));
      const att = Object.fromEntries((a.data.data || []).map(d => [d.date, d]));
      setWeek(Array.from({ length: 7 }, (_, i) => { const d = new Date(sun); d.setDate(sun.getDate() + i); const ds = d.toLocaleDateString('en-CA');
        return { date: ds, hours: byDate[ds] || 0, attended: att[ds]?.attended || 0, flag: att[ds]?.flag || null, isToday: ds === todayStr(), isFuture: d > now }; }));
    }).catch(() => setWeek([]));

    api.get('/time-logs', { params: { from, to } }).then(r => setRecent((r.data.data || []).slice(0, 5))).catch(() => setRecent([]));
    api.get('/timesheets/my').then(r => setSheets((r.data.data || []).slice(0, 4))).catch(() => setSheets([]));
    api.get('/projects', { params: { status: 'active', limit: 4 } }).then(r => setProjects(r.data.data || [])).catch(() => setProjects([]));
  };
  useEffect(load, []);

  useEffect(() => {
    if (!running?.startTime) return undefined;
    const tick = () => setElapsed(Math.max(0, (Date.now() - new Date(running.startTime).getTime()) / 1000));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [running?.startTime]);

  const stopTimer = async () => {
    if (!running) return;
    setStopping(true);
    try {
      const r = await api.post(`/time-logs/stop/${running._id}`); toast.success('Timer stopped'); setRunning(null); load();
      if (r.data.warning) toast(r.data.warning, { icon: '⚠️', duration: 7000 });
    }
    catch (err) { toast.error(err.response?.data?.message || 'Could not stop the timer'); }
    finally { setStopping(false); }
  };

  const fmtElapsed = (s) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const weekTotal = week ? week.reduce((s, d) => s + d.hours, 0) : 0;
  const maxH = week ? Math.max(1, ...week.map(d => d.hours)) : 1;
  const submitted = (sheets || []).filter(s => s.status === 'submitted').length;

  return (
    <div className="tt-page">
      {/* ── Hero ── */}
      <section className="tt-hero">
        <div className="tt-hero-l">
          <span className="tt-eyebrow"><Sparkles size={12} /> Time Tracker</span>
          <h1>{running ? <>A timer is <em>running</em></> : weekTotal > 0 ? <>{fmtHrs(weekTotal)} logged <em>this week</em></> : <>Let’s get your week <em>started</em></>}</h1>
          <p>{running ? `Tracking time on ${running.project?.name || 'a project'}${running.job?.name ? ` · ${running.job.name}` : ''}` : 'Track time against a project, submit a weekly timesheet, and see what’s active — all in one place.'}</p>
        </div>
        <div className="tt-hero-orbit" aria-hidden="true">
          <span className="tt-orb tt-orb-1"><Clock size={18} /></span>
          <span className="tt-orb tt-orb-2"><FileText size={16} /></span>
          <span className="tt-orb tt-orb-3"><Briefcase size={16} /></span>
        </div>
        <div className="tt-dial">
          <svg viewBox="0 0 120 120" className={running ? 'is-live' : ''}>
            <circle cx="60" cy="60" r="52" className="tt-dial-bg" />
            {running && <circle cx="60" cy="60" r="52" className="tt-dial-fg" style={{ strokeDashoffset: 326.7 - (326.7 * ((elapsed % 3600) / 3600)) }} />}
          </svg>
          <div className="tt-dial-in">
            <b>{running ? fmtElapsed(elapsed) : '00:00:00'}</b>
            <small>{running ? 'elapsed' : 'idle'}</small>
          </div>
        </div>
        <button type="button" onClick={running ? stopTimer : () => navigate('/time-tracker/timelogs')} disabled={stopping} className={`tt-cta ${running ? 'is-stop' : ''}`}>
          {stopping ? <span className="tt-spin" /> : running ? <Square size={15} /> : <PlayCircle size={15} />}
          {running ? 'Stop timer' : 'Log time'}
        </button>
      </section>

      {/* ── Body: asymmetric workspace, not a menu ── */}
      <div className="tt-body">
        <div className="tt-main">
          {/* This week, as real bars */}
          <section className="tt-card">
            <header className="tt-card-h">
              <span className="tt-card-ico tt-ico-blue"><TrendingUp size={14} /></span>
              <h2>This week</h2>
              <span className="tt-card-h-sub">{fmtHrs(weekTotal)} total</span>
              {canSeeTeam && <button className="tt-link" style={{ marginLeft: 'auto' }} onClick={() => navigate('/time-tracker/project-hours')}>Team project hours <ArrowRight size={12} /></button>}
            </header>
            {week === null ? <div className="tt-sk" style={{ height: 140 }} /> : (
              <div className="tt-bars-wrap">
                <div className="tt-goal"><i /><small>8h / day</small></div>
                <div className="tt-bars">
                  {week.map((d, i) => (
                    <div key={d.date} className={`tt-bar-col ${d.isToday ? 'is-today' : ''} ${d.isFuture ? 'is-future' : ''}`} style={{ '--i': i }}>
                      <span className="tt-bar-track">
                        {d.hours > 0 && <span className="tt-bar-fill" style={{ height: `${Math.max(6, (d.hours / maxH) * 100)}%` }} />}
                      </span>
                      <small>{DOW[new Date(d.date + 'T00:00:00').getDay()]}</small>
                      <b>{d.hours > 0 ? d.hours.toFixed(1) : '—'}</b>
                      <span className={`tt-att ${d.flag ? 'is-flag' : ''}`} title={d.flag || (d.attended > 0 ? `${d.attended}h attended` : 'No attendance')}>{d.attended > 0 ? `in ${d.attended.toFixed(1)}h` : ''}</span>
                    </div>
                  ))}
                </div>
                {weekTotal === 0 && (
                  <div className="tt-bars-overlay">
                    <span className="tt-float-ico"><Hourglass size={22} /></span>
                    <b>A fresh week, ready to fill in</b>
                    <small>Log time against a project and watch these bars grow.</small>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Real recent entries, or a real empty state */}
          <section className="tt-card">
            <header className="tt-card-h">
              <span className="tt-card-ico tt-ico-green"><FileText size={14} /></span>
              <h2>Recent entries</h2>
              <button className="tt-link" onClick={() => navigate('/time-tracker/timelogs')}>View all <ArrowRight size={12} /></button>
            </header>
            {recent === null ? <div className="tt-sk" style={{ height: 90 }} /> : recent.length === 0 ? (
              <div className="tt-empty">
                <span className="tt-float-ico tt-float-ico-lg"><Hourglass size={26} /></span>
                <b>Nothing logged yet</b>
                <p>Time you log against a project will show up here, day by day.</p>
                <button onClick={() => navigate('/time-tracker/timelogs')}><Plus size={13} /> Log your first entry</button>
              </div>
            ) : (
              <ul className="tt-rows">
                {recent.map((r, i) => (
                  <li key={r._id} style={{ '--i': i }}>
                    <span className="tt-row-date"><small>{fmtShort(r.date)}</small></span>
                    <span className="min-w-0 flex-1">
                      <b>{r.project?.name || 'No project'}{r.job?.name ? ` · ${r.job.name}` : ''}</b>
                      <small>{r.description || 'No description'}</small>
                    </span>
                    <span className="tt-row-hrs">{fmtHrs(r.hours)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="tt-side">
          {/* Real timesheets */}
          <section className="tt-card">
            <header className="tt-card-h">
              <span className="tt-card-ico tt-ico-amber"><FileText size={14} /></span>
              <h2>Timesheets</h2>
              {submitted > 0 && <span className="tt-pill" style={SHEET_STATUS.submitted && { background: SHEET_STATUS.submitted.bg, color: SHEET_STATUS.submitted.fg }}>{submitted} awaiting approval</span>}
            </header>
            {sheets === null ? <div className="tt-sk" style={{ height: 70 }} /> : sheets.length === 0 ? (
              <div className="tt-empty tt-empty-sm">
                <span className="tt-float-ico"><FileText size={16} /></span>
                <b>No timesheets yet</b>
                <p>Submit your first week once you’ve logged some time.</p>
              </div>
            ) : (
              <ul className="tt-rows tt-rows-sm">
                {sheets.map((s, i) => {
                  const st = SHEET_STATUS[s.status] || SHEET_STATUS.draft;
                  return (
                    <li key={s._id} style={{ '--i': i }} onClick={() => navigate('/time-tracker/timesheets')} className="tt-clickable">
                      <span className="min-w-0 flex-1">
                        <b>{fmtShort(s.weekStartDate)} – {fmtShort(s.weekEndDate)}</b>
                        <small>{fmtHrs(s.totalHours)}</small>
                      </span>
                      <span className="tt-tag" style={{ background: st.bg, color: st.fg }}>{st.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <button className="tt-link tt-link-foot" onClick={() => navigate('/time-tracker/timesheets')}>Open Timesheets <ArrowRight size={12} /></button>
          </section>

          {/* Real projects, honest empty state */}
          <section className="tt-card">
            <header className="tt-card-h">
              <span className="tt-card-ico tt-ico-purple"><Briefcase size={14} /></span>
              <h2>Active projects</h2>
            </header>
            {projects === null ? <div className="tt-sk" style={{ height: 60 }} /> : projects.length === 0 ? (
              <div className="tt-empty tt-empty-sm">
                <span className="tt-float-ico"><Briefcase size={16} /></span>
                <b>No projects yet</b>
                <p>Once a project is set up, you’ll be able to log time against it.</p>
              </div>
            ) : (
              <ul className="tt-rows tt-rows-sm">
                {projects.map((p, i) => (
                  <li key={p._id} style={{ '--i': i }} onClick={() => navigate('/time-tracker/projects')} className="tt-clickable">
                    <span className="tt-dot" />
                    <span className="min-w-0 flex-1"><b>{p.name}</b><small>{p.taskCount || 0} task{p.taskCount === 1 ? '' : 's'}</small></span>
                  </li>
                ))}
              </ul>
            )}
            <button className="tt-link tt-link-foot" onClick={() => navigate('/time-tracker/projects')}>Open Projects <ArrowRight size={12} /></button>
          </section>

          {/* Job Schedule — genuinely not built yet, so it stays small and honest */}
          <button className="tt-stub" onClick={() => navigate('/time-tracker/schedule')}>
            <Calendar size={14} /> Job Schedule <em>Preview</em>
          </button>
        </aside>
      </div>
    </div>
  );
}
