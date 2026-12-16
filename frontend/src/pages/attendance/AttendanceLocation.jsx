/**
 * AttendanceLocation.jsx — Attendance → Location
 *
 * Location history for check-ins / check-outs. Data is captured by the browser
 * at the moment of each action (see AttendanceContext + geoPermission) and read
 * back here from GET /attendance/location.
 *
 * Scope (enforced server-side):
 *   • Employees / Team Leads — only their own records.
 *   • HR / Super Admin       — all employees, with an employee filter.
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapPin, LogIn, LogOut, ExternalLink, Filter, ChevronLeft, ChevronRight, RefreshCw, Navigation,
  Building2, Home, Crosshair, Sparkles,
} from 'lucide-react';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isFullAccess } from '../../utils/roles';
import { reverseGeocode, coordKey } from '../../utils/reverseGeocode';
import { useFormat, formatInstantTime } from '../../utils/datetime';

const TYPE_OPTIONS = [
  { key: '',         label: 'Check-in & Check-out' },
  { key: 'checkin',  label: 'Check-in only' },
  { key: 'checkout', label: 'Check-out only' },
];

// Work Mode is derived server-side from the configured office geofence: within
// the office radius → Office, otherwise → Work From Home. `undefined` (unknown)
// when the office isn't configured or the log has no GPS fix.
const WORK_MODE_PILL = {
  office: { label: 'Office',             cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: <Building2 size={12} /> },
  wfh:    { label: 'Work From Home',     cls: 'bg-amber-50 text-amber-700 border-amber-200',       icon: <Home size={12} /> },
};

// Why a row has no coordinates — recorded alongside the punch since it can no
// longer only ever be a silent gap (see AttendanceContext's captureLocationInBackground).
// A granted-consent miss is stored as "always:no_signal" / "once:gps_timeout"
// etc — the part after the colon is the browser's own reason (see
// geoPermission.js's GPS_ERROR_NAME), not just "consent was fine, mystery
// failure" every time.
const GPS_FAILURE_REASON = {
  no_signal: 'no usable signal — no WiFi/GPS to determine a position',
  gps_timeout: 'the device took too long to respond',
  permission_denied: 'the device refused the request after consent was already granted',
  unsupported: "this browser doesn't support location",
  unavailable: 'no fix was returned',
};
const MISS_REASON = {
  denied: 'Location was declined for this punch',
  browser_denied: 'Location is blocked in this browser',
  interrupted: 'The page was closed or navigated away from before location could be found',
};
function missReason(status) {
  if (!status) return null;
  if (MISS_REASON[status]) return MISS_REASON[status];
  const [consent, gpsError] = status.split(':');
  if (consent === 'always' || consent === 'once') {
    return `Permission was granted, but ${GPS_FAILURE_REASON[gpsError] || 'no GPS fix could be obtained'}`;
  }
  return null;
}

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const fmtTime = (d, timeFormat) => d ? formatInstantTime(d, timeFormat) : '—';
const coordStr = (v) => (v === null || v === undefined) ? null : Number(v).toFixed(5);

/* All punches as faint dots; the selected day drawn bold — IN and OUT pins
 * joined by a dashed route — so the map always answers "where was I that day". */
const pin = (label, bg, below = false) => {
  const tag = `<div style="background:${bg};color:#fff;font:700 11px/1 'DM Sans',sans-serif;letter-spacing:.06em;padding:7px 10px;border-radius:10px;box-shadow:0 10px 22px -8px rgba(14,10,38,.55);border:2px solid #fff">${label}</div>`;
  const stem = `<div style="width:2px;height:10px;background:${bg}"></div>`;
  const dot = `<div style="width:10px;height:10px;border-radius:999px;background:${bg};border:3px solid #fff;box-shadow:0 0 0 6px ${bg}33"></div>`;
  return L.divIcon({
    className: '',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,${below ? '-5px' : '-100%'})">${below ? dot + stem + tag : tag + stem + dot}</div>`,
    iconSize: [0, 0],
  });
};
function JourneyMap({ rows, day, office }) {
  const holder = useRef(null);
  const map = useRef(null);
  const dots = useRef(null);
  const focus = useRef(null);
  useEffect(() => {
    if (!holder.current || map.current) return undefined;
    map.current = L.map(holder.current, { zoomControl: false, attributionControl: false, scrollWheelZoom: false }).setView([11.0168, 76.9558], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'loc-tiles' }).addTo(map.current);
    L.control.zoom({ position: 'topright' }).addTo(map.current);
    dots.current = L.layerGroup().addTo(map.current);
    focus.current = L.layerGroup().addTo(map.current);
    const ro = new ResizeObserver(() => map.current?.invalidateSize());
    ro.observe(holder.current);
    return () => { ro.disconnect(); map.current?.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    if (!map.current) return;
    dots.current.clearLayers();
    if (office) {
      L.circle([office.lat, office.lng], { radius: office.radius || 250, color: '#2f8f4e', weight: 1.5, dashArray: '4 4', fillColor: '#2f8f4e', fillOpacity: 0.08 })
        .bindTooltip('Office area').addTo(dots.current);
    }
    rows.filter(r => r.latitude != null).forEach(r => {
      L.circleMarker([r.latitude, r.longitude], { radius: 4, weight: 0, fillColor: '#2a2260', fillOpacity: 0.25 }).addTo(dots.current);
    });
  }, [rows, office]);
  useEffect(() => {
    if (!map.current) return;
    focus.current.clearLayers();
    const inR = day?.in, outR = day?.out;
    const pts = [inR, outR].filter(r => r && r.latitude != null);
    if (!pts.length) {
      const all = rows.filter(r => r.latitude != null);
      if (all.length) map.current.fitBounds(L.latLngBounds(all.map(r => [r.latitude, r.longitude])).pad(0.4), { maxZoom: 15 });
      return;
    }
    if (pts.length === 2) {
      L.polyline(pts.map(r => [r.latitude, r.longitude]), { color: '#2a2260', weight: 3, dashArray: '2 8', lineCap: 'round' }).addTo(focus.current);
    }
    if (inR?.latitude != null) L.marker([inR.latitude, inR.longitude], { icon: pin('IN', '#2f8f4e'), zIndexOffset: 1000 }).addTo(focus.current);
    if (outR?.latitude != null) L.marker([outR.latitude, outR.longitude], { icon: pin('OUT', '#2a2260', true), zIndexOffset: 900 }).addTo(focus.current);
    const b = L.latLngBounds(pts.map(r => [r.latitude, r.longitude]));
    map.current.flyToBounds(b.pad(1.2), { maxZoom: 16, duration: 0.8 });
  }, [day, rows]);
  return <div ref={holder} className="absolute inset-0" />;
}

function TypeBadge({ type }) {
  const isIn = type === 'checkin';
  return (
    <span className={`inline-flex items-center gap-1.5 text-[14px] font-semibold px-2.5 py-1 rounded-full ${isIn ? 'bg-emerald-50 text-emerald-700' : 'bg-indigo-50 text-indigo-700'}`}>
      {isIn ? <LogIn size={13} /> : <LogOut size={13} />}{isIn ? 'Check-in' : 'Check-out'}
    </span>
  );
}

export default function AttendanceLocation() {
  const { user } = useAuth();
  const { timeFormat } = useFormat();
  const full = isFullAccess(user);

  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(30);
  const [loading, setLoading] = useState(true);

  const [type, setType] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [directory, setDirectory] = useState([]);
  // Resolved place names keyed by rounded coordinate — display only, derived
  // from the captured coordinates (see reverseGeocode). Generic stored labels
  // like "Office" are never shown.
  const [places, setPlaces] = useState({});
  // Office area keyword from settings (e.g. "Saibaba Colony"). Work Mode is
  // determined by checking whether the resolved address contains this string.

  // Employee filter (HR / Super Admin only).
  useEffect(() => {
    if (!full) return;
    api.get('/org/directory').then(r => setDirectory(r.data.data || [])).catch(() => {});
  }, [full]);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (type) params.set('type', type);
    if (full && employeeId) params.set('employeeId', employeeId);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    params.set('page', page);
    params.set('limit', limit);
    api.get(`/attendance/location?${params.toString()}`)
      .then(r => {
        setRows(r.data.data || []);
        setTotal(r.data.total || 0);
      })
      .catch(() => { setRows([]); setTotal(0); })
      .finally(() => setLoading(false));
  }, [type, employeeId, startDate, endDate, page, limit, full]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [type, employeeId, startDate, endDate]);

  // Resolve the actual place name for every row that has coordinates. Cached in
  // reverseGeocode, so revisited spots resolve instantly without re-requesting.
  useEffect(() => {
    let cancelled = false;
    const pending = rows.filter(l => {
      const k = coordKey(l.latitude, l.longitude);
      return k && places[k] === undefined;
    });
    if (pending.length === 0) return;
    (async () => {
      for (const l of pending) {
        const k = coordKey(l.latitude, l.longitude);
        const name = await reverseGeocode(l.latitude, l.longitude);
        if (cancelled) return;
        setPlaces(p => ({ ...p, [k]: name ?? null }));
      }
    })();
    return () => { cancelled = true; };
    // `places` intentionally omitted — the coordinate-key guard prevents refetch loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  const filteredDirectory = employeeSearch
    ? directory.filter(e => `${e.firstName} ${e.lastName} ${e.employeeId || ''}`.toLowerCase().includes(employeeSearch.toLowerCase()))
    : directory;

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const colSpan = full ? 6 : 5;

  const [selKey, setSelKey] = useState(null);
  const [office, setOffice] = useState(null);
  useEffect(() => {
    api.get('/org-setup/locations').then(r => {
      const list = r.data.data || r.data || [];
      const o = (Array.isArray(list) ? list : []).find(w => w.latitude != null && (w.geofenceEnabled ?? w.geofence_enabled ?? true));
      if (o) setOffice({ lat: Number(o.latitude), lng: Number(o.longitude), radius: Number(o.radiusMeters ?? o.radius_meters ?? 250) });
    }).catch(() => {});
  }, []);

  const iso = (d) => d.toLocaleDateString('en-CA');
  const now = new Date();
  const RANGES = [
    { key: 'all', label: 'All', s: '', e: '' },
    { key: 'week', label: '7 days', s: iso(new Date(now.getTime() - 6 * 86400000)), e: iso(now) },
    { key: 'month', label: 'This month', s: iso(new Date(now.getFullYear(), now.getMonth(), 1)), e: iso(now) },
  ];
  const activeRange = RANGES.find(r => r.s === startDate && r.e === endDate)?.key || (startDate || endDate ? 'custom' : 'all');

  const days = (() => {
    const m = new Map();
    rows.forEach(r => {
      const key = `${new Date(r.capturedAt).toLocaleDateString('en-CA')}|${full ? r.employee?._id : ''}`;
      if (!m.has(key)) m.set(key, { key, date: new Date(r.capturedAt), employee: r.employee, ins: [], outs: [] });
      (r.type === 'checkin' ? m.get(key).ins : m.get(key).outs).push(r);
    });
    return [...m.values()].map(d => {
      const inR = d.ins.sort((x, y) => new Date(x.capturedAt) - new Date(y.capturedAt))[0];
      const outR = d.outs.sort((x, y) => new Date(y.capturedAt) - new Date(x.capturedAt))[0];
      const mode = inR?.workMode || outR?.workMode || null;
      const mins = inR && outR ? Math.max(0, Math.round((new Date(outR.capturedAt) - new Date(inR.capturedAt)) / 60000)) : null;
      return { ...d, in: inR, out: outR, mode, mins };
    });
  })();
  const sel = days.find(d => d.key === selKey) || days[0] || null;
  const officeDays = days.filter(d => d.mode === 'office').length;
  const homeDays = days.filter(d => d.mode === 'wfh').length;
  const missN = rows.filter(r => r.latitude == null).length;
  const dur = (m) => (m == null ? '—' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`);
  const distM = (a2, b2) => {
    if (!a2 || !b2 || a2.latitude == null || b2.latitude == null) return null;
    const R = 6371000, t = (x) => (x * Math.PI) / 180;
    const dLa = t(b2.latitude - a2.latitude), dLo = t(b2.longitude - a2.longitude);
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(a2.latitude)) * Math.cos(t(b2.latitude)) * Math.sin(dLo / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  };

  const placeOf = (r) => {
    if (!r) return null;
    const ck = coordKey(r.latitude, r.longitude);
    if (!ck) return { text: 'Location unavailable', muted: true, title: missReason(r.permissionStatus) };
    const p = places[ck];
    if (p === undefined) return { text: 'Finding place…', muted: true };
    return { text: p || `${coordStr(r.latitude)}, ${coordStr(r.longitude)}` };
  };
  const MODE = {
    office: { label: 'Office', icon: <Building2 size={13} />, cls: 'bg-[#e9f6ee] text-[#1f7a3e]', dot: '#2f8f4e' },
    wfh:    { label: 'Home',   icon: <Home size={13} />,      cls: 'bg-[#fdf4e3] text-[#a06a0a]', dot: '#e3a21a' },
  };

  const H = 'lg:h-[calc(100vh-250px)] lg:min-h-[540px]';
  const DetailTime = ({ r, label, fg }) => {
    const pl = placeOf(r);
    return (
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: fg }}>
          <span className="w-2 h-2 rounded-full" style={{ background: fg }} />{label}
        </p>
        <p className="text-[24px] font-semibold text-[#17113d] tabular-nums leading-tight mt-1">{r ? fmtTime(r.capturedAt, timeFormat) : '—'}</p>
        <p className={`text-[13px] mt-1 leading-snug ${pl?.muted ? 'text-[#a3a3b0]' : 'text-[#4a4a5a]'}`} title={pl?.title}>{pl?.text || 'Not recorded'}</p>
      </div>
    );
  };

  return (
    <div className="min-h-full bg-[#f6f7fa] px-6 py-5 space-y-4">

      {/* ── One toolbar: title + summary on the left, filters on the right ── */}
      <div className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-xl bg-[#ecebf3] text-[#2a2260] flex items-center justify-center"><MapPin size={20} /></span>
          <div>
            <h1 className="text-[17px] font-semibold text-[#17113d] leading-tight">Where you worked</h1>
            <p className="text-[12.5px] text-[#8a8a98] mt-0.5">
              <span className="text-[#1f7a3e] font-semibold">{officeDays} office</span>
              <span className="mx-1.5 text-[#c4c4cf]">·</span>
              <span className="text-[#a06a0a] font-semibold">{homeDays} home</span>
              {missN > 0 && <><span className="mx-1.5 text-[#c4c4cf]">·</span><span className="text-[#c43b3b] font-semibold">{missN} without GPS</span></>}
              <span className="mx-1.5 text-[#c4c4cf]">·</span>{days.length} days
            </p>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {full && (
            <select value={employeeId} onChange={e => { setEmployeeId(e.target.value); setSelKey(null); }}
              className="h-10 border border-[#e2e2ea] rounded-xl px-3 text-[13px] bg-white focus:outline-none max-w-[220px]">
              <option value="">All employees</option>
              {filteredDirectory.map(e => <option key={e._id} value={e._id}>{e.firstName} {e.lastName}{e.employeeId ? ` (${e.employeeId})` : ''}</option>)}
            </select>
          )}
          <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
            {[...RANGES, { key: 'custom', label: 'Custom' }].map(r => (
              <button key={r.key}
                onClick={() => { if (r.key === 'custom') { setStartDate(startDate || iso(new Date(now.getTime() - 13 * 86400000))); setEndDate(endDate || iso(now)); } else { setStartDate(r.s); setEndDate(r.e); } setSelKey(null); }}
                className={`h-8 px-3.5 rounded-lg text-[13px] font-medium transition-all ${activeRange === r.key ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{r.label}</button>
            ))}
          </div>
          {activeRange === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="h-10 border border-[#e2e2ea] rounded-xl px-2.5 text-[13px] bg-white focus:outline-none" />
              <span className="text-[#c4c4cf]">→</span>
              <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="h-10 border border-[#e2e2ea] rounded-xl px-2.5 text-[13px] bg-white focus:outline-none" />
            </div>
          )}
          <button onClick={load} className="att-icon-btn border border-[#e2e2ea] !w-10 !h-10" title="Refresh"><RefreshCw size={15} /></button>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-4 items-stretch">
        {/* ── Days ── */}
        <section className={`col-span-12 lg:col-span-4 bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] overflow-hidden flex flex-col ${H}`}>
          <p className="px-5 pt-4 pb-2 text-[11.5px] font-bold uppercase tracking-[.14em] text-[#9a9aa8]">Pick a day</p>
          <div className="flex-1 overflow-y-auto px-2.5 pb-2.5">
            {loading ? (
              <div className="flex justify-center py-14"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
            ) : days.length === 0 ? (
              <div className="text-center py-14 px-6">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ecebf3] flex items-center justify-center text-[#2a2260]"><MapPin size={24} /></div>
                <p className="text-[14px] font-semibold text-[#17113d] mt-3">No locations in this period</p>
                <p className="text-[12.5px] text-[#8a8a98] mt-1">Allow location in your browser when you check in, and your days will appear here.</p>
              </div>
            ) : days.map(d => {
              const on = sel?.key === d.key;
              const mode = d.mode ? MODE[d.mode] : null;
              return (
                <button key={d.key} onClick={() => setSelKey(d.key)}
                  className={`w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-all mb-1 ${on ? 'border-[#2a2260] bg-[#f4f4f8] shadow-[inset_3px_0_0_#2a2260]' : 'border-transparent hover:bg-[#f9f9fb]'}`}>
                  <span className="w-10 text-center flex-shrink-0">
                    <span className="block text-[10.5px] font-semibold uppercase text-[#9a9aa8]">{d.date.toLocaleDateString('en-US', { weekday: 'short' })}</span>
                    <span className="block text-[18px] font-semibold text-[#17113d] leading-tight">{d.date.getDate()}</span>
                  </span>
                  <span className="flex-1 min-w-0">
                    {full && <span className="block text-[12px] font-semibold text-[#4a4a5a] truncate">{d.employee?.firstName} {d.employee?.lastName}</span>}
                    <span className="block text-[13.5px] font-semibold text-[#17113d] tabular-nums">
                      {d.in ? fmtTime(d.in.capturedAt, timeFormat) : '—'} <span className="text-[#c4c4cf] font-normal">–</span> {d.out ? fmtTime(d.out.capturedAt, timeFormat) : <span className="text-[#a3a3b0] font-normal">no check-out</span>}
                    </span>
                    <span className="block text-[12px] text-[#8a8a98] mt-0.5">{d.mins != null ? `${dur(d.mins)} on site` : 'Incomplete day'}</span>
                  </span>
                  {mode && <span className={`flex-shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full ${mode.cls}`}>{mode.icon}{mode.label}</span>}
                </button>
              );
            })}
          </div>
          {totalPages > 1 && (
            <div className="px-4 py-2.5 border-t border-[#efeff4] flex items-center justify-between text-[12px] text-[#8a8a98]">
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="att-icon-btn !w-7 !h-7"><ChevronLeft size={14} /></button>
              Page {page} of {totalPages}
              <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="att-icon-btn !w-7 !h-7"><ChevronRight size={14} /></button>
            </div>
          )}
        </section>

        {/* ── The selected day: details first, then the map ── */}
        <div className={`col-span-12 lg:col-span-8 flex flex-col gap-4 ${H}`}>
          {sel ? (
            <section key={sel.key} className="bg-white rounded-2xl border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] px-6 py-5"
              style={{ animation: 'hm-rise .35s cubic-bezier(.2,.8,.2,1) both' }}>
              <div className="flex items-center gap-3 pb-4 border-b border-[#f1f1f5]">
                <p className="text-[16px] font-semibold text-[#17113d]">{sel.date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
                {sel.mode && <span className={`inline-flex items-center gap-1.5 text-[12px] font-semibold px-3 py-1 rounded-full ${MODE[sel.mode].cls}`}>{MODE[sel.mode].icon}{sel.mode === 'office' ? 'Office' : 'Home'}</span>}
                <span className="ml-auto text-[13px] text-[#4a4a5a]"><span className="font-semibold text-[#17113d]">{dur(sel.mins)}</span> on site</span>
              </div>
              <div className="grid grid-cols-2 gap-6 pt-4">
                <DetailTime r={sel.in} label="Checked in" fg="#2f8f4e" />
                <DetailTime r={sel.out} label="Checked out" fg="#2a2260" />
              </div>
            </section>
          ) : null}

          <section className="relative flex-1 min-h-[320px] rounded-2xl overflow-hidden border border-[#ececf2] shadow-[0_10px_26px_-22px_rgba(23,17,61,.25)] bg-[#e9eef3]">
            <JourneyMap rows={rows} day={sel} office={office} />
            <div className="absolute left-3 bottom-3 z-[500] flex items-center gap-3 bg-white/95 rounded-lg px-3 py-1.5 text-[11.5px] text-[#4a4a5a] shadow">
              <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-[#2f8f4e]" />In</span>
              <span className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-[#2a2260]" />Out</span>
              {office && <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded-full border border-dashed border-[#2f8f4e] bg-[#2f8f4e]/10" />Office area</span>}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
