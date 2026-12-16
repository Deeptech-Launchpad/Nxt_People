import StoryToast from './components/layout/StoryToast';
import WelcomeSplash from './components/welcome/WelcomeSplash';
import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import ConfirmHost from './components/ConfirmHost';
import StackLabels from './components/StackLabels';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LocaleProvider } from './utils/datetime';
import { FeatureFlagsProvider } from './context/FeatureFlagsContext';
import { AttendanceProvider } from './context/AttendanceContext';
import { WeekendRulesProvider } from './context/WeekendRulesContext';
import { FunctionAccessProvider } from './context/FunctionAccessContext';
import { ChatProvider } from './context/ChatContext';

import Layout from './components/layout/Layout';
import Login from './pages/Login';
import OnboardingForm from './pages/OnboardingForm';
import * as ReportConfigs from './pages/reports/reportConfigs';

/* ── Existing pages ─────────────────────────────────────────────────── */
const Dashboard       = lazy(() => import('./pages/Dashboard'));
const AttendanceLanding = lazy(() => import('./pages/attendance/AttendanceLanding'));
const CheckInOut      = lazy(() => import('./pages/attendance/CheckInOut'));
const MyAttendance    = lazy(() => import('./pages/attendance/MyAttendance'));
const Regularization  = lazy(() => import('./pages/attendance/Regularization'));
const OnDuty          = lazy(() => import('./pages/attendance/OnDuty'));
const AttendanceLocation = lazy(() => import('./pages/attendance/AttendanceLocation'));
const InboxPage = lazy(() => import('./pages/Inbox'));
const MonthClose = lazy(() => import('./pages/attendance/MonthClose'));
const ServiceHub = lazy(() => import('./pages/settings/ServiceHub'));
const ServiceWorkspace = lazy(() => import('./pages/settings/ServiceWorkspace'));
const FeatureFlagsSettings = lazy(() => import('./pages/settings/FeatureFlags'));
const Employees       = lazy(() => import('./pages/Employees'));
const EmployeeProfile = lazy(() => import('./pages/EmployeeProfile'));
const Approvals       = lazy(() => import('./pages/Approvals'));
const Registrations   = lazy(() => import('./pages/Registrations'));
const AuditLog        = lazy(() => import('./pages/AuditLog'));
const Companies       = lazy(() => import('./pages/Companies'));
const ApiConnections  = lazy(() => import('./pages/ApiConnections'));
const MyApps          = lazy(() => import('./pages/MyApps'));
const Profile         = lazy(() => import('./pages/Profile'));
const RequestsInbox   = lazy(() => import('./pages/RequestsInbox'));
const UxInsights      = lazy(() => import('./pages/UxInsights'));
const Directory       = lazy(() => import('./pages/Directory'));
const LeaveCalendar   = lazy(() => import('./pages/LeaveCalendar'));
const OrgChart        = lazy(() => import('./pages/OrgChart'));
const OrgTree         = lazy(() => import('./pages/OrgTree'));
const Announcements   = lazy(() => import('./pages/Announcements'));
const WFHRequests     = lazy(() => import('./pages/WFHRequests'));
const CompOff         = lazy(() => import('./pages/CompOff'));
const Documents       = lazy(() => import('./pages/Documents'));
const PayrollSetup    = lazy(() => import('./pages/payroll/PayrollSetup'));
const PayrollRun      = lazy(() => import('./pages/payroll/PayrollRun'));
const ComplianceCalendar = lazy(() => import('./pages/payroll/ComplianceCalendar'));
const CtcCalculator   = lazy(() => import('./pages/payroll/CtcCalculator'));
const RunSafety       = lazy(() => import('./pages/payroll/RunSafety'));
const MyPayroll       = lazy(() => import('./pages/payroll/MyPayroll'));
const TeamPayroll     = lazy(() => import('./pages/payroll/TeamPayroll'));
const TaxDeclaration  = lazy(() => import('./pages/payroll/TaxDeclaration'));
const DeclarationApprovals = lazy(() => import('./pages/payroll/DeclarationApprovals'));
const ComplianceReports = lazy(() => import('./pages/payroll/ComplianceReports'));
const Adjustments       = lazy(() => import('./pages/payroll/Adjustments'));
const Loans             = lazy(() => import('./pages/payroll/Loans'));
const TaxSlabs          = lazy(() => import('./pages/payroll/TaxSlabs'));
const WageRules        = lazy(() => import('./pages/payroll/WageRules'));
const EmployeeRecordsSettings = lazy(() => import('./pages/EmployeeRecordsSettings'));
const SalaryTemplates   = lazy(() => import('./pages/payroll/SalaryTemplates'));
const Increments        = lazy(() => import('./pages/payroll/Increments'));
const IncrementPlanning = lazy(() => import('./pages/payroll/IncrementPlanning'));
const ComplianceSettings = lazy(() => import('./pages/payroll/ComplianceSettings'));
const DeclarationWindows = lazy(() => import('./pages/payroll/DeclarationWindows'));
const Performance     = lazy(() => import('./pages/Performance'));
const ExitManagement  = lazy(() => import('./pages/ExitManagement'));
const ShiftRoster     = lazy(() => import('./pages/ShiftRoster'));
const PayGroups        = lazy(() => import('./pages/payroll/PayrollExtras').then(m => ({ default: m.PayGroups })));
const BankTransfers   = lazy(() => import('./pages/payroll/PayrollExtras').then(m => ({ default: m.BankTransfers })));
const LopCorrection   = lazy(() => import('./pages/payroll/PayrollExtras').then(m => ({ default: m.LopCorrection })));
const LwfPage         = lazy(() => import('./pages/payroll/PayrollExtras').then(m => ({ default: m.Lwf })));
const OpeningBalances = lazy(() => import('./pages/payroll/PayrollExtras').then(m => ({ default: m.OpeningBalances })));
const ParallelTest    = lazy(() => import('./pages/payroll/PayrollExtras').then(m => ({ default: m.ParallelTest })));
const YearEnd         = lazy(() => import('./pages/leave/YearEnd'));
const NightSafety     = lazy(() => import('./pages/attendance/NightSafety'));
const Shifts          = lazy(() => import('./pages/Shifts'));
const ShiftChange     = lazy(() => import('./pages/ShiftChange'));
const Holidays        = lazy(() => import('./pages/Holidays'));
const Privacy         = lazy(() => import('./pages/Privacy'));
const ShiftSwap       = lazy(() => import('./pages/attendance/ShiftSwap'));
const Overtime        = lazy(() => import('./pages/attendance/Overtime'));
const Timesheets      = lazy(() => import('./pages/Timesheets'));
const Leave           = lazy(() => import('./pages/Leave'));
const Reports         = lazy(() => import('./pages/Reports'));
const ReportsLanding  = lazy(() => import('./pages/reports/ReportsLanding'));
const TableReportPage  = lazy(() => import('./pages/reports/TableReportPage'));
const TrendReportPage  = lazy(() => import('./pages/reports/TrendReportPage'));
const ExportReportPage = lazy(() => import('./pages/reports/ExportReportPage'));
const EmployeeDashboard = lazy(() => import('./pages/reports/EmployeeDashboard'));
const Headcount         = lazy(() => import('./pages/reports/Headcount'));
const Distribution      = lazy(() => import('./pages/reports/Distribution'));
const ResourceAvailability = lazy(() => import('./pages/reports/ResourceAvailability'));
const DailyLeaveStatus   = lazy(() => import('./pages/reports/DailyLeaveStatus'));
const LeaveBalanceReport = lazy(() => import('./pages/reports/LeaveBalance'));
const BookedBalance      = lazy(() => import('./pages/reports/BookedBalance'));
const LeaveTypeSummary   = lazy(() => import('./pages/reports/LeaveTypeSummary'));
const LossOfPay          = lazy(() => import('./pages/reports/LossOfPay'));
const LeavePayrollExport = lazy(() => import('./pages/reports/LeavePayrollExport'));
const LeaveEncashmentDetails = lazy(() => import('./pages/reports/LeaveEncashmentDetails'));
const Diversity          = lazy(() => import('./pages/reports/Diversity'));
const ExperienceExit     = lazy(() => import('./pages/reports/ExperienceExit'));
const ExitInterviewAnalytics = lazy(() => import('./pages/reports/ExitInterviewAnalytics'));
const MusterRoll         = lazy(() => import('./pages/reports/MusterRoll'));
const AttendanceDailyStatus = lazy(() => import('./pages/reports/AttendanceDailyStatus'));
const EarlyLateCheckInOut   = lazy(() => import('./pages/reports/EarlyLateCheckInOut'));
const PresentAbsentStatus   = lazy(() => import('./pages/reports/PresentAbsentStatus'));
const PresenceHoursBreakup  = lazy(() => import('./pages/reports/PresenceHoursBreakup'));
const AttendancePayrollData = lazy(() => import('./pages/reports/AttendancePayrollData'));
const ConsecutiveAbsences   = lazy(() => import('./pages/reports/ConsecutiveAbsences'));
const ExpectedVsWorked      = lazy(() => import('./pages/reports/ExpectedVsWorked'));
const DailyAttendance = lazy(() => import('./pages/DailyAttendance'));
const LeaveEncashment = lazy(() => import('./pages/LeaveEncashment'));
const Chat            = lazy(() => import('./pages/Chat'));

/* ── New pages — Phase 2: Home ──────────────────────────────────────── */
const DashboardWidgets = lazy(() => import('./pages/DashboardWidgets'));

/* ── New pages — Phase 3: Team ──────────────────────────────────────── */
const TeamSpace    = lazy(() => import('./pages/TeamSpace'));
const TeamProjects = lazy(() => import('./pages/TeamProjects'));
const Peers        = lazy(() => import('./pages/Peers'));
const TeamReportees      = lazy(() => import('./pages/team/Reportees'));
const TeamCalendar       = lazy(() => import('./pages/team/TeamCalendar'));
const TeamList           = lazy(() => import('./pages/team/TeamList'));
const TeamExEmployees    = lazy(() => import('./pages/team/ExEmployees'));
const AttendanceTeam     = lazy(() => import('./pages/team/AttendanceTeam'));
const ReporteeAttendance = lazy(() => import('./pages/team/ReporteeAttendance'));
const ReporteeLeave = lazy(() => import('./pages/team/ReporteeLeave'));
const LeaveTrackerTeam   = lazy(() => import('./pages/team/LeaveTrackerTeam'));

/* ── New pages — Phase 4: Organization ─────────────────────────────── */
const OrgOverview    = lazy(() => import('./pages/OrgOverview'));
const Policies       = lazy(() => import('./pages/Policies'));
const PolicyLibrary  = lazy(() => import('./pages/policies/PolicyLibrary'));
const BirthdayFolks  = lazy(() => import('./pages/BirthdayFolks'));
const NewHires       = lazy(() => import('./pages/NewHires'));

/* ── New pages — Phase 5: Time Tracker ─────────────────────────────── */
const TimeTrackerLanding = lazy(() => import('./pages/timetracker/TimeTrackerLanding'));
const TimeLogs         = lazy(() => import('./pages/timetracker/TimeLogs'));
const JobSchedule      = lazy(() => import('./pages/timetracker/JobSchedule'));
const TimeTrackerProjs = lazy(() => import('./pages/timetracker/Projects'));
const ProjectHours     = lazy(() => import('./pages/timetracker/ProjectHours'));
const Benefits         = lazy(() => import('./pages/Benefits'));
const Kiosk            = lazy(() => import('./pages/Kiosk'));
const HeadcountPlan    = lazy(() => import('./pages/HeadcountPlan'));
const PfEcr            = lazy(() => import('./pages/payroll/PfEcr'));
const InsightsLab      = lazy(() => import('./pages/reports/InsightsLab'));

/* ── New pages — Phase 6: Leave Tracker ────────────────────────────── */
const LeaveTrackerLanding = lazy(() => import('./pages/leavetracker/LeaveTrackerLanding'));
const LeaveSummary   = lazy(() => import('./pages/leavetracker/LeaveSummary'));
const LeaveBalance   = lazy(() => import('./pages/leavetracker/LeaveBalance'));
const LeaveRequests  = lazy(() => import('./pages/leavetracker/LeaveRequests'));
const LeaveTeam      = lazy(() => import('./pages/leavetracker/LeaveTeam'));

/* ── New pages — Phase 7: Performance ──────────────────────────────── */
const PerformanceGoals = lazy(() => import('./pages/performance/Goals'));
const SkillMatrix      = lazy(() => import('./pages/performance/SkillMatrix'));

const Help = lazy(() => import('./pages/Help'));

/* ── New pages — Phase 8: More Services ────────────────────────────── */
const Travel       = lazy(() => import('./pages/moreservices/Travel'));
const Wall         = lazy(() => import('./pages/engagement/Wall'));
const Hiring       = lazy(() => import('./pages/hiring/Hiring'));
const Assets       = lazy(() => import('./pages/moreservices/Assets'));
const Concerns     = lazy(() => import('./pages/moreservices/Concerns'));
const Desks        = lazy(() => import('./pages/moreservices/Desks'));
const Learning     = lazy(() => import('./pages/moreservices/Learning'));
const Perks        = lazy(() => import('./pages/moreservices/Perks'));
const OnboardingHub = lazy(() => import('./pages/onboarding/OnboardingHub'));
const Compensation = lazy(() => import('./pages/moreservices/Compensation'));
const HRLetters    = lazy(() => import('./pages/moreservices/HRLetters'));
const MyLetters    = lazy(() => import('./pages/letters/MyLetters'));
const IssueLetters = lazy(() => import('./pages/letters/IssueLetters'));
const LetterTemplates = lazy(() => import('./pages/letters/LetterTemplates'));
const Operations       = lazy(() => import('./pages/moreservices/Operations'));
const OperationsAttendance = lazy(() => import('./pages/moreservices/OperationsAttendance'));
const OperationsShift = lazy(() => import('./pages/moreservices/OperationsShift'));
const OperationsLeaveTracker = lazy(() => import('./pages/moreservices/OperationsLeaveTracker'));
const OperationsEmployeeInformation = lazy(() => import('./pages/moreservices/employeeinfo/OperationsEmployeeInformation'));
const LeaveTrackerAdmin = lazy(() => import('./pages/moreservices/LeaveTrackerAdmin'));
const PermissionUsage = lazy(() => import('./pages/moreservices/PermissionUsage'));
const Conference = lazy(() => import('./pages/moreservices/Conference'));

/* ── Loaders & Guards ──────────────────────────────────────────────── */
const PageLoader = () => (
  <div className="min-h-[60vh] flex items-center justify-center">
    <div className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 border-[3px] border-blue-500 border-t-transparent rounded-full animate-spin"/>
      <span className="text-slate-400 text-base">Loading…</span>
    </div>
  </div>
);

const ProtectedRoute = ({ children, roles }) => {
  const { user, loading } = useAuth();
  if (loading) return <PageLoader/>;
  if (!user) return <Navigate to="/login" replace/>;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace/>;
  return children;
};

const AppRoutes = () => {
  const { user } = useAuth();
  return (
    <Suspense fallback={<PageLoader/>}>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" replace/> : <Login/>}/>
        {/* Password reset must always render — even for users with an active
         *  session. Otherwise clicking the email link in the same browser silently
         *  redirects them home and the reset never happens. */}
        <Route path="/reset-password/:token" element={<Login/>}/>
        <Route path="/onboarding/:token" element={<OnboardingForm/>}/>
        <Route path="/kiosk" element={<Kiosk/>}/>
        <Route path="/" element={<ProtectedRoute><Layout/></ProtectedRoute>}>

          {/* ── Home / My Space ──────────────────────────────────────── */}
          <Route index element={<Dashboard/>}/>
          <Route path="dashboard"  element={<DashboardWidgets/>}/>
          <Route path="calendar"   element={<LeaveCalendar/>}/>
          <Route path="profile"    element={<Profile/>}/>
          <Route path="requests"   element={<RequestsInbox/>}/>
          <Route path="insights"   element={<ProtectedRoute roles={['admin','director','hr_admin']}><UxInsights/></ProtectedRoute>}/>

          {/* ── Home / Team ──────────────────────────────────────────── */}
          <Route path="team-space"      element={<TeamSpace/>}/>
          <Route path="team/department" element={<OrgChart/>}/>
          <Route path="team/projects"   element={<TeamProjects/>}/>
          <Route path="team/peers"      element={<Peers/>}/>
          {/* Open to everyone: the server scopes it — HR sees all, a manager their reportees, a joiner their own plan. */}
          <Route path="team/onboarding" element={<OnboardingHub/>}/>
          <Route path="team/wall"       element={<Wall/>}/>
          <Route path="team/hiring"     element={<Hiring/>}/>
          <Route path="team/inbox"      element={<InboxPage/>}/>
          <Route path="team/approvals"  element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><Approvals/></ProtectedRoute>}/>
          <Route path="approvals"       element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><Approvals/></ProtectedRoute>}/>
          {/* Manager-scoped reads. Gated to the same set as team/approvals —
              every endpoint behind them narrows to the caller's reporting line
              through reportsScope() as well. */}
          <Route path="team/calendar"    element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><TeamCalendar/></ProtectedRoute>}/>
          <Route path="team/reportees"    element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><TeamReportees/></ProtectedRoute>}/>
          <Route path="team/list"         element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><TeamList/></ProtectedRoute>}/>
          <Route path="team/ex-employees" element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><TeamExEmployees/></ProtectedRoute>}/>

          {/* ── Home / Organization ──────────────────────────────────── */}
          <Route path="organization" element={<OrgOverview/>}/>
          <Route path="org-chart"    element={<OrgTree/>}/>
          <Route path="dept-tree"    element={<OrgChart/>}/>
          <Route path="headcount"    element={<ProtectedRoute roles={['admin','director','hr_admin']}><HeadcountPlan/></ProtectedRoute>}/>
          <Route path="announcements"element={<Announcements/>}/>
          <Route path="policies"     element={<Policies/>}/>
          <Route path="policy-library" element={<PolicyLibrary/>}/>
          <Route path="birthdays"    element={<BirthdayFolks/>}/>
          <Route path="new-hires"    element={<NewHires/>}/>
          <Route path="directory"    element={<Directory/>}/>
          <Route path="companies"    element={<ProtectedRoute roles={['admin','director','hr_admin']}><Companies/></ProtectedRoute>}/>
          <Route path="holidays"     element={<Holidays/>}/>

          {/* ── Attendance ───────────────────────────────────────────── */}
          {/* Was a blind redirect straight to My Attendance, orphaning
              AttendanceLanding — the one module whose sidebar/Topbar
              landingPath (see Topbar.jsx's NAV_CONFIG.attendance) didn't
              actually render its own landing tile grid, unlike Time Tracker
              and Leave Tracker. Matches their pattern now: bare path -> its
              module landing page, no redirect. */}
          <Route path="attendance"                element={<AttendanceLanding/>}/>
          <Route path="attendance/my"             element={<MyAttendance/>}/>
          <Route path="attendance/checkin"        element={<CheckInOut/>}/>
          <Route path="attendance/regularization" element={<Regularization/>}/>
          <Route path="attendance/on-duty" element={<OnDuty/>}/>
          <Route path="attendance/location"       element={<AttendanceLocation/>}/>
          <Route path="attendance/timesheets"     element={<Timesheets/>}/>
          <Route path="privacy"                   element={<Privacy/>}/>
          <Route path="attendance/shift-swap"     element={<ShiftSwap/>}/>
          <Route path="leave-tracker/year-end"    element={<ProtectedRoute roles={['admin','director','hr_admin']}><YearEnd/></ProtectedRoute>}/>
          <Route path="attendance/night-safety"   element={<ProtectedRoute roles={['admin','director','hr_admin']}><NightSafety/></ProtectedRoute>}/>
          <Route path="attendance/roster"         element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ShiftRoster/></ProtectedRoute>}/>
          <Route path="attendance/overtime"       element={<Overtime/>}/>
          <Route path="attendance/month-close"    element={<ProtectedRoute roles={['admin','director','hr_admin']}><MonthClose/></ProtectedRoute>}/>
          {/* Attendance → Team. The bare path used to render TeamAttendance on
              its own and was linked from nowhere; it now opens the workspace on
              its Team Members tab, so the old URL lands where it always did. */}
          <Route path="attendance/team"           element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><AttendanceTeam/></ProtectedRoute>}/>
          {/* One reportee's attendance, opened from a Reportees card. Declared
              before the :tab catch-all so "user" is never mistaken for a tab. */}
          <Route path="attendance/team/user/:employeeId" element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><ReporteeAttendance/></ProtectedRoute>}/>
          <Route path="attendance/team/:tab"      element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><AttendanceTeam/></ProtectedRoute>}/>
          {/* Attendance configuration lives under Settings now; the old path
              still resolves so links and bookmarks keep working. */}
          <Route path="attendance/configuration/*" element={<Navigate to="/settings/service/attendance" replace />}/>

          {/* ── Time Tracker ─────────────────────────────────────────── */}
          <Route path="time-tracker"             element={<TimeTrackerLanding/>}/>
          <Route path="time-tracker/timelogs"    element={<TimeLogs/>}/>
          <Route path="time-tracker/timesheets"  element={<Timesheets/>}/>
          <Route path="time-tracker/projects"    element={<TimeTrackerProjs/>}/>
          <Route path="time-tracker/project-hours" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ProjectHours/></ProtectedRoute>}/>
          <Route path="time-tracker/schedule"    element={<JobSchedule/>}/>

          {/* ── Leave Tracker ────────────────────────────────────────── */}
          {/* Same orphaned-landing issue as Attendance above: Topbar.jsx's
              getActiveTab already has a dead `p === '/leave-tracker' ->
              '__landing__'` branch for this exact bare path, but it was
              hard-redirected to Summary before anyone could ever land on it.
              The sidebar's own Leave link still points straight at
              /leave-tracker/summary (unchanged) — this only restores the
              bare path itself, for anyone who navigates here directly. */}
          <Route path="leave-tracker"            element={<LeaveTrackerLanding/>}/>
          <Route path="leave-tracker/summary"    element={<LeaveSummary/>}/>
          <Route path="leave-tracker/balance"    element={<LeaveBalance/>}/>
          <Route path="leave-tracker/requests"   element={<LeaveRequests/>}/>
          <Route path="leave-tracker/comp-off"   element={<CompOff/>}/>
          {/* /leave-tracker/team was the Approvals page under a Leave Tracker
              URL — the right URL for the wrong screen, and linked from nowhere.
              It is the Team workspace now (Reportees | On Leave | Leave
              Requests | Compensatory Request), which is what the reference puts
              here; the approval queue stays at /team/approvals. Role-gated
              identically — only admins/managers can view it. */}
          {/* Before the :tab route below, or 'user' is read as a tab name. */}
          <Route path="leave-tracker/team/user/:employeeId" element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><ReporteeLeave/></ProtectedRoute>}/>
          <Route path="leave-tracker/team"       element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><LeaveTrackerTeam/></ProtectedRoute>}/>
          <Route path="leave-tracker/team/:tab"  element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><LeaveTrackerTeam/></ProtectedRoute>}/>
          <Route path="leave-tracker/all"        element={<ProtectedRoute roles={['admin','director','hr_admin']}><LeaveTrackerAdmin/></ProtectedRoute>}/>
          <Route path="leave-tracker/holidays"   element={<Holidays/>}/>
          <Route path="leave-tracker/working-days" element={<Holidays mode="working_day"/>}/>
          {/* The weekend pattern is part of a work calendar now, so the
              standalone screen redirects into it rather than editing the same
              rules from two places. */}
          <Route path="leave-tracker/weekends"   element={<Navigate to="/settings/service/leave/configuration/work-calendar" replace />}/>
          {/* Configuration lives under Reports so the nav resolves it to the
              Reports section; the old Leave Tracker path stays as a redirect. */}
          <Route path="leave-tracker/configuration" element={<Navigate to="/settings/service/leave" replace />}/>

          {/* ── Performance ──────────────────────────────────────────── */}
          <Route path="performance/goals"  element={<PerformanceGoals/>}/>
          <Route path="performance/skills" element={<SkillMatrix/>}/>
          <Route path="performance"        element={<Performance/>}/>

          {/* ── More Services ────────────────────────────────────────── */}
          <Route path="more-services/files"        element={<Documents/>}/>
          {/* Operations workspace + admin Leave Tracker — Super Admin / HR only. */}
          <Route path="more-services/operations"               element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><Operations/></ProtectedRoute>}/>
          <Route path="more-services/operations/leave-tracker" element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><OperationsLeaveTracker/></ProtectedRoute>}/>
          {/* Employee Information carries salary-adjacent and identity fields,
              so it is full access only — not the wider manager set the other
              Operations workspaces allow. */}
          <Route path="more-services/operations/employee-information" element={<ProtectedRoute roles={['admin','director','hr_admin']}><OperationsEmployeeInformation/></ProtectedRoute>}/>
          {/* Approving and rejecting is a different job from administering the
              calendar, and it was reachable from Operations before the Leave
              Tracker took that tile. It gets its own. */}
          <Route path="more-services/operations/leave-approvals" element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge']}><Approvals/></ProtectedRoute>}/>
          {/* Attendance for staff with no login. Full access only — marking is
              one person asserting another person's attendance. */}
          <Route path="more-services/operations/attendance" element={<ProtectedRoute roles={['admin','director','hr_admin']}><OperationsAttendance/></ProtectedRoute>}/>
          {/* Manager is admitted here, unlike the Attendance hub: /roster and
              /shifts/:id/assign have always scoped a manager to their own team
              at the data layer, and the Shifts > General matrix decides whether
              they may edit mapping at all. The route guard would be the third
              gate and the only blunt one. */}
          <Route path="more-services/operations/shift" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><OperationsShift/></ProtectedRoute>}/>
          {/* Moved to Home → Marking Present / Absent; kept so old bookmarks land there. */}
          <Route path="more-services/operations/attendance-marking" element={<Navigate to="/?section=marking" replace/>}/>
          <Route path="more-services/operations/permission-usage" element={<ProtectedRoute roles={['admin','director','hr_admin']}><PermissionUsage/></ProtectedRoute>}/>
          <Route path="more-services/operations/conference" element={<ProtectedRoute roles={['admin','director','hr_admin']}><Conference/></ProtectedRoute>}/>
          <Route path="more-services/travel"       element={<Travel/>}/>
          <Route path="more-services/assets"       element={<Assets/>}/>
          <Route path="more-services/concerns"     element={<Concerns/>}/>
          <Route path="more-services/desks"        element={<Desks/>}/>
          <Route path="more-services/learning"     element={<Learning/>}/>
          <Route path="more-services/perks"        element={<Perks/>}/>
          <Route path="more-services/compensation" element={<Compensation/>}/>
          <Route path="more-services/hr-letters"   element={<HRLetters/>}/>
          <Route path="more-services/hr-letters/my-letters" element={<MyLetters/>}/>
          <Route path="more-services/hr-letters/issue" element={<ProtectedRoute roles={['admin','director','hr_admin']}><IssueLetters/></ProtectedRoute>}/>
          <Route path="more-services/hr-letters/templates" element={<ProtectedRoute roles={['admin','director','hr_admin']}><LetterTemplates/></ProtectedRoute>}/>

          {/* ── Reports / Admin ──────────────────────────────────────── */}
          <Route path="reports/insights"   element={<ProtectedRoute roles={['admin','director','hr_admin']}><InsightsLab/></ProtectedRoute>}/>
          <Route path="reports"            element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ReportsLanding/></ProtectedRoute>}/>
          <Route path="reports/attendance" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><Reports/></ProtectedRoute>}/>

          {/* ── Reports catalog — Employee Information ─────────────────── */}
          <Route path="reports/employee/dashboard"       element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><EmployeeDashboard/></ProtectedRoute>}/>
          <Route path="reports/employee/headcount"       element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><Headcount/></ProtectedRoute>}/>
          <Route path="reports/employee/addition-trend"  element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><TrendReportPage {...ReportConfigs.additionTrendConfig}/></ProtectedRoute>}/>
          <Route path="reports/employee/attrition-trend" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><TrendReportPage {...ReportConfigs.attritionTrendConfig}/></ProtectedRoute>}/>
          <Route path="reports/employee/distribution"    element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><Distribution/></ProtectedRoute>}/>
          <Route path="reports/employee/diversity"       element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><Diversity/></ProtectedRoute>}/>
          <Route path="reports/employee/experience-exit" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ExperienceExit/></ProtectedRoute>}/>
          <Route path="reports/employee/exit-interview-analytics" element={<ProtectedRoute roles={['admin','director','hr_admin','manager','team_incharge','team_member']}><ExitInterviewAnalytics/></ProtectedRoute>}/>

          {/* ── Reports catalog — Leave Tracker ─────────────────────────── */}
          <Route path="reports/leave/daily-status"        element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><DailyLeaveStatus/></ProtectedRoute>}/>
          <Route path="reports/leave/resource-availability" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ResourceAvailability/></ProtectedRoute>}/>
          <Route path="reports/leave/balance"             element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><LeaveBalanceReport/></ProtectedRoute>}/>
          <Route path="reports/leave/booked-balance"      element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><BookedBalance/></ProtectedRoute>}/>
          <Route path="reports/leave/type-summary"        element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><LeaveTypeSummary/></ProtectedRoute>}/>
          <Route path="reports/leave/encashment"          element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><LeaveEncashmentDetails/></ProtectedRoute>}/>
          <Route path="reports/leave/lop"                 element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><LossOfPay/></ProtectedRoute>}/>
          <Route path="reports/leave/payroll-export"      element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><LeavePayrollExport/></ProtectedRoute>}/>

          {/* ── Reports catalog — Attendance ─────────────────────────────── */}
          <Route path="reports/attendance/daily-status"          element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><AttendanceDailyStatus/></ProtectedRoute>}/>
          <Route path="reports/attendance/early-late"            element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><EarlyLateCheckInOut/></ProtectedRoute>}/>
          <Route path="reports/attendance/present-absent"        element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><PresentAbsentStatus/></ProtectedRoute>}/>
          <Route path="reports/attendance/hours-breakup"        element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><PresenceHoursBreakup/></ProtectedRoute>}/>
          <Route path="reports/attendance/payroll-export"       element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><AttendancePayrollData/></ProtectedRoute>}/>
          <Route path="reports/attendance/muster-roll"           element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><MusterRoll/></ProtectedRoute>}/>
          <Route path="reports/attendance/consecutive-absences"  element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ConsecutiveAbsences/></ProtectedRoute>}/>
          <Route path="reports/attendance/expected-vs-worked"    element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ExpectedVsWorked/></ProtectedRoute>}/>

          <Route path="daily-attendance" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><DailyAttendance/></ProtectedRoute>}/>
          {/* Reports and the command palette both link to a bare /payroll,
              which never had a route — the same redirect leave-tracker uses.
              Landing on the run screen, which is admin-gated below. */}
          <Route path="payroll"                element={<Navigate to="/payroll/my" replace/>}/>
          <Route path="payroll/pay-groups" element={<ProtectedRoute roles={['admin','director','hr_admin']}><PayGroups/></ProtectedRoute>}/>
          <Route path="payroll/bank-transfers" element={<ProtectedRoute roles={['admin','director','hr_admin']}><BankTransfers/></ProtectedRoute>}/>
          <Route path="payroll/lop-correction" element={<ProtectedRoute roles={['admin','director','hr_admin']}><LopCorrection/></ProtectedRoute>}/>
          <Route path="payroll/lwf" element={<ProtectedRoute roles={['admin','director','hr_admin']}><LwfPage/></ProtectedRoute>}/>
          <Route path="payroll/opening-balances" element={<ProtectedRoute roles={['admin','director','hr_admin']}><OpeningBalances/></ProtectedRoute>}/>
          <Route path="payroll/parallel-test" element={<ProtectedRoute roles={['admin','director','hr_admin']}><ParallelTest/></ProtectedRoute>}/>
          <Route path="payroll/setup"          element={<ProtectedRoute roles={['admin','director','hr_admin']}><PayrollSetup/></ProtectedRoute>}/>
          <Route path="payroll/run"            element={<ProtectedRoute roles={['admin','director','hr_admin']}><PayrollRun/></ProtectedRoute>}/>
          <Route path="payroll/compliance-calendar" element={<ProtectedRoute roles={['admin','director','hr_admin']}><ComplianceCalendar/></ProtectedRoute>}/>
          <Route path="payroll/ctc-calculator"    element={<ProtectedRoute roles={['admin','director','hr_admin']}><CtcCalculator/></ProtectedRoute>}/>
          <Route path="payroll/safety"         element={<ProtectedRoute roles={['admin','director','hr_admin']}><RunSafety/></ProtectedRoute>}/>
          <Route path="payroll/my"             element={<MyPayroll/>}/>
          <Route path="payroll/team"           element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><TeamPayroll/></ProtectedRoute>}/>
          <Route path="payroll/tax-declaration" element={<TaxDeclaration/>}/>
          <Route path="payroll/declarations"   element={<ProtectedRoute roles={['admin','director','hr_admin']}><DeclarationApprovals/></ProtectedRoute>}/>
          <Route path="payroll/pf-ecr"         element={<ProtectedRoute roles={['admin','director','hr_admin']}><PfEcr/></ProtectedRoute>}/>
          <Route path="payroll/compliance"     element={<ProtectedRoute roles={['admin','director','hr_admin']}><ComplianceReports/></ProtectedRoute>}/>
          <Route path="payroll/adjustments"    element={<ProtectedRoute roles={['admin','director','hr_admin']}><Adjustments/></ProtectedRoute>}/>
          <Route path="payroll/loans"          element={<ProtectedRoute roles={['admin','director','hr_admin']}><Loans/></ProtectedRoute>}/>
          <Route path="payroll/tax-slabs"      element={<ProtectedRoute roles={['admin','director','hr_admin']}><TaxSlabs/></ProtectedRoute>}/>
          <Route path="payroll/wage-rules"     element={<ProtectedRoute roles={['admin','director','hr_admin']}><WageRules/></ProtectedRoute>}/>
          <Route path="payroll/templates"      element={<ProtectedRoute roles={['admin','director','hr_admin']}><SalaryTemplates/></ProtectedRoute>}/>
          <Route path="payroll/increments"     element={<ProtectedRoute roles={['admin','director','hr_admin']}><Increments/></ProtectedRoute>}/>
          <Route path="payroll/increment-planning" element={<ProtectedRoute roles={['admin','director','hr_admin']}><IncrementPlanning/></ProtectedRoute>}/>
          <Route path="payroll/settings"       element={<ProtectedRoute roles={['admin','director','hr_admin']}><ComplianceSettings/></ProtectedRoute>}/>
          <Route path="payroll/declaration-windows" element={<ProtectedRoute roles={['admin','director','hr_admin']}><DeclarationWindows/></ProtectedRoute>}/>
          {/* Employee management — HR / Super Admin only. Team Leads view their
              team via Team Space / Org Chart, not this admin page. */}
          <Route path="employees"    element={<ProtectedRoute roles={['admin','director','hr_admin']}><Employees/></ProtectedRoute>}/>
          {/* Read-only profile of any colleague — reachable from the eye
              button on the Employee/Department tree popups. The backend
              GET /api/employees/:id returns the full record to self and
              full-access callers and a thin one to everybody else. */}
          <Route path="employees/:id" element={<EmployeeProfile/>}/>
          <Route path="employee-records" element={<ProtectedRoute roles={['admin','director','hr_admin']}><EmployeeRecordsSettings/></ProtectedRoute>}/>
          {/* Onboarding creates employees — full-access only (no manager CRUD). */}
          <Route path="registrations"element={<ProtectedRoute roles={['admin','director','hr_admin']}><Registrations/></ProtectedRoute>}/>
          {/* Change history. Same roles as the configuration screens it records —
              anyone who can read who changed a policy can already change it. */}
          <Route path="audit"        element={<ProtectedRoute roles={['admin','director','hr_admin']}><AuditLog/></ProtectedRoute>}/>
          <Route path="shifts"       element={<ProtectedRoute roles={['admin','director','hr_admin']}><Shifts/></ProtectedRoute>}/>
          {/* Anybody can ask to change their own shift; the route itself
              scopes who may approve one. */}
          <Route path="shift-change" element={<ShiftChange/>}/>
          <Route path="shift-roster" element={<ProtectedRoute roles={['admin','director','hr_admin','manager']}><ShiftRoster/></ProtectedRoute>}/>

          {/* ── Other ────────────────────────────────────────────────── */}
          <Route path="help"           element={<Help/>}/>
          <Route path="documents"      element={<Documents/>}/>
          <Route path="benefits"       element={<Benefits/>}/>
          <Route path="chat"           element={<Chat/>}/>
          <Route path="exit"           element={<ExitManagement/>}/>
          <Route path="leave"          element={<Navigate to="/leave-tracker/requests" replace/>}/>
          <Route path="timesheets"     element={<Navigate to="/time-tracker/timesheets" replace/>}/>
          <Route path="wfh"            element={<WFHRequests/>}/>
          <Route path="comp-off"       element={<Navigate to="/leave-tracker/comp-off" replace/>}/>
          <Route path="leave-calendar" element={<Navigate to="/calendar" replace/>}/>
          <Route path="leave-encashment" element={<LeaveEncashment/>}/>
          <Route path="projects"       element={<Navigate to="/team/projects" replace/>}/>
          <Route path="api-connections"element={<ProtectedRoute roles={['admin','director','hr_admin']}><ApiConnections/></ProtectedRoute>}/>
          <Route path="my-apps"          element={<MyApps/>}/>
          {/* Settings is a hub of services. Each tile opens a workspace with
              its own tab bar and section rail; the workspace routes itself from
              serviceCatalog, so these three paths cover every service. */}
          <Route path="settings" element={<ProtectedRoute roles={['admin','director','hr_admin']}><ServiceHub/></ProtectedRoute>}/>
          <Route path="settings/features" element={<ProtectedRoute roles={['admin','director','hr_admin']}><FeatureFlagsSettings/></ProtectedRoute>}/>
          <Route path="settings/service/:serviceKey" element={<ProtectedRoute roles={['admin','director','hr_admin']}><ServiceWorkspace/></ProtectedRoute>}/>
          <Route path="settings/service/:serviceKey/:tabKey" element={<ProtectedRoute roles={['admin','director','hr_admin']}><ServiceWorkspace/></ProtectedRoute>}/>
          <Route path="settings/service/:serviceKey/:tabKey/:sectionKey" element={<ProtectedRoute roles={['admin','director','hr_admin']}><ServiceWorkspace/></ProtectedRoute>}/>

          {/* Everything the old single-page Settings screen held moved to the
              service that owns it. These keep old links and bookmarks working. */}
          <Route path="settings/leave-policy" element={<Navigate to="/settings/service/leave/configuration/leave-policy" replace />}/>
          <Route path="settings/comp-off-policy" element={<Navigate to="/settings/service/leave/configuration/comp-off-policy" replace />}/>
          <Route path="settings/pay-periods" element={<Navigate to="/settings/service/leave/configuration/pay-periods" replace />}/>
          <Route path="reports/configuration/*" element={<Navigate to="/settings/service/leave" replace />}/>
        </Route>

        <Route path="*" element={<Navigate to="/" replace/>}/>
      </Routes>
    </Suspense>
  );
};

export default function App() {
  return (
      <AuthProvider>
        {/* Reads the organisation's 12/24-hour and date format once, so every
            screen writes a time the same way instead of each choosing. */}
        <LocaleProvider>
        <FeatureFlagsProvider>
        <FunctionAccessProvider>
          <WeekendRulesProvider>
            <AttendanceProvider>
              <ChatProvider>
                {/* Single global Toaster — every toast.success/error/() call
                    across the app renders through this one instance, so this
                    is the one place that controls position/styling for all
                    of them.
                    Top-centre, not viewport-centre: a prior pass pinned the
                    container to the exact middle of the screen, which sat on
                    top of page content. `top` here is max(150px, 16%) of the
                    viewport — 150px clears the tallest header+sub-nav bar
                    measured in this app (~138px) with margin, and 16% keeps
                    it from drifting too far down on very tall screens. z-index
                    stays above every modal/overlay in the app (highest found:
                    GuidedTour's 10000), so a toast is never hidden behind one. */}
                <Toaster
                  position="top-center"
                  gutter={10}
                  containerStyle={{ top: 70, zIndex: 10010 }}
                  toastOptions={{
                    duration: 4000,
                    // Errors deserve more dwell time — 4s isn't enough to read one.
                    error: { duration: 7000 },
                    success: { duration: 4000 },
                  }}
                >
                  {(t) => <StoryToast t={t} />}
                </Toaster>
                <AppRoutes/>
                <ConfirmHost/>
                <StackLabels/>
                <WelcomeSplash/>
              </ChatProvider>
            </AttendanceProvider>
          </WeekendRulesProvider>
        </FunctionAccessProvider>
        </FeatureFlagsProvider>
        </LocaleProvider>
      </AuthProvider>
  );
}
