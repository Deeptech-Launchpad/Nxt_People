const pool = require('./db');
async function run() {
  // Leave's remaining sub-tabs (My Data, Team, Holidays, Calendar — Year-end
  // is hard-removed, not part of this system) and all of Attendance's
  // sub-tabs are seeded `true` here, only while that exact key has never
  // been set (the jsonb `?` "has key" check), the same preservation pattern
  // migrate_feature_flags_subtabs.js uses. Unlike that migration these start
  // ON: every one of these is already visible and working today, so nothing
  // should change until an admin actually flips one off. A later admin
  // change is never overwritten by a re-run, because by then the key
  // already exists.
  const onByDefault = [
    'leaveMyData', 'leaveTeam', 'leaveHolidays', 'leaveCalendar',
    'attendanceMyAttendance', 'attendanceTeam', 'attendanceRequests',
    'attendanceWorkHours', 'attendanceShifts', 'attendanceMonthClose',
  ];
  for (const key of onByDefault) {
    await pool.query(
      `UPDATE settings
          SET feature_flags = COALESCE(feature_flags, '{}'::jsonb) || jsonb_build_object($1::text, true)
        WHERE NOT (COALESCE(feature_flags, '{}'::jsonb) ? $1)`,
      [key]
    );
  }
  console.log('migrate_feature_flags_leave_attendance: Leave/Attendance sub-tab flags pre-seeded on');
  await pool.end();
}
run().catch(e => { console.error(e); process.exit(1); });
