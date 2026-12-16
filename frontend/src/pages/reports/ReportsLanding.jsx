import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DollarSign, Clock, Building2, CalendarDays, CalendarCheck, Search, ArrowRight, BarChart3 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { REPORT_CATALOG } from './catalogData';
import { PAYROLL_ADMIN_ENABLED } from '../../config/features';

/* Reports — a searchable library. Each family is a coloured card; every
 * report is one click. Search filters across all of them at once. */

const FAMILY = {
  'Employee Information': { icon: Building2, bg: '#ecebf6', fg: '#2a2260', blurb: 'Headcount, joiners, exits and team make-up.' },
  'Leave Tracker':        { icon: CalendarDays, bg: '#fdf4e3', fg: '#a06a0a', blurb: 'Who is off, balances and leave costs.' },
  'Attendance':           { icon: CalendarCheck, bg: '#e8f5ec', fg: '#2f8f4e', blurb: 'Presence, late arrivals and hours worked.' },
  'Payroll':              { icon: DollarSign, bg: '#e6f6fc', fg: '#1b7fa6', blurb: 'Salaries, payslips and compliance.' },
  'Shifts':               { icon: Clock, bg: '#f4eefb', fg: '#6b4ba8', blurb: 'Shift definitions and the roster.' },
};

const QUICK_LINKS_CATALOG = [
  {
    // Payroll quick links were removed on main (3f708a9). Kept here, hidden, so no code is lost.
    category: 'Payroll', hidden: true,
    links: [
      { label: 'Payroll Report',    to: '/payroll',                 roles: ['admin','director','hr_admin','manager'] },
      { label: 'Salary Setup',      to: '/payroll/setup',           roles: ['admin','director','hr_admin'] },
      { label: 'Payroll Run',       to: '/payroll/run',             roles: ['admin','director','hr_admin'] },
      { label: 'Team Payroll',      to: '/payroll/team',            roles: ['admin','director','hr_admin','manager'] },
      { label: 'Payslips',          to: '/payroll/my' },
      { label: 'Tax Declarations',  to: '/payroll/tax-declaration' },
      { label: 'Compliance',        to: '/payroll/compliance',      roles: ['admin','director','hr_admin'] },
    ],
  },
  {
    category: 'Shifts',
    links: [
      { label: 'Shifts',       to: '/shifts',        roles: ['admin','director','hr_admin'] },
      { label: 'Shift Roster', to: '/shift-roster',  roles: ['admin','director','hr_admin','manager'] },
    ],
  },
];

export default function ReportsLanding() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [q, setQ] = useState('');

  const families = [
    ...REPORT_CATALOG.map(c => ({ category: c.category, links: c.reports })),
    ...QUICK_LINKS_CATALOG.filter(c => !c.hidden).map(c => ({ category: c.category, links: c.links.filter(l => !l.roles || l.roles.includes(user?.role)) })),
  ].filter(f => f.links.length > 0);

  const term = q.trim().toLowerCase();
  const shown = families
    .map(f => ({ ...f, links: term ? f.links.filter(l => `${l.label} ${f.category}`.toLowerCase().includes(term)) : f.links }))
    .filter(f => f.links.length > 0);
  const total = families.reduce((a, f) => a + f.links.length, 0);

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Hero with search */}
      <section className="att-today !p-7">
        <div className="flex flex-col md:flex-row md:items-center gap-5">
          <div className="flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[.18em] text-white/55 flex items-center gap-2"><BarChart3 size={13} /> Reports library</p>
            <h1 className="text-[26px] font-semibold mt-2 leading-tight">What would you like to know?</h1>
            <p className="text-[13px] text-white/60 mt-1">{total} ready-made reports across {families.length} areas — each one is a click away.</p>
          </div>
          <div className="relative w-full md:w-[380px]">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Try “late”, “balance” or “headcount”…" autoFocus
              className="h-12 w-full pl-11 pr-4 rounded-2xl bg-white text-[#17113d] text-[14px] outline-none shadow-[0_18px_40px_-20px_rgba(0,0,0,.6)]" />
          </div>
        </div>
      </section>

      {shown.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#ececf2] text-center py-14 text-[13px] text-[#8a8a98]">No report matches “{q}”.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-start">
          {shown.map(({ category, links }) => {
            const F = FAMILY[category] || FAMILY['Employee Information'];
            return (
              <section key={category} className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden">
                <div className="px-5 pt-5 pb-4 flex items-start gap-3.5" style={{ background: `linear-gradient(180deg, ${F.bg}, #fff)` }}>
                  <span className="w-11 h-11 rounded-2xl bg-white flex items-center justify-center flex-shrink-0 shadow-sm" style={{ color: F.fg }}><F.icon size={20} /></span>
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold text-[#17113d]">{category}</h2>
                    <p className="text-[12px] text-[#6e6d80] mt-0.5">{F.blurb}</p>
                  </div>
                  <span className="ml-auto text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white" style={{ color: F.fg }}>{links.length}</span>
                </div>
                <div className="px-2 pb-2">
                  {links.map(l => (
                    <button key={l.label} type="button" onClick={() => navigate(l.to)}
                      className="group w-full flex items-center gap-3 text-left px-3 py-2.5 rounded-xl hover:bg-[#f6f6f9] transition-colors">
                      <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 transition-transform group-hover:scale-150" style={{ background: F.fg }} />
                      <span className="flex-1 text-[13.5px] text-[#34324b] group-hover:text-[#17113d] group-hover:font-medium">{l.label}</span>
                      <ArrowRight size={14} className="text-[#c4c4cf] opacity-0 group-hover:opacity-100 group-hover:text-[#2a2260] transition-all" />
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
