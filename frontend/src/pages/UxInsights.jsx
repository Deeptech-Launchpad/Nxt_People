import React, { useEffect, useState } from 'react';
import { Users, Eye, MessageSquare, Smile, MousePointerClick, TrendingDown, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../utils/api';
import { Page, PageHeader, Panel, Empty } from '../components/page/Kit';

/* User feedback & usage — what people say about the portal, and how they
 * actually use it. Feedback comes from the "Give feedback" button on every
 * page; usage from the built-in tracker (page views, time on page, clicks).
 * Both live in our own database. */

const NAMES = {
  '/': 'Home', '/requests': 'My requests', '/profile': 'Profile', '/calendar': 'My calendar',
  '/attendance/my': 'My attendance', '/attendance/checkin': 'Check in', '/attendance/regularization': 'Regularization', '/attendance/on-duty': 'On duty', '/attendance/location': 'Location history', '/attendance/team': 'Team attendance',
  '/leave-tracker/summary': 'Leave summary', '/leave-tracker/requests': 'Leave requests', '/leave-tracker/comp-off': 'Comp-off', '/leave-tracker/holidays': 'Holidays', '/wfh': 'WFH requests',
  '/team-space': 'My team', '/team/approvals': 'Approvals', '/team/reportees': 'Reportees', '/team/calendar': 'Team calendar', '/directory': 'Directory', '/org-chart': 'Org chart',
  '/announcements': 'Announcements', '/policies': 'Policies', '/birthdays': 'Birthdays', '/new-hires': 'New hires', '/organization': 'Company',
  '/payroll/my': 'My pay', '/payroll/run': 'Run payroll', '/payroll/setup': 'Salary setup', '/employees': 'Employees', '/employees/:id': 'Employee profile',
  '/reports': 'Reports', '/settings': 'Settings', '/more-services/operations': 'Operations', '/more-services/files': 'Documents', '/more-services/travel': 'Travel',
  '/more-services/compensation': 'Claims', '/more-services/hr-letters': 'HR letters', '/insights': 'Feedback & usage',
};
const nameOf = (p) => NAMES[p] || p;
const FACE = { 1: '😣', 2: '🙁', 3: '😐', 4: '🙂', 5: '😍' };
const CAT = { confusing: 'Confusing', hard_to_find: "Can't find things", slow: 'Slow', looks: 'Looks / layout', bug: 'Something broke', idea: 'Idea', praise: 'Praise', other: 'No category' };
const STATUS = { new: ['New', '#a06a0a', '#fdf4e3'], seen: ['Seen', '#4f4880', '#f1f1f7'], planned: ['Planned', '#1b7fa6', '#e6f6fc'], done: ['Fixed', '#2f8f4e', '#e8f5ec'] };
const ROLE = { team_member: 'Employees', manager: 'Managers', team_incharge: 'Team leads', admin: 'Admins', hr_admin: 'HR', director: 'Directors' };
const secs = (s) => (s == null ? '—' : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

export default function UxInsights() {
  const [days, setDays] = useState(30);
  const [sum, setSum] = useState(null);
  const [fb, setFb] = useState(null);
  const [fStatus, setFStatus] = useState('all');

  useEffect(() => {
    setSum(null);
    api.get(`/ux/summary?days=${days}`).then(r => setSum(r.data.data)).catch(() => setSum({ error: true }));
  }, [days]);
  const loadFb = () => api.get(`/ux/feedback${fStatus === 'all' ? '' : `?status=${fStatus}`}`).then(r => setFb(r.data.data || [])).catch(() => setFb([]));
  useEffect(() => { loadFb(); }, [fStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const setStatus = async (id, status) => {
    try { await api.patch(`/ux/feedback/${id}`, { status }); setFb(list => list.map(x => x._id === id ? { ...x, status } : x)); }
    catch { toast.error('Could not update'); }
  };

  const t = sum?.totals || {}, f = sum?.feedback || {};
  const pages = sum?.pages || [];
  const maxViews = Math.max(1, ...pages.map(p => p.views));
  const daily = sum?.daily || [];
  const maxDay = Math.max(1, ...daily.map(d => d.views));
  const cats = sum?.categories || [];
  const maxCat = Math.max(1, ...cats.map(c => c.n));
  const avg = f.avg ? Number(f.avg) : null;

  return (
    <Page>
      <PageHeader title="User feedback & usage" subtitle="What people say about the portal, and how they really use it — to decide what to fix first."
        actions={
          <div className="inline-flex rounded-xl bg-white border border-[#ececf2] p-1">
            {[[7, '7 days'], [30, '30 days'], [90, '90 days']].map(([v, l]) => (
              <button key={v} onClick={() => setDays(v)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${days === v ? 'bg-[#2a2260] text-white' : 'text-[#6b6b7b]'}`}>{l}</button>
            ))}
          </div>
        } />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          [Users, 'Active users', t.users, '#2a2260', '#ecebf6'],
          [Eye, 'Page views', t.views, '#1b7fa6', '#e6f6fc'],
          [MessageSquare, `Feedback · ${f.unread || 0} new`, f.total, '#a06a0a', '#fdf4e3'],
          [Smile, 'Average rating', avg ? `${FACE[Math.round(avg)]} ${avg.toFixed(1)}` : '—', '#2f8f4e', '#e8f5ec'],
        ].map(([I, l, v, fg, bg]) => (
          <div key={l} className="att-kpi !p-4 flex items-center gap-3">
            <span className="w-11 h-11 rounded-2xl flex items-center justify-center" style={{ background: bg, color: fg }}><I size={19} /></span>
            <span><span className="block text-[22px] font-semibold text-[#17113d] leading-none tabular-nums">{sum ? (v ?? 0) : '–'}</span><span className="block text-[12px] text-[#8a8a98] mt-1">{l}</span></span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1.4fr_1fr] gap-5">
        <Panel title="Most used pages" subtitle="Views, people, and average time spent">
          {!sum ? <div className="p-6 text-[13px] text-[#9a9aa8]">Loading…</div> : pages.length === 0 ? (
            <Empty icon={Eye} title="No usage yet" text="Usage appears as people move around the portal." />
          ) : (
            <div className="p-5 space-y-2.5">
              {pages.slice(0, 12).map(p => (
                <div key={p.page} className="grid grid-cols-[150px_1fr_80px_60px] items-center gap-3 text-[12.5px]">
                  <span className="truncate font-medium text-[#17113d]" title={p.page}>{nameOf(p.page)}</span>
                  <span className="h-2.5 rounded-full bg-[#f1f1f5] overflow-hidden"><span className="block h-full rounded-full bg-[#2a2260] att-kpi-bar" style={{ width: `${(p.views / maxViews) * 100}%` }} /></span>
                  <span className="text-right tabular-nums text-[#4a4a5a]">{p.views} · {p.users}👤</span>
                  <span className="text-right tabular-nums text-[#9a9aa8]">{secs(p.avg_sec)}</span>
                </div>
              ))}
              {pages.length > 12 && (
                <div className="pt-3 mt-2 border-t border-[#f1f1f5]">
                  <p className="text-[11px] font-bold uppercase tracking-[.14em] text-[#9a9aa8] mb-2 flex items-center gap-1.5"><TrendingDown size={12} /> Rarely used — candidates to simplify or hide</p>
                  <div className="flex flex-wrap gap-1.5">{pages.slice(-6).reverse().map(p => <span key={p.page} className="text-[11.5px] px-2.5 py-1 rounded-full bg-[#f4f4f8] text-[#4a4a5a]">{nameOf(p.page)} · {p.views}</span>)}</div>
                </div>
              )}
            </div>
          )}
        </Panel>

        <div className="flex flex-col gap-5">
          <Panel title="Activity" subtitle="Page views per day">
            <div className="p-5 flex items-end gap-1 h-[130px]">
              {daily.length === 0 ? <p className="text-[12.5px] text-[#9a9aa8] m-auto">No activity yet</p> : daily.map(d => (
                <span key={d.day} title={`${d.day}: ${d.views} views, ${d.users} people`} className="flex-1 rounded-t-md bg-[#cfe9d7] hover:bg-[#2f8f4e] transition-colors min-h-[4px]" style={{ height: `${(d.views / maxDay) * 100}%` }} />
              ))}
            </div>
          </Panel>
          <Panel title="Who uses it" subtitle="By role">
            <div className="p-5 space-y-2">
              {(sum?.byRole || []).map(r => (
                <div key={r.role} className="flex items-center justify-between text-[12.5px]"><span className="text-[#4a4a5a]">{ROLE[r.role] || r.role}</span><span className="font-semibold text-[#17113d] tabular-nums">{r.users} people · {r.views} views</span></div>
              ))}
              {sum && !(sum.byRole || []).length && <p className="text-[12.5px] text-[#9a9aa8]">No activity yet</p>}
            </div>
          </Panel>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Panel title="What people mention">
          <div className="p-5 space-y-2.5">
            {cats.length === 0 ? <p className="text-[12.5px] text-[#9a9aa8]">No feedback yet</p> : cats.map(c => (
              <div key={c.category}>
                <div className="flex justify-between text-[12.5px]"><span className="text-[#4a4a5a]">{CAT[c.category] || c.category}</span><b className="text-[#17113d]">{c.n}</b></div>
                <div className="mt-1 h-1.5 rounded-full bg-[#f1f1f5] overflow-hidden"><span className="block h-full rounded-full bg-[#e3a21a]" style={{ width: `${(c.n / maxCat) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Lowest rated pages" subtitle="Fix these first">
          <div className="p-5 space-y-2">
            {(sum?.ratingByPage || []).length === 0 ? <p className="text-[12.5px] text-[#9a9aa8]">No ratings yet</p> : sum.ratingByPage.map(r => (
              <div key={r.page} className="flex items-center gap-2.5 text-[12.5px]">
                <span className="text-[18px]">{FACE[Math.round(Number(r.avg))]}</span>
                <span className="flex-1 truncate text-[#17113d] font-medium">{nameOf(r.page)}</span>
                <span className="tabular-nums text-[#4a4a5a]">{Number(r.avg).toFixed(1)} · {r.n}</span>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Most clicked buttons">
          <div className="p-5 space-y-2">
            {(sum?.clicks || []).length === 0 ? <p className="text-[12.5px] text-[#9a9aa8]">No clicks yet</p> : sum.clicks.slice(0, 8).map((c, i) => (
              <div key={i} className="flex items-center gap-2.5 text-[12.5px]">
                <MousePointerClick size={13} className="text-[#9a9aa8] flex-shrink-0" />
                <span className="flex-1 truncate"><b className="text-[#17113d] font-medium">{c.label}</b> <span className="text-[#9a9aa8]">· {nameOf(c.page)}</span></span>
                <span className="tabular-nums text-[#4a4a5a]">{c.n}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel title="Feedback from people" subtitle="Mark each note so the team knows it was heard"
        right={
          <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
            {['all', 'new', 'seen', 'planned', 'done'].map(k => (
              <button key={k} onClick={() => setFStatus(k)} className={`h-8 px-3 rounded-lg text-[12.5px] font-medium ${fStatus === k ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}>{k === 'all' ? 'All' : STATUS[k][0]}</button>
            ))}
          </div>
        }>
        {!fb ? <div className="p-6 text-[13px] text-[#9a9aa8]">Loading…</div> : fb.length === 0 ? (
          <Empty icon={MessageSquare} title="No feedback yet" text='Everyone can send feedback from "Give feedback" at the bottom of every page, or with Ctrl+K.' />
        ) : (
          <div className="divide-y divide-[#f4f4f8]">
            {fb.map(x => {
              const [sl, sfg, sbg] = STATUS[x.status] || STATUS.new;
              return (
                <div key={x._id} className="px-5 py-4 flex gap-4">
                  <span className="text-[26px] leading-none mt-0.5 w-8 text-center">{x.rating ? FACE[x.rating] : '💬'}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-[12px]">
                      <b className="text-[13px] text-[#17113d]">{x.pageTitle || nameOf(x.page)}</b>
                      {x.category && <span className="px-2 py-0.5 rounded-full bg-[#f4f4f8] text-[#4a4a5a] font-medium">{CAT[x.category]}</span>}
                      <span className="text-[#9a9aa8]">{x.firstName ? `${x.firstName} ${x.lastName || ''}` : 'Someone'} · {ROLE[x.role] || x.role} · {new Date(x.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                    </div>
                    {x.message && <p className="text-[13.5px] text-[#34324b] mt-1.5 leading-relaxed whitespace-pre-line">{x.message}</p>}
                  </div>
                  <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full" style={{ background: sbg, color: sfg }}>{sl}</span>
                    <select value={x.status} onChange={e => setStatus(x._id, e.target.value)} className="h-7 text-[11.5px] border border-[#e6e6ee] rounded-lg px-1.5 outline-none bg-white">
                      {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </Page>
  );
}
