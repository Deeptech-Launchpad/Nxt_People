import React, { useEffect, useState } from 'react';
import './leavePass.css';
import api from '../../utils/api';

/* Smart touches for Apply Leave — all from data the server already gives.
 *
 *   • a longer break: weekends and holidays either side of the leave join it
 *     ("Joins with Pongal — a 5-day break"), from GET /leaves/day-breakdown
 *     run a week either side of the chosen dates
 *   • team overlap: who in your department is also away, from
 *     GET /leaves/team-availability (names and photos only — never a type,
 *     reason or status; that endpoint is deliberately narrow)
 *
 * Shown twice: as tips in the form while dates are being chosen (so they help
 * the decision), and on the boarding pass as a mini calendar of the break. */

const ymd = (d) => d.toLocaleDateString('en-CA');
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
const span = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 864e5) + 1;
const short = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const MAX_STRIP = 14;

function build(from, to, breakdown, team) {
  const map = {};
  (breakdown?.days || []).forEach(d => { map[d.date] = d; });
  const off = (k) => !!map[k] && map[k].kind !== 'working';

  // walk outwards over non-working days to find the whole break
  let start = from; let end = to;
  if (breakdown) {
    while (off(addDays(start, -1))) start = addDays(start, -1);
    while (off(addDays(end, 1))) end = addDays(end, 1);
  }
  const own = span(from, to);
  const total = span(start, end);
  const holidays = [];
  for (let k = start; k <= end; k = addDays(k, 1)) {
    const d = map[k];
    if (d?.kind === 'holiday' && d.label && !holidays.includes(d.label)) holidays.push(d.label);
  }
  const usesLeave = Object.values(map).some(d => d.date >= from && d.date <= to && d.kind === 'working');
  const longer = breakdown && usesLeave && total > own ? { start, end, days: total, holidays } : null;

  // the calendar strip: the whole break when it is short enough, else just the leave
  const [s, e] = longer && total <= MAX_STRIP ? [start, end] : [from, to];
  const away = {};
  (team?.days || []).forEach(d => { away[d.date] = d.away; });
  const cells = span(s, e) <= MAX_STRIP ? Array.from({ length: span(s, e) }, (_, i) => {
    const k = addDays(s, i);
    const d = map[k];
    const dt = new Date(`${k}T00:00:00`);
    return {
      date: k, day: dt.getDate(), wd: dt.toLocaleDateString('en-GB', { weekday: 'narrow' }),
      kind: d ? d.kind : 'working', label: d?.label || null,
      leave: k >= from && k <= to && (!d || d.kind === 'working'),
      away: away[k] || 0,
    };
  }) : [];

  // teammates away on any of the leave days, each once
  const people = [];
  (team?.days || []).forEach(d => d.people.forEach(p => {
    const hit = people.find(x => x._id === p._id);
    if (hit) hit.dates.push(d.date); else people.push({ ...p, dates: [d.date] });
  }));

  return {
    longer,
    cells,
    team: team && team.teamSize > 0 ? { size: team.teamSize, people } : null,
  };
}

/** Insights for a leave from..to. Debounced; null while loading or not applicable. */
export function useLeaveInsights(from, to, enabled) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!enabled || !from || !to || to < from || span(from, to) > 62) { setData(null); return undefined; }
    let cancelled = false;
    const t = setTimeout(async () => {
      const [bd, team] = await Promise.all([
        api.get('/leaves/day-breakdown', { params: { startDate: addDays(from, -7), endDate: addDays(to, 7) } })
          .then(r => r.data.data).catch(() => null),
        api.get('/leaves/team-availability', { params: { from, to } })
          .then(r => r.data.data).catch(() => null),
      ]);
      if (!cancelled) setData(build(from, to, bd, team));
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [from, to, enabled]);
  return data;
}

const names = (people) => {
  const n = people.map(p => p.firstName).filter(Boolean);
  return n.length <= 2 ? n.join(' and ') : `${n.slice(0, 2).join(', ')} and ${n.length - 2} more`;
};

/** One-line tips, for the form and for the pass. */
export function insightTips(ins) {
  if (!ins) return [];
  const tips = [];
  if (ins.longer) {
    const h = ins.longer.holidays;
    tips.push({
      key: 'break', tone: 'good', icon: h.length ? '🎉' : '🌿',
      text: h.length
        ? <>Joins with <b>{h.join(' & ')}</b> — that’s a <b>{ins.longer.days}-day break</b>!</>
        : <>Joins the weekend — that’s a <b>{ins.longer.days}-day break</b>!</>,
    });
  }
  if (ins.team) {
    const p = ins.team.people;
    tips.push(p.length
      ? { key: 'team', tone: 'heads', icon: '👥', people: p,
          text: <>Heads up: <b>{names(p)}</b> {p.length === 1 ? 'is' : 'are'} also off{p.length === 1 && p[0].dates.length === 1 ? <> on {short(p[0].dates[0])}</> : ''}</> }
      : { key: 'team', tone: 'good', icon: '✓', text: <>No one else from your team is off — <b>great timing</b></> });
  }
  return tips;
}

const ini = (p) => `${p.firstName?.[0] || ''}${p.lastName?.[0] || ''}`.toUpperCase();

/** Tips under the dates in the form. */
export function LeaveInsights({ ins }) {
  const tips = insightTips(ins);
  if (!tips.length) return null;
  return (
    <div className="li-tips">
      {tips.map((t, i) => (
        <p key={t.key} className={`li-tip is-${t.tone}`} style={{ '--i': i }}>
          <span className="li-ico" aria-hidden="true">{t.icon}</span>
          <span className="min-w-0">{t.text}</span>
          {t.people && (
            <span className="li-faces" aria-hidden="true">
              {t.people.slice(0, 3).map(p => p.photoUrl
                ? <img key={p._id} src={p.photoUrl} alt="" />
                : <i key={p._id}>{ini(p)}</i>)}
            </span>
          )}
        </p>
      ))}
    </div>
  );
}

/** The break as a mini calendar on the pass; a ticket flies in and the days light up. */
export function BreakStrip({ ins }) {
  if (!ins?.cells?.length || ins.cells.length < 2) return null;
  return (
    <div className="li-strip-wrap">
      <span className="li-ticket" aria-hidden="true" />
      <p className="li-strip-h">{ins.longer ? `Your ${ins.longer.days}-day break` : 'On your calendar'}</p>
      <div className="li-strip" style={{ gridTemplateColumns: `repeat(${ins.cells.length}, minmax(0, 1fr))` }}>
        {ins.cells.map((c, i) => (
          <span key={c.date} style={{ '--i': i }}
            className={`li-cell ${c.leave ? 'is-leave' : c.kind === 'holiday' ? 'is-hol' : c.kind === 'weekend' ? 'is-off' : 'is-work'}`}
            title={`${short(c.date)} · ${c.leave ? 'Your leave' : c.label || (c.kind === 'weekend' ? 'Weekend' : 'Working day')}${c.away ? ` · ${c.away} teammate${c.away > 1 ? 's' : ''} away` : ''}`}>
            <small>{c.wd}</small>
            <b>{c.day}</b>
            {c.kind === 'holiday' && !c.leave && <em aria-hidden="true">🎉</em>}
            {c.leave && <i className="li-dot" aria-hidden="true" />}
            {c.away > 0 && <u aria-hidden="true">{c.away}</u>}
          </span>
        ))}
      </div>
    </div>
  );
}
