import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, X, CheckCircle, CalendarDays, Clock, Home, Briefcase, Gift, KeyRound, ArrowRight, Megaphone, MessageSquare, AlertTriangle, CheckCircle2, XCircle, Repeat, Inbox, BellRing } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { isApprover } from '../../utils/roles';

/* The bell, in two halves.
 *
 *  "Waiting for you" — for approvers, every request that is on them right now,
 *  approvable or rejectable in place. No trip to the Approvals page for the
 *  everyday yes.
 *  "Updates" — the notification feed, as before.
 */

const KINDS = [
  ['leaves', 'leaves', CalendarDays, '#2a2260', '#ecebf6'],
  ['regularizations', 'regularizations', Clock, '#1b7fa6', '#e6f6fc'],
  ['wfhRequests', 'wfh', Home, '#2f8f4e', '#e8f5ec'],
  ['onDuty', 'on-duty', Briefcase, '#a06a0a', '#fdf4e3'],
  ['compOffs', 'comp-off', Gift, '#b84a4a', '#fdeeee'],
];
const day = (d) => d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';

/* What a notification is about, from its type and title. */
function lookOf(nf) {
  const t = `${nf.type || ''} ${nf.title || ''}`.toLowerCase();
  if (/reject|declin/.test(t)) return { icon: XCircle, fg: '#c43b3b', bg: '#fdecec', tag: 'Declined' };
  if (/approv|accepted/.test(t) && !/required/.test(t)) return { icon: CheckCircle2, fg: '#2f8f4e', bg: '#e8f5ec', tag: 'Approved' };
  if (/required|approval/.test(t)) return { icon: Inbox, fg: '#a06a0a', bg: '#fdf4e3', tag: 'Needs you' };
  if (/announce/.test(t)) return { icon: Megaphone, fg: '#6a48c9', bg: '#f1edfc', tag: 'Announcement' };
  if (/chat|message/.test(t)) return { icon: MessageSquare, fg: '#1b7fa6', bg: '#e6f6fc', tag: 'Message' };
  if (/shift/.test(t)) return { icon: Repeat, fg: '#1b7fa6', bg: '#e6f6fc', tag: 'Shift' };
  if (/missed|late|attendance|check/.test(t)) return { icon: AlertTriangle, fg: '#a06a0a', bg: '#fdf4e3', tag: 'Attendance' };
  if (/leave|holiday/.test(t)) return { icon: CalendarDays, fg: '#2a2260', bg: '#ecebf6', tag: 'Leave' };
  return { icon: BellRing, fg: '#2a2260', bg: '#ecebf6', tag: 'Update' };
}
const ago = (ts) => {
  if (!ts) return '';
  const m = Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 60000));
  if (m < 1) return 'now'; if (m < 60) return `${m}m`; const h = Math.round(m / 60); if (h < 24) return `${h}h`;
  const d = Math.round(h / 24); return d < 7 ? `${d}d` : new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const bucket = (ts) => {
  const d = new Date(ts); const t = new Date(); t.setHours(0, 0, 0, 0);
  if (d >= t) return 'Today'; const y = new Date(t); y.setDate(y.getDate() - 1);
  if (d >= y) return 'Yesterday'; const w = new Date(t); w.setDate(w.getDate() - 7);
  return d >= w ? 'This week' : 'Earlier';
};

function describe(kind, r) {
  if (kind === 'leaves') {
    const perm = r.leaveType === 'permission';
    const span = r.endDate && String(r.endDate).slice(0, 10) !== String(r.startDate).slice(0, 10) ? `${day(r.startDate)} – ${day(r.endDate)}` : day(r.startDate);
    return { what: perm ? 'Permission' : `${(r.leaveType || '').replace(/_/g, ' ')} leave`, when: span, icon: perm ? KeyRound : null };
  }
  if (kind === 'regularizations') return { what: 'Regularization', when: day(r.date) };
  if (kind === 'wfhRequests') return { what: 'Work from home', when: day(r.date) };
  if (kind === 'onDuty') return { what: 'On duty', when: day(r.startDate) };
  return { what: 'Comp-off', when: `worked ${day(r.workedDate)}` };
}

export default function BellPanel({ user, notifications, unreadCount, onMarkAll, onOpenNotif, onClose }) {
  const navigate = useNavigate();
  const approver = isApprover(user);
  const [tab, setTab] = useState(approver ? 'todo' : 'updates');
  const [filter, setFilter] = useState('all');
  const [cat, setCat] = useState('all');
  const [queue, setQueue] = useState(null);
  const [busy, setBusy] = useState(null);
  const [gone, setGone] = useState({});

  const load = () => {
    if (!approver) return;
    api.get('/approvals/pending').then(r => {
      const d = r.data.data || {};
      const items = [];
      KINDS.forEach(([key, endpoint, icon, fg, bg]) => {
        (d[key] || []).filter(x => x.status === 'pending' && x.canAct && String(x.employee?._id) !== String(user?._id))
          .forEach(x => items.push({ key: `${endpoint}-${x._id}`, endpoint, id: x._id, kind: key, icon, fg, bg, r: x }));
      });
      items.sort((a, b) => new Date(a.r.createdAt || 0) - new Date(b.r.createdAt || 0));
      setQueue(items);
    }).catch(() => setQueue([]));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (it, action) => {
    setBusy(it.key);
    try {
      const res = await api.put(`/${it.endpoint}/${it.id}/action`, { action });
      toast.success(res.data?.message || (action === 'approved' ? 'Approved' : 'Rejected'));
      setGone(g => ({ ...g, [it.key]: action }));
    } catch (err) { toast.error(err.response?.data?.message || 'Could not update that request'); }
    finally { setBusy(null); }
  };

  const live = (queue || []).filter(it => !gone[it.key]);

  return (
    <div className="nx-qa nb-panel nb2 absolute right-0 top-[calc(100%+10px)] w-[380px] max-w-[calc(100vw-24px)] z-50">
      <div className="nb-head">
        <span className="nb2-bell"><Bell size={17} />{unreadCount > 0 && <i />}</span>
        <div>
          <p className="nb-title">Notifications</p>
          <p className="nb-sub">{unreadCount ? `${unreadCount} unread` : 'You\u2019re all caught up'}{approver && live.length ? ` · ${live.length} waiting for you` : ''}</p>
        </div>
        <div className="ml-auto flex items-center gap-1">
          {tab === 'updates' && unreadCount > 0 && (
            <button onClick={onMarkAll} className="nb-mark" title="Mark all as read"><CheckCircle size={13} /> Read all</button>
          )}
          <button onClick={onClose} className="nb-x" aria-label="Close notifications"><X size={15} /></button>
        </div>
      </div>
      <div className="nb-tabs" role="tablist">
        {approver && (
          <button role="tab" aria-selected={tab === 'todo'} onClick={() => setTab('todo')} className={tab === 'todo' ? 'is-on' : ''}>
            Waiting for you {queue && live.length > 0 && <i className="nb-badge nb-badge-amber">{live.length}</i>}
          </button>
        )}
        <button role="tab" aria-selected={tab === 'updates' && filter === 'all'} onClick={() => { setTab('updates'); setFilter('all'); }} className={tab === 'updates' && filter === 'all' ? 'is-on' : ''}>All</button>
        <button role="tab" aria-selected={tab === 'updates' && filter === 'unread'} onClick={() => { setTab('updates'); setFilter('unread'); }} className={tab === 'updates' && filter === 'unread' ? 'is-on' : ''}>
          Unread {unreadCount > 0 && <i className="nb-badge">{unreadCount}</i>}
        </button>
        <span className="nb-tab-ink" style={{ '--x': `${approver ? (tab === 'todo' ? 0 : filter === 'all' ? 1 : 2) : (filter === 'all' ? 0 : 1)}` }} />
      </div>

      <div className="nb-body">
        {tab === 'todo' ? (
          queue === null ? (
            <div className="py-10 flex justify-center"><div className="w-5 h-5 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
          ) : live.length === 0 ? (
            <div className="py-10 text-center px-6">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-[#e8f5ec] text-[#2f8f4e] flex items-center justify-center"><Check size={22} /></div>
              <p className="text-[13.5px] font-semibold text-[#17113d] mt-3">You're all caught up</p>
              <p className="text-[12px] text-[#8a8a98] mt-0.5">Nothing is waiting on you right now.</p>
            </div>
          ) : (
            <div className="divide-y divide-[#f4f4f8]">
              {live.slice(0, 8).map((it, i) => {
                const d = describe(it.kind, it.r);
                const Icon = d.icon || it.icon;
                return (
                  <div key={it.key} className="nx-qa-item px-4 py-3 flex items-center gap-3" style={{ animationDelay: `${i * 35}ms` }}>
                    <span className="relative flex-shrink-0">
                      <span className="w-9 h-9 rounded-full bg-[#f1f1f7] text-[#2a2260] text-[12px] font-semibold flex items-center justify-center">{it.r.employee?.firstName?.[0]}{it.r.employee?.lastName?.[0]}</span>
                      <span className="absolute -bottom-1 -right-1 w-[18px] h-[18px] rounded-md ring-2 ring-white flex items-center justify-center" style={{ background: it.bg, color: it.fg }}><Icon size={10} /></span>
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-semibold text-[#17113d] truncate">{it.r.employee?.firstName} {it.r.employee?.lastName}</p>
                      <p className="text-[11.5px] text-[#8a8a98] truncate capitalize">{d.what} · {d.when}</p>
                    </div>
                    <button disabled={!!busy} onClick={() => act(it, 'approved')} title="Approve"
                      className="h-8 px-2.5 rounded-lg bg-[#e8f5ec] text-[#1f7a3e] hover:bg-[#d8efe0] text-[12px] font-semibold flex items-center gap-1 disabled:opacity-50">
                      {busy === it.key ? <span className="w-3 h-3 border-2 border-[#2f8f4e] border-t-transparent rounded-full animate-spin" /> : <Check size={13} strokeWidth={2.5} />} Approve
                    </button>
                    <button disabled={!!busy} onClick={() => act(it, 'rejected')} title="Reject"
                      className="w-8 h-8 rounded-lg bg-[#fdecec] text-[#c43b3b] hover:bg-[#f9dcdc] flex items-center justify-center disabled:opacity-50"><X size={13} strokeWidth={2.5} /></button>
                  </div>
                );
              })}
            </div>
          )
        ) : (() => {
          const base = notifications.filter(nf => filter === 'unread' ? !nf.isRead : true);
          // categories that actually occur, for the chip row
          const cats = [...new Set(base.map(nf => lookOf(nf).tag))];
          const list = base.filter(nf => cat === 'all' || lookOf(nf).tag === cat);
          if (!base.length) return (
            <div className="nb-empty">
              <span className="nb-empty-art"><Bell size={26} /><i /><i /><i /></span>
              <b>{filter === 'unread' ? 'Nothing unread' : 'No notifications yet'}</b>
              <small>{filter === 'unread' ? 'You have read everything — nice.' : 'Approvals, leave updates and announcements will land here.'}</small>
            </div>
          );
          // fold repeats (same title + message, same day-bucket) into one row with a count
          const groups = {};
          list.forEach(nf => {
            const k = bucket(nf.createdAt);
            const g = (groups[k] = groups[k] || []);
            const same = g.find(x => x.nf.title === nf.title && x.nf.message === nf.message);
            if (same) { same.n += 1; if (!nf.isRead) same.unread = true; } else g.push({ nf, n: 1, unread: !nf.isRead });
          });
          let n = 0;
          return (
            <>
              {cats.length > 1 && (
                <div className="nb2-cats">
                  {['all', ...cats].map(c => {
                    const L = c === 'all' ? null : lookOf(base.find(nf => lookOf(nf).tag === c));
                    const cnt = c === 'all' ? base.length : base.filter(nf => lookOf(nf).tag === c).length;
                    return (
                      <button key={c} onClick={() => setCat(c)} className={cat === c ? 'is-on' : ''} style={L ? { '--fg': L.fg, '--bg': L.bg } : undefined}>
                        {L && <L.icon size={11} />}{c === 'all' ? 'All' : c}<span>{cnt}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {!list.length && <p className="nb2-none">Nothing in this category.</p>}
              {['Today', 'Yesterday', 'This week', 'Earlier'].filter(k => groups[k]).map(k => (
                <div key={k}>
                  <p className="nb-group">{k}</p>
                  {groups[k].map(({ nf, n: count, unread }) => {
                    const L = lookOf(nf); const i = n++;
                    return (
                      <button key={nf._id} onClick={() => onOpenNotif(nf)} className={`nb2-item ${unread ? 'is-new' : ''}`} style={{ '--fg': L.fg, '--bg': L.bg, animationDelay: `${Math.min(i, 8) * 35}ms` }}>
                        <span className="nb2-ico"><L.icon size={14} /></span>
                        <span className="min-w-0 flex-1 text-left">
                          <span className="nb2-t"><b>{nf.title}</b>{count > 1 && <i>×{count}</i>}</span>
                          {nf.message && <span className="nb2-msg">{nf.message}</span>}
                          <span className="nb2-meta"><span className="nb2-tag">{L.tag}</span><span>·</span><span>{ago(nf.createdAt)}</span></span>
                        </span>
                        <span className="nb2-go"><ArrowRight size={13} /></span>
                        {unread && <span className="nb2-dot" aria-label="Unread" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </>
          );
        })()}
      </div>

      {tab === 'todo' && approver && (
        <button onClick={() => { onClose(); navigate('/team/approvals'); }}
          className="w-full h-11 border-t border-[#f1f1f5] text-[12.5px] font-semibold text-[#2a2260] hover:bg-[#f7f6fd] flex items-center justify-center gap-1.5">
          Open all approvals <ArrowRight size={13} />
        </button>
      )}
    </div>
  );
}
