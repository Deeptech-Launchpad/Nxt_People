import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, CalendarCheck, CalendarDays, Clock, History, Settings2, ArrowRight, MessageSquare, Sliders } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { roleLabel } from '../../utils/roles';
import api from '../../utils/api';
import { visibleServices, BASE } from './serviceCatalog';

// Settings — a hub of services rather than one page of tabs. Each tile opens
// that service's own workspace, which carries its own tab bar and left rail.
//
// Tiles are deliberately small and square: this is a directory, and the label
// is what you read. Descriptions made three services fill the row a dozen would
// need, which reads as "there are only three things here" rather than "these
// are the three that are configurable".
//
// Everything the old single-page Settings screen held still exists; it moved to
// the service that owns it. Company details and the security policy are under
// Manage Accounts, the location rules under Attendance, leave accrual and the
// weekend calendar under Leave Tracker.
const ICONS = { Users, CalendarCheck, CalendarDays, Clock };

export default function ServiceHub() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const services = visibleServices(user?.role);
  const [org, setOrg] = useState({ name: null, headcount: null });

  useEffect(() => {
    let cancelled = false;
    api.get('/settings')
      .then(r => { if (!cancelled) setOrg(o => ({ ...o, name: r.data.data?.companyName || null })); })
      .catch(() => {});
    // Headcount, not a licence meter. The reference shows seats used against
    // seats bought; there is no licensing here, and inventing a denominator
    // would be putting a number on screen that means nothing.
    api.get('/employees?limit=1')
      .then(r => {
        const total = r.data?.total ?? r.data?.pagination?.total ?? null;
        if (!cancelled && total != null) setOrg(o => ({ ...o, headcount: total }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase() || 'U';

  const TINT = [['#ecebf6', '#2a2260'], ['#e8f5ec', '#2f8f4e'], ['#e6f6fc', '#1b7fa6'], ['#fdf4e3', '#a06a0a'], ['#f4eefb', '#6b4ba8']];
  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <section className="att-today !p-6 flex flex-wrap items-center gap-5">
        <span className="w-14 h-14 rounded-2xl bg-white/10 flex items-center justify-center"><Settings2 size={24} /></span>
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[.18em] text-white/55">Settings</p>
          <h1 className="text-[24px] font-semibold mt-1 truncate">{org.name || 'Your workspace'}</h1>
          <p className="text-[13px] text-white/60 mt-0.5">{org.headcount != null ? `${org.headcount} employee${org.headcount === 1 ? '' : 's'} · ` : ''}Set the rules once — the whole app follows them.</p>
        </div>
        <div className="flex items-center gap-2.5 rounded-2xl bg-white/[.07] border border-white/10 px-3.5 py-2.5">
          <span className="w-9 h-9 rounded-full bg-white text-[#17113d] flex items-center justify-center text-[13px] font-semibold">{initials}</span>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold truncate">{[user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email}</p>
            <p className="text-[11.5px] text-white/60">{roleLabel(user?.role)}</p>
          </div>
        </div>
      </section>

      <div>
        <p className="text-[12px] font-bold uppercase tracking-[.14em] text-[#9a9aa8] mb-3">What would you like to set up?</p>
        {services.length === 0 ? (
          <p className="text-[14px] text-[#8a8a98]">No services are available to your role.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {services.map((s, i) => {
              const Icon = ICONS[s.icon] || Users;
              const [bg, fg] = TINT[i % TINT.length];
              return (
                <button key={s.key} type="button" onClick={() => navigate(`${BASE}/${s.key}`)}
                  className="group relative overflow-hidden text-left rounded-2xl bg-white border border-[#ececf2] p-5 hover:border-[#dcdbe8] hover:shadow-[0_22px_40px_-28px_rgba(23,17,61,.5)]">
                  <span className="absolute -right-6 -top-6 w-24 h-24 rounded-full opacity-60 transition-transform duration-500 group-hover:scale-[1.6]" style={{ background: bg }} />
                  <span className="relative w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: bg, color: fg }}><Icon size={22} /></span>
                  <p className="relative text-[15px] font-semibold text-[#17113d] mt-4">{s.label}</p>
                  <p className="relative text-[12.5px] text-[#8a8a98] mt-0.5 line-clamp-2">{s.description || 'Configure this area'}</p>
                  <span className="relative mt-4 inline-flex items-center gap-1 text-[12.5px] font-semibold" style={{ color: fg }}>Configure <ArrowRight size={14} /></span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-4">
      <button type="button" onClick={() => navigate('/insights')}
        className="w-full sm:w-auto group flex items-center gap-4 rounded-2xl bg-white border border-[#ececf2] hover:border-[#dcdbe8] px-5 py-4 text-left hover:shadow-[0_18px_34px_-26px_rgba(23,17,61,.45)]">
        <span className="w-11 h-11 rounded-2xl bg-[#e8f5ec] text-[#2f8f4e] flex items-center justify-center"><MessageSquare size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[#17113d]">User feedback & usage</span>
          <span className="block text-[12.5px] text-[#8a8a98]">What people say about the portal and how they use it.</span>
        </span>
        <ArrowRight size={16} className="text-[#c4c4cf] group-hover:text-[#2a2260]" />
      </button>
      <button type="button" onClick={() => navigate('/audit')}
        className="w-full sm:w-auto group flex items-center gap-4 rounded-2xl bg-white border border-[#ececf2] hover:border-[#dcdbe8] px-5 py-4 text-left hover:shadow-[0_18px_34px_-26px_rgba(23,17,61,.45)]">
        <span className="w-11 h-11 rounded-2xl bg-[#f1f1f5] text-[#4a4a5a] flex items-center justify-center"><History size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[#17113d]">Change history</span>
          <span className="block text-[12.5px] text-[#8a8a98]">Every configuration change — who made it, and what it changed.</span>
        </span>
        <ArrowRight size={16} className="text-[#c4c4cf] group-hover:text-[#2a2260]" />
      </button>
      <button type="button" onClick={() => navigate('/settings/features')}
        className="w-full sm:w-auto group flex items-center gap-4 rounded-2xl bg-white border border-[#ececf2] hover:border-[#dcdbe8] px-5 py-4 text-left hover:shadow-[0_18px_34px_-26px_rgba(23,17,61,.45)]">
        <span className="w-11 h-11 rounded-2xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center"><Sliders size={20} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[#17113d]">Features</span>
          <span className="block text-[12.5px] text-[#8a8a98]">Turn sidebar modules on or off for everyone.</span>
        </span>
        <ArrowRight size={16} className="text-[#c4c4cf] group-hover:text-[#2a2260]" />
      </button>
      </div>
    </div>
  );
}
