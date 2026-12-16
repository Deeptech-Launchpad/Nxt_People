/**
 * Employee → My Apps (NXT Apps)
 * Launcher for the internal websites the logged-in employee has been granted.
 * Data comes from GET /api/my-apps (active grants on user-facing apps).
 *
 * Clean layout in the app's palette: search (type and press Enter to open the
 * first match), pinned apps first, all apps as tiles, a side rail with the
 * apps you opened recently and how to get access to more. Pins and "recent"
 * are per-browser conveniences kept in localStorage.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ExternalLink, Layers, Globe, BookOpen, BarChart3, Briefcase, Calendar, Cloud, Cog, Database, FileText,
  Image, Lock, Mail, Map, Phone, Server, Star, Tag, AppWindow, Search, X, Clock3, MessageCircle, ShieldCheck,
  MousePointerClick, KeyRound, RefreshCw,
} from 'lucide-react';
import api from '../utils/api';
import toast from 'react-hot-toast';
import '../components/celebrate/celebrate.css';

const ICONS = { Layers, Globe, BookOpen, BarChart3, Briefcase, Calendar, Cloud, Cog, Database, FileText, Image, Lock, Mail, Map, Phone, Server, Star, Tag };
const Icon = ({ name, ...rest }) => { const Cmp = ICONS[name] || Layers; return <Cmp {...rest} />; };
const PIN_KEY = 'myApps.pinned';
const RECENT_KEY = 'myApps.recent';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const host = (u = '') => u.replace(/^https?:\/\//, '').replace(/\/$/, '');
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/* Ghost tiles for the empty state — what the launcher will look like. */
const GHOSTS = [[Globe, '#ecebf6', '#2a2260'], [BarChart3, '#e8f5ec', '#2f8f4e'], [Database, '#e6f0fc', '#2f6fc0'], [Mail, '#fdf1d8', '#a06a0a'], [Briefcase, '#f4eefb', '#6b4ba8'], [Cloud, '#e6f6fc', '#1b7fa6']];

export default function MyApps() {
  const navigate = useNavigate();
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  const [pinned, setPinned] = useState(() => read(PIN_KEY, []));
  const [recent, setRecent] = useState(() => read(RECENT_KEY, []));
  const inputRef = useRef(null);

  const load = () => {
    setLoading(true); setError(false);
    api.get('/my-apps')
      .then(r => setApps(r.data.data || []))
      .catch(err => { setError(true); toast.error(err.response?.data?.message || 'Failed to load apps'); })
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const togglePin = (id) => {
    const next = pinned.includes(id) ? pinned.filter(x => x !== id) : [...pinned, id];
    setPinned(next); write(PIN_KEY, next);
  };
  const open = (app) => {
    if (!app.websiteUrl) { toast.error('No URL configured for this app'); return; }
    window.open(app.websiteUrl, '_blank', 'noopener,noreferrer');
    const next = [{ id: app.id, at: Date.now() }, ...recent.filter(r => r.id !== app.id)].slice(0, 6);
    setRecent(next); write(RECENT_KEY, next);
  };

  const q = search.trim().toLowerCase();
  const match = (a) => !q || `${a.name} ${a.description || ''} ${a.websiteUrl || ''}`.toLowerCase().includes(q);
  const shown = apps.filter(match).sort((a, b) => a.name.localeCompare(b.name));
  const pins = shown.filter(a => pinned.includes(a.id));
  const rest = q ? shown : shown.filter(a => !pinned.includes(a.id));
  const recentApps = recent.map(r => ({ ...r, app: apps.find(a => a.id === r.id) })).filter(r => r.app);

  const Tile = ({ app, big }) => {
    const on = pinned.includes(app.id);
    return (
      <div className={`ma-tile group ${big ? 'is-big' : ''}`} role="button" tabIndex={0}
        onClick={() => open(app)} onKeyDown={e => e.key === 'Enter' && open(app)} title={`Open ${app.name}`}>
        <span className={`ma-icon bg-gradient-to-br ${app.color || 'from-indigo-500 to-violet-600'}`}><Icon name={app.icon} size={big ? 24 : 20} strokeWidth={1.8} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[#17113d] truncate group-hover:text-[#2a2260]">{app.name}</span>
          <span className="block text-[12px] text-[#8a8a98] line-clamp-2 leading-snug mt-0.5">{app.description || host(app.websiteUrl) || 'Internal app'}</span>
          {app.websiteUrl && app.description && <span className="block text-[11px] text-[#b0b0bc] truncate font-mono mt-1">{host(app.websiteUrl)}</span>}
        </span>
        <span className="flex flex-col items-center gap-1 flex-shrink-0">
          <button onClick={e => { e.stopPropagation(); togglePin(app.id); }} aria-label={on ? 'Unpin' : 'Pin'} title={on ? 'Unpin' : 'Pin to top'}
            className={`ma-pin ${on ? 'is-on' : ''}`}><Star size={14} className={on ? 'fill-[#e3a21a] text-[#e3a21a]' : ''} /></button>
          <ExternalLink size={14} className="text-[#c4c4cf] group-hover:text-[#2a2260] transition-colors" />
        </span>
      </div>
    );
  };

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto min-w-0">
          <h1 className="text-[22px] font-semibold text-[#17113d] tracking-[-0.01em]">NXT Apps</h1>
          <p className="text-[12.5px] text-[#6b6b7b] mt-1.5">Your launcher for internal company websites — everything you have access to, one click away.</p>
        </div>
        {apps.length > 0 && (
          <div className="relative w-72 max-w-full">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
            <input ref={inputRef} value={search} onChange={e => setSearch(e.target.value)} placeholder="Find an app… (Enter to open)"
              onKeyDown={e => { if (e.key === 'Enter' && shown[0]) open(shown[0]); if (e.key === 'Escape') setSearch(''); }}
              className="h-10 w-full pl-8 pr-8 rounded-xl bg-white border border-[#e6e6ee] text-[13px] outline-none focus:border-[#2a2260] focus:ring-4 focus:ring-[#2a2260]/10 transition" />
            {search && <button onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md hover:bg-[#f4f4f8] flex items-center justify-center text-[#9a9aa8]"><X size={13} /></button>}
          </div>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="h-[88px] rounded-2xl bg-white border border-[#ececf2] animate-pulse" />)}</div>
      ) : error ? (
        <section className="pro-card text-center py-14 px-6">
          <span className="w-14 h-14 mx-auto rounded-2xl bg-[#fdeeee] text-[#b84a4a] flex items-center justify-center"><AppWindow size={24} /></span>
          <p className="text-[15px] font-semibold text-[#17113d] mt-4">Couldn't load your apps</p>
          <p className="text-[12.5px] text-[#8a8a98] mt-1">Something went wrong while loading this page.</p>
          <button onClick={load} className="pro-btn mt-5"><RefreshCw size={14} /> Try again</button>
        </section>
      ) : apps.length === 0 ? (
        /* Empty state: explain, show what's coming, give a next step */
        <section className="pro-card overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="p-8 md:p-10 flex flex-col justify-center">
              <span className="w-12 h-12 rounded-2xl bg-[#f1f0f7] text-[#2a2260] flex items-center justify-center"><AppWindow size={22} /></span>
              <h2 className="text-[20px] font-semibold text-[#17113d] mt-5">No apps here yet</h2>
              <p className="text-[13.5px] text-[#6b6b7b] mt-1.5 max-w-md">When HR gives you access to an internal tool, it shows up here as a tile — no bookmarks, no hunting for links.</p>
              <ul className="mt-6 space-y-3.5">
                {[
                  [KeyRound, 'Access is granted by HR', 'Each app appears once your access is approved.'],
                  [MousePointerClick, 'One click to open', 'Apps open in a new tab, right where you left off.'],
                  [Star, 'Pin your favourites', 'Star the tools you use daily to keep them on top.'],
                ].map(([I, t, d]) => (
                  <li key={t} className="flex gap-3">
                    <span className="w-8 h-8 rounded-lg bg-[#f4f4f8] text-[#2a2260] flex items-center justify-center flex-shrink-0"><I size={15} /></span>
                    <span><span className="block text-[13px] font-semibold text-[#17113d]">{t}</span><span className="block text-[12px] text-[#8a8a98]">{d}</span></span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2 mt-7">
                <button onClick={() => navigate('/chat')} className="pro-btn is-primary !h-10 !px-4"><MessageCircle size={14} /> Ask HR for access</button>
                <button onClick={load} className="pro-btn !h-10"><RefreshCw size={14} /> Check again</button>
              </div>
            </div>
            <div className="ma-stage relative min-h-[300px] flex items-center justify-center p-8">
              <div className="grid grid-cols-3 gap-4">
                {GHOSTS.map(([I, bg, fg], n) => (
                  <span key={n} className="ma-ghost" style={{ animationDelay: `${n * .35}s` }}>
                    <span className="w-11 h-11 rounded-xl flex items-center justify-center" style={{ background: bg, color: fg }}><I size={20} /></span>
                    <span className="block w-12 h-1.5 rounded-full bg-[#ececf2] mt-3" />
                    <span className="block w-8 h-1.5 rounded-full bg-[#f2f2f6] mt-1.5" />
                  </span>
                ))}
              </div>
              <span className="ma-lock"><Lock size={14} /> Waiting for access</span>
            </div>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
          <div className="space-y-5 min-w-0">
            {!q && pins.length > 0 && (
              <section>
                <p className="pro-label mb-2.5 inline-flex items-center gap-1.5"><Star size={12} className="fill-[#e3a21a] text-[#e3a21a]" /> Pinned</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">{pins.map(a => <Tile key={a.id} app={a} big />)}</div>
              </section>
            )}
            <section>
              <p className="pro-label mb-2.5">{q ? `${shown.length} result${shown.length === 1 ? '' : 's'} for “${search.trim()}”` : pins.length ? 'All apps' : `${apps.length} app${apps.length === 1 ? '' : 's'}`}</p>
              {rest.length === 0 ? (
                <div className="pro-card text-center py-12"><p className="text-[14px] font-semibold text-[#17113d]">{q ? 'No app matches' : 'Everything is pinned'}</p><p className="text-[12.5px] text-[#8a8a98] mt-1">{q ? 'Try another name.' : 'Your pinned apps are above.'}</p></div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">{rest.map(a => <Tile key={a.id} app={a} />)}</div>
              )}
            </section>
          </div>

          <aside className="space-y-5">
            <section className="pro-card overflow-hidden">
              <div className="px-5 py-4 border-b border-[#efeff4] flex items-center gap-2"><Clock3 size={15} className="text-[#8a8a98]" /><h2 className="text-[14px] font-semibold text-[#17113d]">Recently opened</h2></div>
              {recentApps.length === 0 ? <p className="px-5 py-6 text-[12.5px] text-[#8a8a98]">Apps you open will show up here.</p> : (
                <ul className="p-2">
                  {recentApps.map(({ app, at }) => (
                    <li key={app.id}>
                      <button onClick={() => open(app)} className="co-service group">
                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-white flex-shrink-0 bg-gradient-to-br ${app.color || 'from-indigo-500 to-violet-600'}`}><Icon name={app.icon} size={15} /></span>
                        <span className="flex-1 min-w-0 text-left"><span className="block text-[13px] font-medium text-[#17113d] truncate">{app.name}</span><span className="block text-[11.5px] text-[#9a9aa8]">{ago(at)}</span></span>
                        <ExternalLink size={13} className="text-[#d0d0da] group-hover:text-[#2a2260]" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="pro-card p-5">
              <p className="text-[14px] font-semibold text-[#17113d]">Need another app?</p>
              <p className="text-[12.5px] text-[#8a8a98] mt-1">Access is granted by HR. Tell them which tool you need and why.</p>
              <button onClick={() => navigate('/chat')} className="pro-btn mt-4 w-full"><MessageCircle size={14} /> Ask HR</button>
              <p className="text-[11.5px] text-[#9a9aa8] mt-4 flex items-start gap-1.5"><ShieldCheck size={13} className="text-[#2f8f4e] flex-shrink-0 mt-px" /> Apps open in a new tab; some may ask you to sign in again.</p>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
