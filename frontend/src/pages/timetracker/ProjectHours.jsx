import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Gauge, Loader2, Download, AlertTriangle, Briefcase, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import '../onboarding/onboarding.css';
import { Page, PageHeader, Panel, Empty, Avatar, btnGhost, seg, Loading } from '../../components/page/Kit';
import { errMsg, fmtDate } from '../../components/page/Modal';
import BackButton from '../../components/BackButton';

/* Project hours against attendance.
 * What people logged on projects, set beside the hours they were actually
 * there — so unlogged time, over-logging and time logged on days with no
 * attendance are visible. A report only: it never changes a log. */

const Spin = () => <Loading cards={4} />;
const iso = (d) => d.toLocaleDateString('en-CA');

function presetRange(k) {
  const now = new Date();
  if (k === 'week') { const s = new Date(now); s.setDate(now.getDate() - ((now.getDay() + 6) % 7)); return [iso(s), iso(now)]; }
  if (k === 'last') { const s = new Date(now.getFullYear(), now.getMonth() - 1, 1); return [iso(s), iso(new Date(now.getFullYear(), now.getMonth(), 0))]; }
  return [iso(new Date(now.getFullYear(), now.getMonth(), 1)), iso(now)];
}

export default function ProjectHours() {
  const [preset, setPreset] = useState('month');
  const [range, setRange] = useState(presetRange('month'));
  const [projectId, setProjectId] = useState('');
  const [projects, setProjects] = useState([]);
  const [data, setData] = useState(null);

  useEffect(() => { api.get('/projects', { params: { limit: 100 } }).then(r => setProjects(r.data.data || [])).catch(() => {}); }, []);
  const load = useCallback(() => {
    setData(null);
    api.get('/project-hours', { params: { from: range[0], to: range[1], projectId: projectId || undefined } })
      .then(r => setData(r.data.data)).catch(e => { toast.error(errMsg(e, 'Could not load')); setData({ summary: {}, projects: [], persons: [], flags: [] }); });
  }, [range, projectId]);
  useEffect(load, [load]);

  const pick = (k) => { setPreset(k); setRange(presetRange(k)); };
  const maxH = useMemo(() => Math.max(1, ...(data?.projects || []).map(p => p.hours)), [data]);

  const exportCsv = () => {
    const rows = [['Employee', 'ID', 'Department', 'Attended h', 'Logged h', 'Unlogged h', 'Utilisation %', 'Flagged days']]
      .concat((data?.persons || []).map(p => [p.name, p.code, p.department || '', p.attended, p.logged, p.unlogged, p.utilisation ?? '', p.flaggedDays]));
    const csv = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `project-hours-${range[0]}-to-${range[1]}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };

  const S = data?.summary || {};
  return (
    <Page>
      <BackButton to="/time-tracker" label="Time Tracker" />
      <PageHeader eyebrow="Time Tracker" title="Project hours" subtitle="Hours logged on projects, set against the hours people were actually in."
        actions={<div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-xl bg-[#f4f4f8] p-1">
            {[['week', 'This week'], ['month', 'This month'], ['last', 'Last month']].map(([k, l]) => <button key={k} onClick={() => pick(k)} className={seg(preset === k)}>{l}</button>)}
          </div>
          <select value={projectId} onChange={e => setProjectId(e.target.value)} className="h-10 rounded-xl border border-[#e6e6ee] px-3 text-[13px] bg-white max-w-[220px]">
            <option value="">All projects</option>
            {projects.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
          </select>
          <button onClick={exportCsv} disabled={!data?.persons?.length} className={btnGhost}><Download size={14} /> CSV</button>
        </div>} />
      <p className="text-[12px] text-[#8a8a98] -mt-3">{fmtDate(range[0])} – {fmtDate(range[1])}</p>

      {!data ? <Spin /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Hours logged', `${S.logged ?? 0} h`, `${S.people ?? 0} people`, '#17113d', 'bg-white border-[#ececf3]'],
              ['Hours attended', `${S.attended ?? 0} h`, 'same people, same dates', '#17113d', 'bg-white border-[#ececf3]'],
              ['Logged vs attended', S.utilisation != null ? `${S.utilisation}%` : '—', `${S.billable ?? 0} h billable`, '#1f5a35', 'bg-[#e8f5ec] border-[#cfe8d6]'],
              ['Days to check', String(S.flaggedDays ?? 0), 'over-logged or no attendance', S.flaggedDays ? '#a02828' : '#17113d', S.flaggedDays ? 'bg-[#fdecec] border-[#f6c9c9]' : 'bg-white border-[#ececf3]'],
            ].map(([l, v, sub, c, cls]) => (
              <div key={l} className={`rounded-2xl border p-4 ${cls}`}><span className="text-[12px] text-[#8a8a98]">{l}</span><b className="block text-[24px]" style={{ color: c }}>{v}</b><span className="text-[11.5px] text-[#8a8a98]">{sub}</span></div>))}
          </div>

          {data.persons.length === 0 ? <Empty icon={Gauge} title="No time logged in this period" text="Once people log time against projects, you will see it here next to their attendance." /> : (
            <div className="grid lg:grid-cols-[1fr_340px] gap-4 items-start">
              <Panel title="By person" subtitle="Logged hours as a share of attended hours" right={<Users size={16} className="text-[#9a9aa8]" />}>
                <div className="overflow-x-auto"><table className="stack-table w-full text-[13px] min-w-[560px]">
                  <thead><tr className="text-left text-[#8a8a98] border-y border-[#f0f0f5]">
                    <th className="px-5 py-2 font-medium">Person</th><th className="px-3 py-2 font-medium text-right">Attended</th><th className="px-3 py-2 font-medium text-right">Logged</th>
                    <th className="px-3 py-2 font-medium w-[150px]">Logged vs attended</th><th className="px-3 py-2 pr-5 font-medium text-right">To check</th></tr></thead>
                  <tbody className="divide-y divide-[#f0f0f5]">
                    {data.persons.map(p => (
                      <tr key={p.employeeId}>
                        <td className="px-5 py-2.5"><div className="flex items-center gap-2.5"><Avatar first={p.name.split(' ')[0]} last={p.name.split(' ')[1] || ''} size={30} />
                          <div><b className="text-[#17113d]">{p.name}</b><span className="block text-[11.5px] text-[#8a8a98]">{p.department || p.code}</span></div></div></td>
                        <td className="px-3 py-2.5 text-right text-[#4a4a5a]">{p.attended} h</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-[#17113d]">{p.logged} h</td>
                        <td className="px-3 py-2.5">
                          {p.utilisation == null ? <span className="text-[#b08a2a] text-[12px]">No attendance</span> : (
                            <div className="flex items-center gap-2"><div className="flex-1 h-1.5 rounded-full bg-[#eeeef4] overflow-hidden"><div className={`h-full ${p.utilisation > 100 ? 'bg-[#d94a4a]' : 'bg-[#2f8f4e]'}`} style={{ width: `${Math.min(100, p.utilisation)}%` }} /></div>
                              <span className="text-[12px] w-9 text-right text-[#4a4a5a]">{p.utilisation}%</span></div>)}
                        </td>
                        <td className="px-3 py-2.5 pr-5 text-right">{p.flaggedDays ? <span className="text-[12px] font-semibold text-[#a02828]">{p.flaggedDays} day{p.flaggedDays > 1 ? 's' : ''}</span> : <span className="text-[#b0b0bd]">—</span>}</td>
                      </tr>))}
                  </tbody>
                </table></div>
              </Panel>

              <div className="space-y-4">
                <Panel title="By project" right={<Briefcase size={16} className="text-[#9a9aa8]" />}>
                  <div className="px-5 pt-1 pb-4 space-y-3">
                    {data.projects.map(p => (
                      <div key={p.id || 'none'}>
                        <div className="flex justify-between text-[12.5px]"><b className="text-[#17113d] truncate pr-2">{p.name}</b><span className="text-[#4a4a5a] whitespace-nowrap">{p.hours} h · {p.people} {p.people === 1 ? 'person' : 'people'}</span></div>
                        <div className="h-2 rounded-full bg-[#eeeef4] mt-1.5 overflow-hidden"><div className="h-full rounded-full bg-[linear-gradient(90deg,#5b3fd0,#30c0e8)]" style={{ width: `${(p.hours / maxH) * 100}%` }} /></div>
                        <span className="text-[11px] text-[#8a8a98]">{p.billable} h billable</span>
                      </div>))}
                  </div>
                </Panel>
                <Panel title="Days to check" subtitle="Logged more than attended, or logged with no attendance" right={<AlertTriangle size={16} className={data.flags.length ? 'text-[#c43b3b]' : 'text-[#9a9aa8]'} />}>
                  {data.flags.length === 0 ? <p className="px-5 pb-5 text-[13px] text-[#1f5a35]">All clear — logged hours fit attendance.</p> : (
                    <ul className="divide-y divide-[#f0f0f5] max-h-[320px] overflow-y-auto">
                      {data.flags.map((f, i) => (
                        <li key={i} className="px-5 py-2.5 text-[12.5px]"><b className="text-[#17113d]">{f.name}</b> <span className="text-[#8a8a98]">· {fmtDate(f.date, { day: 'numeric', month: 'short' })}</span>
                          <span className="block text-[#a02828]">{f.reason}</span></li>))}
                    </ul>)}
                </Panel>
              </div>
            </div>)}
        </>)}
    </Page>
  );
}
