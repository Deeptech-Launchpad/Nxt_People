import React, { useEffect, useState } from 'react';
import { Check, Undo2 } from 'lucide-react';
import { useLocaleFormat, formatTime } from '../../utils/datetime';
import { BreakStrip, insightTips } from './LeaveInsights';
import './leavePass.css';

/* The moment after "Submit" on Apply Leave — told as a boarding pass.
 *
 *   1. the pass prints out of a slot, styled for the leave type
 *   2. an envelope lifts off it and flies to the reporting manager's avatar,
 *      which pings as it lands
 *   3. a headline that fits the type ("Enjoy your break", "Get well soon"),
 *      the balance left after this, and a Submitted → Review → Approved track
 *
 * Everything shown is the person's own request — nothing is invented. Motion
 * is about two seconds and switches off for prefers-reduced-motion: every
 * element's resting style is its final state, the keyframes only animate in. */

const THEMES = [
  { test: /sick|medical/i, key: 'sick', icon: '💚', title: 'Get well soon', line: 'Rest is the priority — we’ve got this.', calm: true },
  { test: /permission/i, key: 'perm', icon: '⏰', title: 'Time blocked out for you', line: 'Your hours are on their way for approval.' },
  { test: /comp/i, key: 'comp', icon: '🙌', title: 'You earned this one', line: 'A day off for the extra day you put in.' },
  { test: /unpaid|lop|loss of pay/i, key: 'lop', icon: '🌙', title: 'Request sent', line: 'Sent for approval — take the time you need.' },
  { test: /earned|privilege|annual/i, key: 'trip', icon: '✈️', title: 'Have a wonderful time', line: 'Your time away is on its way for approval.' },
  { test: /casual/i, key: 'casual', icon: '🌴', title: 'Enjoy your break', line: 'Your request is on its way for approval.' },
];
const DEFAULT_THEME = { key: 'default', icon: '🗓️', title: 'Request sent', line: 'Your request is on its way for approval.' };

const UNDO_SECONDS = 5;
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const initials = (p) => `${p?.firstName?.[0] || ''}${p?.lastName?.[0] || ''}`.toUpperCase();

/* "Undo · 5s" for the dialog footer: a ring empties as the seconds run out,
 * then the button removes itself. Withdrawing uses the normal cancel route,
 * so the balance is refunded exactly as any withdrawal would be. */
export function UndoButton({ undoing, onUndo }) {
  const [left, setLeft] = useState(UNDO_SECONDS);
  useEffect(() => {
    const t = setInterval(() => setLeft(s => Math.max(0, s - 1)), 1000);
    const stop = setTimeout(() => clearInterval(t), UNDO_SECONDS * 1000 + 50);
    return () => { clearInterval(t); clearTimeout(stop); };
  }, []);
  if (left <= 0 && !undoing) return null;
  return (
    <button type="button" className="lp-undo" onClick={onUndo} disabled={undoing}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" className="lp-undo-ring" style={{ animationDuration: `${UNDO_SECONDS}s` }} /></svg>
      <Undo2 size={13} /> {undoing ? 'Withdrawing…' : `Undo · ${left}s`}
    </button>
  );
}

/* pass = { typeCode, typeName, from, to, days, isPermission, startTime, endTime, minutes, half, balanceLeft, balanceUnit } */
/* `ins` (optional) is useLeaveInsights() output: the longer-break calendar and
 * the team tips, shown under the message once the pass has landed. */
export default function LeavePass({ pass, user, ins }) {
  const { timeFormat } = useLocaleFormat();
  const probe = `${pass.typeCode} ${pass.typeName}`;
  const found = THEMES.find(t => t.test.test(probe)) || DEFAULT_THEME;
  // a long break reads as a trip, whatever the type is called
  const theme = !pass.isPermission && pass.days >= 3 && !found.calm && found.key !== 'lop'
    ? { ...found, icon: '✈️', title: 'Have a wonderful time' } : found;

  const manager = user?.manager;
  const who = manager ? `${manager.firstName || ''} ${manager.lastName || ''}`.trim() : null;
  const hm = (m) => `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}m` : ''}`;
  const duration = pass.isPermission ? hm(pass.minutes)
    : pass.half ? 'Half day' : `${pass.days} ${pass.days === 1 ? 'day' : 'days'}`;

  const balance = pass.balanceLeft == null ? null
    : pass.balanceLeft >= 0
      ? `${Math.round(pass.balanceLeft * 100) / 100} ${pass.balanceUnit} left after this`
      : 'This goes beyond your balance — it may be treated as unpaid.';

  return (
    <div className={`lp-stage lp-${theme.key}`}>
      {/* who it went to: the envelope lands here */}
      <div className="lp-top">
        <div>
          <p className="lp-kicker">Sent for approval</p>
          <p className="lp-title"><span className="lp-emoji" aria-hidden="true">{theme.icon}</span>{theme.title}</p>
        </div>
        <div className="lp-to" title={who ? `Reporting manager · ${who}` : 'Approvers'}>
          <span className="lp-avatar">
            {who ? initials(manager) : <Check size={16} strokeWidth={3} />}
            <i className="lp-ping" aria-hidden="true" />
            <b className="lp-tick" aria-hidden="true"><Check size={10} strokeWidth={4} /></b>
          </span>
          <small>{who ? manager.firstName : 'Approvers'}</small>
        </div>
      </div>

      {/* the boarding pass */}
      <div className="lp-slot">
        <div className="lp-pass" role="group" aria-label="Your request">
          <div className="lp-band">
            <span>{pass.isPermission ? '⏰ PERMISSION' : '✈ OUT OF OFFICE'}</span>
            <span className="lp-code">PASS · {user?.employeeId || 'ME'}</span>
          </div>
          <div className="lp-grid">
            <div><small>{pass.isPermission ? 'From' : 'From'}</small><b>{pass.isPermission ? formatTime(pass.startTime, timeFormat) : dayLabel(pass.from)}</b></div>
            <div className="lp-arrow" aria-hidden="true">→</div>
            <div><small>To</small><b>{pass.isPermission ? formatTime(pass.endTime, timeFormat) : dayLabel(pass.to)}</b></div>
            <div className="lp-dur"><small>Duration</small><b>{duration}</b></div>
          </div>
          <div className="lp-perf" aria-hidden="true" />
          <div className="lp-foot">
            <span>{`${user?.firstName || ''} ${user?.lastName || ''}`.trim()} · {pass.typeName}{pass.isPermission ? ` · ${dayLabel(pass.from)}` : ''}</span>
            <span className="lp-status"><i />Pending</span>
          </div>
          <span className="lp-shine" aria-hidden="true" />
        </div>
      </div>

      {/* the envelope that flies from the pass to the avatar */}
      <span className="lp-env" aria-hidden="true">
        <svg viewBox="0 0 24 18"><rect x="1" y="1" width="22" height="16" rx="3" fill="#fff" stroke="currentColor" strokeWidth="1.6" /><path d="M2 3l10 7 10-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>
      </span>

      {!theme.calm && (
        <span className="lp-confetti" aria-hidden="true">
          {Array.from({ length: 14 }).map((_, i) => (
            <i key={i} style={{ '--x': `${8 + ((i * 53) % 84)}%`, '--d': `${1.5 + (i % 5) * 0.06}s`, '--r': `${(i * 67) % 360}deg`, '--c': ['#b2cd3a', '#7c64e6', '#f2c25a', '#33c2ea', '#f08bb0'][i % 5] }} />
          ))}
        </span>
      )}

      <p className="lp-line">{theme.line}{balance && <><br /><span className={pass.balanceLeft < 0 ? 'lp-warn' : 'lp-bal'}>{balance}</span></>}</p>

      {/* Phase 2: the pass drops into a calendar of the whole break, then the tips */}
      {!pass.isPermission && <BreakStrip ins={ins} />}
      {!pass.isPermission && insightTips(ins).length > 0 && (
        <div className="li-tips">
          {insightTips(ins).map((t, i) => (
            <p key={t.key} className={`li-tip is-${t.tone}`} style={{ '--i': i }}>
              <span className="li-ico" aria-hidden="true">{t.icon}</span><span className="min-w-0">{t.text}</span>
            </p>
          ))}
        </div>
      )}

      {/* what happens next */}
      <ol className="lp-track" aria-label="Request progress">
        <li className="is-done"><i><Check size={10} strokeWidth={4} /></i>Submitted</li>
        <li className="is-next"><i />{who ? `${manager.firstName} reviews` : 'Review'}</li>
        <li><i />Approved</li>
      </ol>
    </div>
  );
}
