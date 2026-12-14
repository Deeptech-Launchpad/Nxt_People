import React, { useState, useEffect } from 'react';
import api from '../../utils/api';
import useSortable from '../../components/table/useSortable';
import SortableTh from '../../components/table/SortableTh';
import { Avatar, Page, PageHeader, Panel, Loading } from '../../components/page/Kit';

const SKILLS = ['JavaScript', 'React', 'Node.js', 'PostgreSQL', 'Python', 'Communication', 'Leadership'];
const LEVELS = ['', 'Beginner', 'Intermediate', 'Expert'];
const LEVEL_COLOR = { '': 'bg-slate-100', Beginner: 'bg-yellow-100 text-yellow-700', Intermediate: 'bg-blue-100 text-blue-700', Expert: 'bg-emerald-100 text-emerald-700' };

export default function SkillMatrix() {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [levels, setLevels] = useState({}); // `${employeeId}:${skill}` → level, frozen once per employee load

  useEffect(() => {
    api.get('/employees?limit=500&status=active')
      .then(r => {
        const emps = r.data.data || [];
        setEmployees(emps);
        const nextLevels = {};
        emps.forEach(e => {
          SKILLS.forEach(s => {
            nextLevels[`${e._id}:${s}`] = LEVELS[Math.floor(Math.random() * 4)];
          });
        });
        setLevels(nextLevels);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const sort = useSortable(employees, {
    id: 'skill-matrix',
    columns: {
      employee: e => `${e.firstName || ''} ${e.lastName || ''}`.trim(),
      ...Object.fromEntries(SKILLS.map(s => [s, { get: e => LEVELS.indexOf(levels[`${e._id}:${s}`]) || null, type: 'number' }])),
    },
  });

  if (loading) return <Page><Loading rows={8} /></Page>;

  return (
    <Page>
      <PageHeader eyebrow="Performance" title="Skill Set Matrix" subtitle="Illustrative levels for now — skill data is not recorded per person yet." />
      <Panel bodyClass="overflow-auto">
        <table className="w-full">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <SortableTh sort={sort} k="employee" className="px-4 py-3 text-left text-[13px] font-semibold text-slate-600 uppercase w-48 sticky left-0 bg-slate-50">Employee</SortableTh>
              {SKILLS.map(s => <SortableTh key={s} sort={sort} k={s} className="px-4 py-3 text-[13px] font-semibold text-slate-500 text-center min-w-[110px]">{s}</SortableTh>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {sort.sorted.map(e => (
              <tr key={e._id} className="hover:bg-slate-50 transition-colors">
                <td className="px-4 py-3 sticky left-0 bg-white">
                  <div className="flex items-center gap-2.5">
                    <Avatar first={e.firstName} last={e.lastName} photo={e.photoUrl} size={28} />
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-slate-800 truncate">{e.firstName} {e.lastName}</p>
                      <p className="text-[12px] text-slate-400 truncate">{e.designation || '—'}</p>
                    </div>
                  </div>
                </td>
                {SKILLS.map(s => {
                  const level = levels[`${e._id}:${s}`];
                  return (
                    <td key={s} className="px-4 py-3 text-center">
                      {level && <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-full ${LEVEL_COLOR[level]}`}>{level}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <p className="text-[13px] text-slate-400">* Skill levels shown are for demonstration. Actual skill data requires employee self-assessment.</p>
      {employees.length >= 500 && (
        <p className="text-[13px] text-amber-500">Showing the first 500 active employees — results may be capped.</p>
      )}
    </Page>
  );
}
