import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, LayoutGrid } from 'lucide-react';
import { Empty } from './page/Kit';
import CountUp from './home/CountUp';
import './modulelanding.css';

/**
 * Reusable module landing page — the front door for a group of tools
 * (Time Tracker, Attendance, Leave Tracker…). One light hero carrying real
 * live numbers for THIS module (not decoration) plus one genuine one-click
 * action, then a grid of tiles — each tinted in its own colour and, where
 * the module has something real to say, wearing a small live status badge
 * instead of being a bare menu button.
 *
 * Props:
 *   - title, description: as before
 *   - items: [{ key, label, icon, color, to, badge?, badgeTone?, live? }]
 *       badge: a short real string ("3 pending", "7.5h today") — omitted
 *       entirely (not faked) when the module has no real number to show yet.
 *       live: true pulses a small green dot on the tile (e.g. a running timer).
 *   - stats: [{ icon, label, value, tone? }] — small real KPI chips in the
 *       hero. `value` is CountUp-animated when numeric, printed as-is
 *       otherwise (a time, a name). Pass [] / omit while data is loading —
 *       the hero simply shows no chips rather than placeholder zeros.
 *   - quickAction: { label, icon, onClick, busy?, tone? } — the one action
 *       someone opening this module most likely wants right now.
 *   - colsLg: Grid columns on large screens (default: 6)
 */
const GRID_COLS = { 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6' };
// sm value = min(colsLg, 4), so the column count scales up monotonically
// (3 → 3 → 3, 4 → 4 → 4, 5/6 → 4 → 5/6) instead of shrinking mid-scale.
const GRID_COLS_SM = { 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4', 5: 'sm:grid-cols-4', 6: 'sm:grid-cols-4' };

// Tailwind text-color class -> a soft tint / bold ink pair, in the same
// pastel-tile language used across the rest of the app (Leave, Policies,
// Announcements…). Every `color` the three landing pages actually pass
// is covered; anything unrecognised falls back to a neutral navy tone
// instead of silently defaulting to blue.
const TONE = {
  'text-blue-600':    { bg: '#e8f1fd', fg: '#2563c9' },
  'text-emerald-600': { bg: '#e6f6f3', fg: '#1f8f7a' },
  'text-green-600':   { bg: '#e8f5ec', fg: '#2f8f4e' },
  'text-purple-600':  { bg: '#f1edfc', fg: '#6a48c9' },
  'text-violet-600':  { bg: '#f4eefb', fg: '#6b4ba8' },
  'text-indigo-600':  { bg: '#ecebf6', fg: '#4b3ca8' },
  'text-amber-600':   { bg: '#fdf4e3', fg: '#a06a0a' },
  'text-teal-600':    { bg: '#e6f6fc', fg: '#1b7fa6' },
  'text-rose-600':    { bg: '#fdeef2', fg: '#c2316e' },
  'text-slate-600':   { bg: '#f1f1f5', fg: '#6b6b7b' },
};
const DEFAULT_TONE = { bg: '#ecebf6', fg: '#2a2260' };
const toneOf = (color) => TONE[color] || DEFAULT_TONE;

export default function ModuleLanding({ title, description, items, colsLg = 6, stats = [], quickAction = null }) {
  const navigate = useNavigate();
  const preview = items.slice(0, 4);

  return (
    <div className="ml-page">
      {/* ── Hero: real numbers, not decoration ── */}
      <section className="ml-hero">
        <div className="ml-hero-l">
          <span className="ml-eyebrow"><LayoutGrid size={12} /> {items.length} tool{items.length === 1 ? '' : 's'} inside</span>
          <h1>{title}</h1>
          <p>{description}</p>

          {(stats.length > 0 || quickAction) && (
            <div className="ml-hero-row">
              {stats.map((s, i) => (
                <span key={s.label} className="ml-stat" style={{ '--i': i }}>
                  <span className="ml-stat-ico" style={{ background: (s.tone || DEFAULT_TONE).bg, color: (s.tone || DEFAULT_TONE).fg }}>
                    <s.icon size={13} strokeWidth={2} />
                  </span>
                  <span>
                    <b>{typeof s.value === 'number' ? <CountUp value={s.value} decimals={s.value % 1 ? 1 : 0} /> : s.value}</b>
                    <small>{s.label}</small>
                  </span>
                </span>
              ))}
              {quickAction && (
                <button type="button" onClick={quickAction.onClick} disabled={quickAction.busy} className="ml-quick" style={{ '--i': stats.length }}>
                  {quickAction.busy ? <span className="ml-spin" /> : quickAction.icon && <quickAction.icon size={14} />}
                  {quickAction.label}
                </button>
              )}
            </div>
          )}
        </div>
        {preview.length > 0 && (
          <div className="ml-orbit" aria-hidden="true">
            {preview.map((it, i) => {
              const t = toneOf(it.color);
              return (
                <span key={it.key} className="ml-orbit-ico" style={{ '--bg': t.bg, '--fg': t.fg, '--i': i }}>
                  <it.icon size={20} strokeWidth={1.8} />
                </span>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Tiles ── */}
      {items.length === 0 ? (
        <div className="ml-card"><Empty icon={LayoutGrid} title="Nothing to show here yet" text="Tools you have access to will appear here." /></div>
      ) : (
        <div className={`ml-grid grid grid-cols-2 ${GRID_COLS_SM[colsLg] || 'sm:grid-cols-4'} ${GRID_COLS[colsLg] || 'lg:grid-cols-6'}`}>
          {items.map(({ key, label, icon: Icon, color, to, badge, badgeTone, live }, i) => {
            const t = toneOf(color);
            const bt = badgeTone || t;
            return (
              <button key={key} type="button" onClick={() => navigate(to)} title={`Open ${label}`}
                className="ml-tile" style={{ '--bg': t.bg, '--fg': t.fg, '--i': i }}>
                {live && <span className="ml-tile-live" aria-label="Live" />}
                <span className="ml-tile-ico"><Icon size={22} strokeWidth={1.8} /></span>
                <span className="ml-tile-label">{label}</span>
                {badge ? (
                  <span className="ml-tile-badge" style={{ background: bt.bg, color: bt.fg }}>{badge}</span>
                ) : (
                  <span className="ml-tile-go">Open <ArrowRight size={12} /></span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
