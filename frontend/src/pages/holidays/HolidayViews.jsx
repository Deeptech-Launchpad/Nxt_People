import React, { useEffect, useState } from 'react';
import { CalendarDays, Pencil, Trash2, PartyPopper, Sun, Sparkles, ChevronRight } from 'lucide-react';
import HolidayArt, { holidayInfo } from '../../components/HolidayArt';
import CountUp from '../../components/home/CountUp';
import './holidays.css';

/* Holidays page — cinematic "next holiday" banner and the photo timeline.
 * Each holiday finds its festival photo by name (components/HolidayArt). */

const day0 = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };
const isLong = (d) => [1, 5].includes(d.getDay());
/* HR's description when it says something; otherwise the festival's own story.
 * "Christmas 2026 Holiday", "Thiruvalluvar Day", "Wishing you…" say nothing new. */
const blurb = (h) => {
  const d = String(h.description || '').trim();
  const generic = !d || d.length < 40 || /^(happy|wishing)/i.test(d) || d.toLowerCase().includes(String(h.name).toLowerCase());
  return generic ? holidayInfo(h.name).about : d;
};

function Photo({ name, className = '' }) {
  const info = holidayInfo(name);
  if (!info.photo) return <HolidayArt name={name} className={className} />;
  return <img src={`/holidays/${info.photo}.jpg`} alt="" draggable={false} className={className} style={{ objectPosition: info.pos || 'center' }}
    onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />;
}

function Countdown({ to }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const ms = Math.max(0, to.getTime() - now);
  const parts = [['days', Math.floor(ms / 864e5)], ['hrs', Math.floor(ms / 36e5) % 24], ['min', Math.floor(ms / 6e4) % 60], ['sec', Math.floor(ms / 1e3) % 60]];
  return (
    <div className="hv-cd">
      {parts.map(([l, v]) => (
        <span key={l} className="hv-cd-box"><b key={v}>{String(v).padStart(2, '0')}</b><small>{l}</small></span>
      ))}
    </div>
  );
}

export function NextHolidayHero({ holidays, year, parseLocalDate, onJump }) {
  const today0 = day0();
  const dated = [...holidays].map(h => ({ h, d: parseLocalDate(h.date) })).sort((a, b) => a.d - b.d);
  // A restricted (optional) holiday leaves the office open, so it is never "the next day off".
  const upcoming = dated.filter(x => x.d >= today0 && x.h.type !== 'restricted');
  const next = upcoming[0];
  const longW = dated.filter(x => isLong(x.d)).length;
  const months = Array.from({ length: 12 }, (_, m) => dated.filter(x => x.d.getMonth() === m));
  const isToday = next && next.d.getTime() === today0.getTime();

  return (
    <section className="hv-hero">
      {next ? (
        <>
          <div key={next.h._id} className="hv-hero-bg"><Photo name={next.h.name} className="hv-hero-img" /></div>
          <span className="hv-hero-shade" />
          <div className="hv-hero-in">
            <div className="hv-hero-copy">
              <span className="hv-chip"><PartyPopper size={13} /> {isToday ? 'Holiday today' : 'Next holiday'}</span>
              <h2 key={next.h.name}>{next.h.name}</h2>
              <p className="hv-hero-date">
                {next.d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                {isLong(next.d) && <span className="hv-long"><Sun size={12} /> Long weekend</span>}
              </p>
              <p className="hv-hero-about">{blurb(next.h)}</p>
              {isToday ? <p className="hv-today">Enjoy your day off! 🎉</p> : <Countdown to={next.d} />}
            </div>
            <div className="hv-stats">
              {[['Holidays', dated.length], ['Still ahead', upcoming.length], ['Long weekends', longW]].map(([l, v], i) => (
                <span key={l} style={{ '--i': i }}><b><CountUp value={v} /></b><small>{l}</small></span>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="hv-hero-in hv-hero-none"><Sparkles size={22} /><p>No more holidays left in {year}. See you next year!</p></div>
      )}
      {/* the year in 12 dots */}
      <div className="hv-ribbon">
        {months.map((list, m) => {
          const past = new Date(year, m + 1, 0) < today0;
          return (
            <button key={m} type="button" disabled={!list.length} onClick={() => onJump(m)}
              className={`${list.length ? 'has' : ''} ${past ? 'is-past' : ''} ${next && next.d.getMonth() === m && next.d.getFullYear() === year ? 'is-next' : ''}`}>
              <small>{new Date(year, m, 1).toLocaleDateString('en-US', { month: 'short' })}</small>
              <span>{list.slice(0, 4).map((_, i) => <i key={i} />)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function HolidayTimeline({ holidays, parseLocalDate, workingDay, canEdit, onEdit, onDelete, onTake, scopeText }) {
  const today0 = day0();
  const dated = [...holidays].map(h => ({ h, d: parseLocalDate(h.date) })).sort((a, b) => a.d - b.d);
  const next = dated.find(x => x.d >= today0 && x.h.type !== 'restricted');
  const byMonth = {};
  dated.forEach(x => { (byMonth[x.d.getMonth()] = byMonth[x.d.getMonth()] || []).push(x); });
  let n = 0;
  return (
    <div className="hv-tl">
      {Object.entries(byMonth).map(([m, list]) => {
        const monthPast = list.every(x => x.d < today0);
        return (
          <section key={m} id={`hv-month-${m}`} className={`hv-month ${monthPast ? 'is-past' : ''}`}>
            <header className="hv-mh">
              <span className="hv-mdot" />
              <b>{list[0].d.toLocaleDateString('en-US', { month: 'long' })}</b>
              <em>{list.length} holiday{list.length === 1 ? '' : 's'}</em>
              {monthPast && <i>Done</i>}
            </header>
            <div className="hv-grid">
              {list.map(({ h, d }) => {
                const past = d < today0;
                const isToday = d.getTime() === today0.getTime();
                const isNext = next && next.h === h;
                const away = Math.round((d - today0) / 864e5);
                return (
                  <article key={h._id} style={{ '--i': Math.min(n++, 20) }}
                    className={`hv-card ${past && !isToday ? 'is-past' : ''} ${isNext ? 'is-next' : ''} ${isToday ? 'is-today' : ''}`}>
                    <Photo name={h.name} className="hv-card-img" />
                    <span className="hv-card-shade" />
                    <span className="hv-date"><small>{d.toLocaleDateString('en-US', { month: 'short' })}</small><b>{d.getDate()}</b><em>{d.toLocaleDateString('en-US', { weekday: 'short' })}</em></span>
                    <div className="hv-tags">
                      {isToday && <span className="t-today">Today</span>}
                      {!past && !isToday && <span className={isNext ? 't-next' : ''}>{away === 1 ? 'Tomorrow' : `in ${away} days`}</span>}
                      {past && !isToday && <span>Gone by</span>}
                      {!past && isLong(d) && !workingDay && <span className="t-long"><Sun size={11} /> Long weekend</span>}
                    </div>
                    <div className="hv-body">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <b>{h.name}</b>
                        {h.type === 'restricted' && <span className="hv-mini">Optional</span>}
                        {h.locationIds?.length > 0 && <span className="hv-mini">{scopeText(h.locationIds)}</span>}
                      </div>
                      <p>{blurb(h)}</p>
                      {h.type === 'restricted' && !past && onTake && (
                        <button onClick={() => onTake(h)} className="mt-2 self-start h-7 px-3 rounded-full bg-white text-[#2a2260] text-[11.5px] font-semibold hover:bg-white/90">Take this day off →</button>
                      )}
                      <span className="hv-more">{d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} <ChevronRight size={12} /></span>
                    </div>
                    {canEdit && (
                      <div className="hv-admin">
                        <button onClick={() => onEdit(h)} title="Edit" aria-label="Edit"><Pencil size={13} /></button>
                        <button onClick={() => onDelete(h)} title="Delete" aria-label="Delete" className="is-bad"><Trash2 size={13} /></button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
      {!dated.length && <div className="hv-empty"><CalendarDays size={22} /></div>}
    </div>
  );
}
