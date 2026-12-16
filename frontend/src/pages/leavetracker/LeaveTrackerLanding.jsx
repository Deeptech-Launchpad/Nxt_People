import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, FileText, Gift, Calendar as CalendarIcon, SlidersHorizontal, Plus, Sun, PartyPopper, Inbox } from 'lucide-react';
import ModuleLanding from '../../components/ModuleLanding.jsx';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import api from '../../utils/api';

export default function LeaveTrackerLanding() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Real numbers only. Each starts undefined (still loading, no badge shown)
  // and only ever becomes a real value or null (call failed) — never a
  // guessed 0, so a quiet API never shows as "0 days left".
  const [balance, setBalance] = useState(null);
  const [nextHoliday, setNextHoliday] = useState(undefined);
  const [pending, setPending] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.get('/leaves/balance').then(r => !cancelled && setBalance(r.data.data || [])).catch(() => {});
    api.get('/leaves/my').then(r => !cancelled && setPending((r.data.data || []).filter(l => l.status === 'pending').length)).catch(() => {});
    api.get(`/holidays?year=${new Date().getFullYear()}`).then(r => {
      if (cancelled) return;
      const today0 = new Date(); today0.setHours(0, 0, 0, 0);
      const upcoming = (r.data.data || []).filter(h => h.type !== 'working_day')
        .map(h => ({ ...h, d: new Date(String(h.date).slice(0, 10) + 'T00:00:00') }))
        .filter(h => h.d >= today0).sort((a, b) => a.d - b.d)[0];
      setNextHoliday(upcoming || null);
    }).catch(() => cancelled || setNextHoliday(null));
    return () => { cancelled = true; };
  }, []);

  const find = (code) => (balance || []).find(b => b.code === code);
  const casual = find('casual');
  const compOff = find('comp_off');
  const daysAway = nextHoliday ? Math.round((nextHoliday.d - new Date(new Date().toDateString())) / 864e5) : null;

  const items = [
    { key: 'summary', label: 'Leave Summary', icon: Calendar, color: 'text-blue-600', to: '/leave-tracker/summary',
      badge: casual?.available != null ? `${casual.available} left` : null },
    { key: 'requests', label: 'Leave Requests', icon: FileText, color: 'text-emerald-600', to: '/leave-tracker/requests',
      badge: pending > 0 ? `${pending} pending` : null },
    { key: 'comp-off', label: 'Comp-Off', icon: Gift, color: 'text-green-600', to: '/leave-tracker/comp-off',
      badge: compOff?.available > 0 ? `${compOff.available} earned` : null },
    { key: 'holidays', label: 'Holidays', icon: CalendarIcon, color: 'text-rose-600', to: '/leave-tracker/holidays',
      badge: nextHoliday ? (daysAway === 0 ? 'Today' : daysAway === 1 ? 'Tomorrow' : `in ${daysAway}d`) : null },
    // Configuration is admin-only, matching the route guard. Showing a tile
    // that lands on a permission wall is worse than not showing it.
    ...(isFullAccess(user)
      ? [{ key: 'configuration', label: 'Configuration', icon: SlidersHorizontal, color: 'text-slate-600', to: '/reports/configuration' }]
      : []),
  ];

  const stats = [
    casual?.available != null && { icon: Sun, label: 'Casual leave left', value: casual.available, tone: { bg: '#fdf4e3', fg: '#a06a0a' } },
    pending > 0 && { icon: Inbox, label: 'Awaiting approval', value: pending, tone: { bg: '#f1edfc', fg: '#6a48c9' } },
    nextHoliday && { icon: PartyPopper, label: daysAway === 0 ? 'Today!' : daysAway === 1 ? 'Tomorrow' : `in ${daysAway} days`, value: nextHoliday.name, tone: { bg: '#e6f6fc', fg: '#1b7fa6' } },
  ].filter(Boolean);

  return (
    <ModuleLanding
      title="Leave Tracker"
      description="Manage leave requests, comp-offs, and view holiday calendars."
      items={items}
      colsLg={5}
      stats={stats}
      quickAction={{ label: 'Apply leave', icon: Plus, onClick: () => navigate('/leave-tracker/requests?apply=1') }}
    />
  );
}
