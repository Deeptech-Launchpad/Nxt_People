import React, { createContext, useContext, useState, useCallback } from 'react';
import api from '../utils/api';

/* Admin-managed feature flags — which sidebar modules and sub-tabs are
 * visible. One global GET on app init, same shape as LocaleProvider in
 * utils/datetime.jsx: fetch after login, sane defaults if the fetch fails,
 * never break the whole app over a flags read.
 *
 * Mirrors backend/routes/feature-flags.js's DEFAULT_FLAGS exactly, including
 * the handful seeded off (chat, inbox, privacy, travel, compensation,
 * concerns, desks, perks, benefits) — round 6 hid those before this flag
 * system existed, so a failed fetch must fall back to the same "still
 * hidden" state the server would otherwise report, not silently reveal them.
 */
const DEFAULTS = {
  attendance: true, timeTracker: true, leave: true, payroll: true, performance: true,
  services: true, operations: true, people: true, chat: false,
  wall: true, inbox: false, privacy: false, hiring: true, approvals: true,
  onboarding: true, reportees: true, teamCalendar: true, directory: true,
  orgChart: true, announcements: true,
  files: true, travel: false, compensation: false, assets: true, hrLetters: true,
  concerns: false, desks: false, learning: true, perks: false, benefits: false,
  leaveMyData: true, leaveTeam: true, leaveHolidays: true, leaveCalendar: true,
  attendanceMyAttendance: true, attendanceTeam: true, attendanceRequests: true,
  attendanceWorkHours: true, attendanceShifts: true, attendanceMonthClose: true,
};

const FeatureFlagsContext = createContext({ flags: DEFAULTS, loading: false, refresh: () => {} });

export function FeatureFlagsProvider({ children }) {
  const [flags, setFlags] = useState(DEFAULTS);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    // Mounted for the whole app, /login included — calling this while logged
    // out 401s. Same guard LocaleProvider uses to avoid the login-redirect loop.
    if (!localStorage.getItem('nxt_token')) { setLoading(false); return Promise.resolve(); }
    return api.get('/feature-flags')
      .then(r => setFlags({ ...DEFAULTS, ...(r.data?.data || {}) }))
      // A failed read must not hide every module in the app, so the all-on
      // defaults stand.
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => { refresh(); }, [refresh]);

  return (
    <FeatureFlagsContext.Provider value={{ flags, loading, refresh }}>
      {children}
    </FeatureFlagsContext.Provider>
  );
}

export const useFeatureFlags = () => useContext(FeatureFlagsContext);
