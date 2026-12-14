# NXT People: build plan in 4 phases

This plan is built from a gap check of the feature plan against the code on 2026-12-07.
Only features that are missing or partly built are listed; everything already in the
app is left out. Tick a box when the feature is built and tested.

Rule for every phase: every legal number (tax, wage limits, rates, days) is a setting
that HR can change, never written into code.

## Phase 1: Payroll and legal correctness
Wrong pay or a missed legal rule costs money and penalties, so this comes first.

- [x] TDS: new-regime standard deduction ₹75,000, rebate up to ₹12 lakh, marginal relief (settings per financial year)
- [x] Minimum wage check on salary setup (rates per state and skill level, as settings)
- [x] Half-of-pay wage check (basic + DA at least 50% of total pay)
- [~] Gratuity calculation (15/26 × last basic + DA × years; 5 years permanent, 1 year fixed-term)
- [x] Final settlement auto-calculation in Exit (salary to last day, leave payout, gratuity, notice recovery, loans)
- [x] Final settlement 2-working-day deadline alert
- [ ] Leave after 180 days worked (1 day per 20 days worked)
- [ ] Year-end leave: carry forward up to 30 days, pay out the rest through payroll
- [ ] Overtime: request with consent, manager approval, paid at 2× through payroll
- [ ] PF ECR upload file, ESI upload file
- [ ] Form 24Q quarterly data, Form 16 (Part B) PDF for every employee
- [ ] Labour welfare fund (state rates as settings)
- [ ] Compliance due-date calendar with reminders

## Phase 2: My Pay and employee records
- [x] Investment proof upload with HR verification (Form 12BB)
- [x] Previous employer income for new joiners
- [x] Rent (HRA) exemption calculator
- [x] Form 16 download and yearly salary statement in My Pay
- [x] Payslip line explanations
- [x] Salary credited alert
- [x] Salary advance request and recovery
- [x] Nominees on the employee record
- [x] Career timeline tab on the profile
- [x] Document and visa expiry reminders
- [x] Branch or company transfer action with history
- [x] Rehire action linking the old record
- [x] Custom fields on the employee record
- [x] Letter templates with bulk generation; relieving letter issued automatically at exit
- [x] E-signature (click-to-sign with audit trail)

## Phase 3: Attendance, leave and approvals
- [ ] Selfie check-in
- [ ] Offline check-in (saved on the phone, sent later with the real time)
- [ ] Break punches and minimum hours
- [ ] Kiosk / QR check-in
- [ ] Night and shift allowance into payroll
- [ ] Night-shift consent and cab record for women
- [ ] Weekly day-off warning in the roster
- [ ] Shift swap with a colleague
- [ ] Drag-and-drop team roster planner
- [ ] Pick-your-own optional holidays (N per year)
- [ ] Life-event leave types with eligibility (maternity, paternity, adoption, marriage, bereavement)
- [ ] Birthday leave
- [ ] Long-weekend planner and future balance
- [ ] Calendar sync (iCal feed for approved leave)
- [ ] One-tap approve or reject from email
- [ ] Single approvals inbox for every request type
- [ ] CTC calculator, pay groups, statutory bonus, VPF and NPS

## Phase 4: Growth, benefits and insights
- [ ] Review cycles (self, manager, peer) and calibration
- [ ] Promotions with letters, improvement plans, 1:1 meetings, career paths
- [ ] Reward points
- [ ] Health insurance and e-card, wellbeing check-in, night cab booking, flexible benefits
- [ ] Custom report builder, manager morning brief, unusual-activity alerts
- [ ] Microsoft login, phone OTP login
- [ ] Salary view log, scheduled clean-up of old personal data
- [ ] Tamil language
- [ ] Phone app (installable web app first)
