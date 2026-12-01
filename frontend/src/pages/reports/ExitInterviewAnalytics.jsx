import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ShieldAlert } from 'lucide-react';
import api from '../../utils/api';
import ReportShell from './ReportShell';
import DonutWithStats from './DonutWithStats';

/* Exit Interview Analytics — section 10 of the spec, built only against what
 * GET /exit-interview/exit-analytics/summary actually computes (Phase 4F
 * added separationType/dateFrom/dateTo/tenureBand filters and the
 * secondaryReasons/avgRatingByQuestion/attritionRate/noDuesRecoveryTotal/
 * noticePeriodCompliance/cycleTimePerStageDays/stuckExitsCount/
 * sensitiveFlags metrics this page now renders). The endpoint itself IS the
 * authorization: HR/HR_HEAD get every completed exit, anyone else only the
 * exits where they are the division head on record, and either way
 * breakdowns under 5 are suppressed before they ever reach this page. There
 * is nothing for this screen to re-check or re-hide. `sensitiveFlags` comes
 * back null for everyone except HR_HEAD (admin/director) — the one metric
 * even "full" HR access doesn't get, per the spec's own line for that row.
 *
 * org is not a filter here — this app is confirmed single-tenant, nothing in
 * the schema has an org_id to filter by. A `divisionHeadId` filter exists on
 * the API for drill-down but isn't exposed as a picker here — there's no
 * person-picker component on this page already to reuse, and a free-text
 * UUID field would be worse UX than no control at all; HR can still reach it
 * directly via the API if needed. */

const CATEGORY_LABEL = (c) => String(c || '').replace(/_/g, ' ');
const SEPARATION_TYPES = ['RESIGNATION', 'TERMINATION', 'RETIREMENT', 'END_OF_CONTRACT', 'ABSCONDING', 'DEATH'];
const TENURE_BANDS = ['0-1', '1-3', '3-5', '5-10', '10+'];
const STAGE_LABEL = (k) => ({
  hr_initiation: 'HR Initiation', employee_interview: 'Employee Exit Interview',
  reporting_authority: 'Reporting Authority', handover: 'Handover', no_dues: 'Division Head / No Dues',
  final_hr_approval: 'Final HR Approval',
  // 8-stage restructuring (v2) — the cycle-time-per-stage query groups by
  // whatever stage_key exists with no hard-coded list, so v2 rows show up
  // here automatically once reports complete; these just give them a label
  // instead of falling through to CATEGORY_LABEL's raw-key humanization.
  hr_initiation_v2: 'HR Initiation', employee_exit_interview_v2: 'Employee Exit Interview',
  tl_review: 'TL Review', taking_over_associate: 'Taking-Over Associate',
  reporting_authority_review_v2: 'Reporting Authority', handover_v2: 'Handover',
  hr_approval: 'HR Approval', division_head_final: 'Division Head / Final Approval',
}[k] || CATEGORY_LABEL(k));

function StatTile({ label, value, hint }) {
  return (
    <div className="border border-slate-100 rounded-xl p-4">
      <p className="text-[12.5px] text-slate-500">{label}</p>
      <p className="text-[26px] font-semibold text-slate-800 mt-1">{value ?? '—'}</p>
      {hint && <p className="text-[11.5px] text-slate-400 mt-1">{hint}</p>}
    </div>
  );
}

function RatingBars({ rows }) {
  if (!rows.length) return <div className="text-center py-10 text-slate-400 text-[13px]">No data</div>;
  return (
    <div className="p-5 space-y-3">
      {rows.map(r => (
        <div key={r.category} className="flex items-center gap-3">
          <span className="w-44 flex-shrink-0 text-[13px] text-slate-600 truncate" title={CATEGORY_LABEL(r.category)}>
            {CATEGORY_LABEL(r.category)}
          </span>
          <div className="flex-1 h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-brand-500 rounded-full" style={{ width: `${(Number(r.avg_rating) / 5) * 100}%` }} />
          </div>
          <span className="w-20 flex-shrink-0 text-right text-[13px] font-medium text-slate-700 tabular-nums">
            {Number(r.avg_rating).toFixed(2)} / 5
          </span>
          <span className="w-14 flex-shrink-0 text-right text-[11.5px] text-slate-400">n={r.n}</span>
        </div>
      ))}
    </div>
  );
}

export default function ExitInterviewAnalytics() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [filters, setFilters] = useState({ separationType: '', tenureBand: '', dateFrom: '', dateTo: '' });

  useEffect(() => {
    setLoading(true);
    const params = {};
    if (filters.separationType) params.separationType = filters.separationType;
    if (filters.tenureBand) params.tenureBand = filters.tenureBand;
    if (filters.dateFrom) params.dateFrom = filters.dateFrom;
    if (filters.dateTo) params.dateTo = filters.dateTo;
    api.get('/exit-interview/exit-analytics/summary', { params })
      .then(r => setData(r.data.data))
      .catch(err => toast.error(err.response?.data?.message || 'Could not load exit interview analytics'))
      .finally(() => setLoading(false));
  }, [filters.separationType, filters.tenureBand, filters.dateFrom, filters.dateTo]);

  const setFilter = (key, value) => setFilters(f => ({ ...f, [key]: value }));
  const clearFilters = () => setFilters({ separationType: '', tenureBand: '', dateFrom: '', dateTo: '' });
  const hasFilters = Object.values(filters).some(Boolean);

  const filterBar = (
    <div className="flex flex-wrap items-end gap-3 px-5 pt-5">
      <div>
        <label className="block text-[11.5px] text-slate-500 mb-1">Separation type</label>
        <select value={filters.separationType} onChange={e => setFilter('separationType', e.target.value)}
          className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-700">
          <option value="">All</option>
          {SEPARATION_TYPES.map(t => <option key={t} value={t}>{CATEGORY_LABEL(t)}</option>)}
        </select>
      </div>
      <div>
        <label className="block text-[11.5px] text-slate-500 mb-1">Tenure band</label>
        <select value={filters.tenureBand} onChange={e => setFilter('tenureBand', e.target.value)}
          className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-700">
          <option value="">All</option>
          {TENURE_BANDS.map(b => <option key={b} value={b}>{b} yrs</option>)}
        </select>
      </div>
      <div>
        <label className="block text-[11.5px] text-slate-500 mb-1">Last working day from</label>
        <input type="date" value={filters.dateFrom} onChange={e => setFilter('dateFrom', e.target.value)}
          className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-700" />
      </div>
      <div>
        <label className="block text-[11.5px] text-slate-500 mb-1">to</label>
        <input type="date" value={filters.dateTo} onChange={e => setFilter('dateTo', e.target.value)}
          className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-700" />
      </div>
      {hasFilters && (
        <button onClick={clearFilters} className="text-[12.5px] text-brand-600 hover:text-brand-700 font-medium pb-1.5">
          Clear filters
        </button>
      )}
    </div>
  );

  if (!loading && data?.suppressed) {
    return (
      <ReportShell title="Exit Interview Analytics" loading={false}>
        {filterBar}
        <div className="p-10 flex flex-col items-center text-center gap-3 text-slate-500">
          <ShieldAlert size={28} className="text-slate-400" />
          <p className="text-[14.5px] font-medium text-slate-700">Not enough exits to show a breakdown</p>
          <p className="text-[13px] max-w-md">
            To protect anyone's individual answers from being identified, this view only shows data once there are at least
            5 completed exits in scope for your role{hasFilters ? ', within the filters applied above' : ''}.
          </p>
        </div>
      </ReportShell>
    );
  }

  const reasons = (data?.reasons || []).map(r => ({ label: CATEGORY_LABEL(r.reason), count: r.n }));
  const secondaryReasons = (data?.secondaryReasons || []).map(r => ({ label: CATEGORY_LABEL(r.reason), count: r.n }));
  const attrition = (data?.attritionClass || []).map(r => ({ label: CATEGORY_LABEL(r.attrition_class), count: r.n }));
  const questionRows = (data?.avgRatingByQuestion || []).map(r => ({ category: `${r.code} — ${r.text}`, avg_rating: r.avg_rating, n: r.n }));
  const cycleRows = (data?.cycleTimePerStageDays || []).map(r => ({ category: STAGE_LABEL(r.stageKey), avg_rating: r.avgDays, n: r.n }));

  return (
    <ReportShell title="Exit Interview Analytics" loading={loading}>
      <div className="space-y-6">
        {filterBar}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 px-5">
          <StatTile label="Completed exits in scope" value={data?.total ?? '—'} />
          <StatTile label="Attrition rate" value={data?.attritionRatePctOfCurrentHeadcount != null ? `${data.attritionRatePctOfCurrentHeadcount}%` : '—'} hint="% of current headcount" />
          <StatTile label="eNPS" value={data?.enps ?? '—'} hint="Promoters (9–10) minus detractors (0–6)" />
          <StatTile label="Average tenure" value={data?.avgTenureYears != null ? `${data.avgTenureYears} yrs` : '—'} />
          <StatTile label="No-dues cleared / N-A" value={data?.noDuesClearedFraction != null ? `${data.noDuesClearedFraction}%` : '—'} />
          <StatTile label="No-dues recovery total" value={data?.noDuesRecoveryTotal ? `₹${Number(data.noDuesRecoveryTotal.amount).toLocaleString('en-IN')}` : '—'} hint={data?.noDuesRecoveryTotal ? `${data.noDuesRecoveryTotal.count} item(s)` : null} />
          <StatTile label="Notice-period compliance" value={data?.noticePeriodCompliance ? `${data.noticePeriodCompliance.compliantPct}%` : '—'} hint={data?.noticePeriodCompliance ? `${data.noticePeriodCompliance.applicableCount} with a set notice end date` : 'No employee has a notice period end date set'} />
          <StatTile label="Stuck exits" value={data?.stuckExitsCount ?? '—'} hint="Open stage pending 4+ days" />
          {data?.sensitiveFlags && (
            <StatTile label="Sensitive flags" value={data.sensitiveFlags.count} hint={`${data.sensitiveFlags.closedCount} closed${data.sensitiveFlags.avgClosureDays != null ? `, avg ${data.sensitiveFlags.avgClosureDays}d to close` : ''} — HR Head only`} />
          )}
        </div>

        <div>
          <h3 className="text-[15px] font-semibold text-slate-800 px-5">Primary reason for leaving</h3>
          {reasons.length ? <DonutWithStats data={reasons} stats={reasons.map(r => ({ label: r.label, value: r.count }))} /> : (
            <div className="text-center py-10 text-slate-400 text-[13px]">No data</div>
          )}
        </div>

        {secondaryReasons.length > 0 && (
          <div>
            <h3 className="text-[15px] font-semibold text-slate-800 px-5">Secondary reasons for leaving (overlay)</h3>
            <DonutWithStats data={secondaryReasons} stats={secondaryReasons.map(r => ({ label: r.label, value: r.count }))} donut={false} />
          </div>
        )}

        <div>
          <h3 className="text-[15px] font-semibold text-slate-800 px-5">Average survey rating by category</h3>
          <RatingBars rows={data?.avgRatingByCategory || []} />
        </div>

        <div>
          <h3 className="text-[15px] font-semibold text-slate-800 px-5">Average survey rating by question</h3>
          <RatingBars rows={questionRows} />
        </div>

        <div>
          <h3 className="text-[15px] font-semibold text-slate-800 px-5">Process cycle time per stage</h3>
          <p className="text-[12px] text-slate-400 px-5 -mt-1">Average days from a stage unlocking to it being approved. Bar length is relative to a 5-day scale, not the 0–5 rating scale above.</p>
          {cycleRows.length ? (
            <div className="p-5 space-y-3">
              {cycleRows.map(r => (
                <div key={r.category} className="flex items-center gap-3">
                  <span className="w-44 flex-shrink-0 text-[13px] text-slate-600 truncate" title={r.category}>{r.category}</span>
                  <div className="flex-1 h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div className="h-full bg-brand-500 rounded-full" style={{ width: `${Math.min(100, (Number(r.avg_rating) / 5) * 100)}%` }} />
                  </div>
                  <span className="w-20 flex-shrink-0 text-right text-[13px] font-medium text-slate-700 tabular-nums">{Number(r.avg_rating).toFixed(2)}d</span>
                  <span className="w-14 flex-shrink-0 text-right text-[11.5px] text-slate-400">n={r.n}</span>
                </div>
              ))}
            </div>
          ) : <div className="text-center py-10 text-slate-400 text-[13px]">No data</div>}
        </div>

        <div>
          <h3 className="text-[15px] font-semibold text-slate-800 px-5">Attrition classification</h3>
          {attrition.length ? <DonutWithStats data={attrition} stats={attrition.map(r => ({ label: r.label, value: r.count }))} donut={false} /> : (
            <div className="text-center py-10 text-slate-400 text-[13px]">No data</div>
          )}
        </div>

        <p className="text-[12px] text-slate-400 px-5 pb-4 border-t border-slate-100 pt-4">
          Attrition rate is exits as a percentage of today's headcount, not a historical average headcount this schema
          doesn't track. Notice-period compliance only counts employees who have a notice period end date set in their
          profile — this app has no single company-wide notice-period policy to fall back to. A division filter exists on
          the API (divisionHeadId) but has no picker on this page.
        </p>
      </div>
    </ReportShell>
  );
}
