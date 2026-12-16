import { useEffect, useState } from 'react';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';

/* The person's working rules, as configured — never fixed numbers:
 *   shift (name, start, end, grace) from /shifts (their own, else the default)
 *   late mark and full / half day thresholds from /attendance-config/policy.
 * Same reading as the Check-in page. Minutes since midnight; hours as numbers.
 * Returns null while loading; fields are null when not configured. */
const toM = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };

export const clock = (min) => {
  if (min == null) return '—';
  const m = ((min % 1440) + 1440) % 1440;
  return new Date(2000, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
};
export const dur = (h) => `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m`;

export default function useWorkRules() {
  const { user } = useAuth();
  const [rules, setRules] = useState(null);
  useEffect(() => {
    let alive = true;
    Promise.all([
      api.get('/shifts').catch(() => null),
      api.get('/attendance-config/policy').catch(() => null),
    ]).then(([sh, pol]) => {
      if (!alive) return;
      const list = sh?.data?.data || [];
      const mine = list.find(x => String(x.id || x._id) === String(user?.shift?.id)) || list.find(x => x.isDefault) || null;
      const p = pol?.data?.data || {};
      setRules({
        name: mine?.name || user?.shift?.name || null,
        start: toM(mine?.startTime || user?.shift?.start_time),
        end: toM(mine?.endTime || user?.shift?.end_time),
        grace: mine?.graceMinutes != null ? Number(mine.graceMinutes) : null,
        lateAfter: p.lateAfterMinutes != null ? Number(p.lateAfterMinutes) : null,
        fullDay: p.presentAtLeastHours != null ? Number(p.presentAtLeastHours) : null,
        halfDay: p.halfDayAtLeastHours != null ? Number(p.halfDayAtLeastHours) : null,
      });
    });
    return () => { alive = false; };
  }, [user?.shift?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return rules;
}

/* One sentence explaining when someone counts as late. */
export function lateRuleText(rules) {
  if (!rules) return 'Loading your shift…';
  const parts = [];
  if (rules.start != null) parts.push(`${rules.name || 'Your shift'} starts at ${clock(rules.start)}`);
  if (rules.grace) parts.push(`${rules.grace} min grace`);
  const late = rules.lateAfter != null ? `marked late after ${clock(rules.lateAfter)}` : null;
  return [parts.join(' with '), late].filter(Boolean).join(' — ') + '.';
}
