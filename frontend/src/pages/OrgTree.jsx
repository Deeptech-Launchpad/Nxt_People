import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Minus, Plus, Maximize2, ChevronDown, ChevronUp, Mail, Phone, X, Users, ArrowUpRight, LocateFixed, MessageCircle, Network, Building2, Layers, Crown } from 'lucide-react';
import api from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { tintOf } from '../components/page/Kit';
import CountUp from '../components/home/CountUp';
import './org/orgchart.css';

/* ─────────────────────────────────────────────────────────────────────────
 *  Org chart — the company as a picture.
 *  Opens on the path to *you*. Managers branch out as a tree; the people in a
 *  team who have no reports of their own sit together in one tidy grid box,
 *  so a 15-person team doesn't become a mile-wide row. Live presence dots,
 *  department highlighting, search, zoom and drag-to-pan.
 * ──────────────────────────────────────────────────────────────────────── */

const PRESENCE = { in: ['#2f9e5b', 'In now'], out: ['#a3a2b5', 'Checked out'], onLeave: ['#7a5fd3', 'On leave'], yetToCheckIn: [null, 'Not in yet'] };
const nm = (e) => `${e.firstName || ''} ${e.lastName || ''}`.trim();

function Face({ e, size = 42 }) {
  const [bg, fg] = tintOf(nm(e));
  const [err, setErr] = useState(false);
  const dot = PRESENCE[e.presence]?.[0];
  return (
    <span className="oc-face" style={{ width: size, height: size, background: bg, color: fg, fontSize: size * .36 }}>
      {e.photoUrl && !err ? <img src={e.photoUrl} alt="" onError={() => setErr(true)} /> : nm(e).split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}
      {dot && <i style={{ background: dot }} className={e.presence === 'in' ? 'is-live' : ''} />}
    </span>
  );
}

export default function OrgTree() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [emps, setEmps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(() => new Set());
  const [focus, setFocus] = useState(null);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [dept, setDept] = useState(null);
  const canvas = useRef(null);
  const stage = useRef(null);
  const me = user?._id;

  useEffect(() => {
    api.get('/org/directory').then(r => setEmps(r.data.data || [])).catch(() => setEmps([])).finally(() => setLoading(false));
  }, []);

  const { byId, kids, roots, size, depth, depts, managers } = useMemo(() => {
    const byId = Object.fromEntries(emps.map(e => [e._id, e]));
    const kids = {};
    emps.forEach(e => { const m = e.reportingManagerId; if (m && byId[m] && m !== e._id) (kids[m] = kids[m] || []).push(e); });
    Object.values(kids).forEach(list => list.sort((a, b) => ((kids[b._id]?.length || 0) - (kids[a._id]?.length || 0)) || `${a.firstName}`.localeCompare(`${b.firstName}`)));
    const reach = new Set();
    const mark = (id) => { if (reach.has(id)) return; reach.add(id); (kids[id] || []).forEach(k => mark(k._id)); };
    const roots = emps.filter(e => !e.reportingManagerId || !byId[e.reportingManagerId]);
    roots.forEach(r => mark(r._id));
    emps.forEach(e => { if (!reach.has(e._id)) { roots.push(e); mark(e._id); } });
    const size = {}; let depth = 0;
    const count = (id, d, seen) => {
      if (seen.has(id)) return 0; seen.add(id); depth = Math.max(depth, d);
      return (size[id] = (kids[id] || []).reduce((s, k) => s + 1 + count(k._id, d + 1, seen), 0));
    };
    const seen = new Set(); roots.forEach(r => count(r._id, 1, seen));
    const dc = {}; emps.forEach(e => { if (e.department) dc[e.department] = (dc[e.department] || 0) + 1; });
    const depts = Object.entries(dc).sort((a, b) => b[1] - a[1]);
    return { byId, kids, roots, size, depth, depts, managers: Object.keys(kids).length };
  }, [emps]);

  const chainTo = (id, base) => {
    const s = new Set(base); let cur = byId[id]; const guard = new Set();
    while (cur?.reportingManagerId && byId[cur.reportingManagerId] && !guard.has(cur._id)) {
      guard.add(cur._id); s.add(cur.reportingManagerId); cur = byId[cur.reportingManagerId];
    }
    return s;
  };
  const scrollTo = (id) => setTimeout(() => document.getElementById(`ot-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' }), 120);

  // First load: open the roots and the path down to me.
  useEffect(() => {
    if (!roots.length) return;
    const base = new Set(roots.map(r => r._id));
    const s = me && byId[me] ? chainTo(me, base) : base;
    setOpen(s);
    if (me && byId[me]) scrollTo(me); else requestAnimationFrame(() => { const c = canvas.current; if (c) c.scrollLeft = (c.scrollWidth - c.clientWidth) / 2; });
  }, [roots.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id) => setOpen(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const fit = () => requestAnimationFrame(() => {
    const c = canvas.current, st = stage.current; if (!c || !st) return;
    const z = Math.max(.4, Math.min(1, (c.clientWidth - 40) / (st.scrollWidth / (zoom || 1))));
    setZoom(+z.toFixed(2));
    requestAnimationFrame(() => { c.scrollLeft = (c.scrollWidth - c.clientWidth) / 2; c.scrollTop = 0; });
  });
  const expandAll = () => { setOpen(new Set(Object.keys(kids))); setTimeout(fit, 80); };
  const collapse = () => { setOpen(new Set(roots.map(r => r._id))); setZoom(1); setFocus(null); };
  const jump = (id) => { setOpen(o => { const s = chainTo(id, o); return s; }); setFocus(id); setQ(''); scrollTo(id); };
  const findMe = () => { if (me && byId[me]) jump(me); };

  const matches = q.trim().length < 1 ? [] : emps.filter(e =>
    `${nm(e)} ${e.designation || ''} ${e.department || ''} ${e.employeeId || ''}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 7);
  const onSearchKey = (e) => {
    if (!matches.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => (h + 1) % matches.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => (h - 1 + matches.length) % matches.length); }
    if (e.key === 'Enter') { e.preventDefault(); jump(matches[Math.min(hi, matches.length - 1)]._id); }
    if (e.key === 'Escape') setQ('');
  };

  /* drag to pan */
  const drag = useRef(null);
  const onDown = (e) => { if (e.target.closest('button, a, input')) return; const el = canvas.current; drag.current = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop }; el.classList.add('is-drag'); };
  const onMove = (e) => { const d = drag.current; if (!d) return; const el = canvas.current; el.scrollLeft = d.l - (e.clientX - d.x); el.scrollTop = d.t - (e.clientY - d.y); };
  const onUp = () => { drag.current = null; canvas.current?.classList.remove('is-drag'); };

  const dim = (e) => dept && e.department !== dept;

  const Card = ({ e, d }) => {
    const children = kids[e._id] || [];
    const isOpen = open.has(e._id) && children.length > 0;
    const [, fg] = tintOf(e.department || '');
    const isMe = e._id === me;
    return (
      <div id={`ot-${e._id}`} className={`oc-card ${focus === e._id ? 'is-focus' : ''} ${isMe ? 'is-me' : ''} ${dim(e) ? 'is-dim' : ''}`} style={{ '--c': fg, '--d': `${Math.min(d, 5) * 70}ms` }}>
        {isMe && <span className="oc-you">You</span>}
        <button onClick={() => setFocus(e._id)} className="oc-card-btn">
          <Face e={e} />
          <span className="min-w-0 flex-1">
            <b>{nm(e)}</b>
            <small>{e.designation || '—'}</small>
            {e.department && <em>{e.department}</em>}
          </span>
        </button>
        {children.length > 0 && (
          <button onClick={() => toggle(e._id)} className={`oc-toggle ${isOpen ? 'is-open' : ''}`} title={isOpen ? 'Fold team' : 'Show team'}>
            <Users size={11} />{children.length}{size[e._id] > children.length && <span>· {size[e._id]}</span>}
            {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}
      </div>
    );
  };

  const renderNode = (e, d, seen) => {
    if (seen.has(e._id)) return null;
    const next = new Set(seen); next.add(e._id);
    const children = kids[e._id] || [];
    const isOpen = open.has(e._id) && children.length > 0;
    const leads = children.filter(c => (kids[c._id] || []).length);
    const leaves = children.filter(c => !(kids[c._id] || []).length);
    const grid = leaves.length > 4;
    return (
      <li key={e._id}>
        <Card e={e} d={d} />
        {isOpen && (
          <ul className="ot-kids">
            {(grid ? leads : children).map(c => renderNode(c, d + 1, next))}
            {grid && (
              <li key={`${e._id}-team`}>
                <div className="oc-team" style={{ '--cols': Math.min(4, Math.ceil(Math.sqrt(leaves.length * 1.6))) }}>
                  <p className="oc-team-h"><Users size={12} /> {e.firstName}’s team <span>{leaves.length}</span></p>
                  <div className="oc-team-grid">
                    {leaves.map((c, i) => (
                      <button key={c._id} id={`ot-${c._id}`} onClick={() => setFocus(c._id)} style={{ '--i': i, '--c': tintOf(c.department || '')[1] }}
                        className={`oc-mini ${focus === c._id ? 'is-focus' : ''} ${c._id === me ? 'is-me' : ''} ${dim(c) ? 'is-dim' : ''}`}>
                        <Face e={c} size={32} />
                        <span className="min-w-0 flex-1"><b>{nm(c)}{c._id === me && <em>You</em>}</b><small>{c.designation || '—'}</small></span>
                      </button>
                    ))}
                  </div>
                </div>
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };

  const f = focus && byId[focus];
  const mgr = f && byId[f.reportingManagerId];
  const peersOf = f && mgr ? (kids[mgr._id] || []).filter(k => k._id !== f._id) : [];

  return (
    <div className="oc-page">
      <div className="oc-head">
        <div>
          <p className="oc-eyebrow"><Network size={13} /> Org chart</p>
          <h1>Who works with whom</h1>
          <p className="oc-sub">Click anyone for details · drag to move · search to jump straight to a person.</p>
        </div>
        <div className="oc-stats">
          {[[Users, 'People', emps.length], [Crown, 'Managers', managers], [Building2, 'Departments', depts.length], [Layers, 'Levels', depth]].map(([I, l, v], i) => (
            <span key={l} style={{ '--i': i }}><I size={14} /><b><CountUp value={v} /></b><small>{l}</small></span>
          ))}
        </div>
      </div>

      <div className="oc-board">
        {/* toolbar */}
        <div className="oc-bar">
          <div className="oc-search">
            <Search size={15} />
            <input value={q} onChange={e => { setQ(e.target.value); setHi(0); }} onKeyDown={onSearchKey} placeholder="Find someone… (name, role, team)" />
            {q && <button onClick={() => setQ('')} aria-label="Clear"><X size={13} /></button>}
            {matches.length > 0 && (
              <div className="oc-results">
                {matches.map((m, i) => (
                  <button key={m._id} onMouseEnter={() => setHi(i)} onClick={() => jump(m._id)} className={i === hi ? 'is-hi' : ''}>
                    <Face e={m} size={30} />
                    <span className="min-w-0 flex-1"><b>{nm(m)}</b><small>{[m.designation, m.department].filter(Boolean).join(' · ')}</small></span>
                    <ArrowUpRight size={14} />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="oc-group">
            <button onClick={() => setZoom(z => Math.max(.4, +(z - .1).toFixed(2)))} title="Zoom out"><Minus size={15} /></button>
            <span>{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom(z => Math.min(1.4, +(z + .1).toFixed(2)))} title="Zoom in"><Plus size={15} /></button>
            <button onClick={fit} title="Fit to screen"><Maximize2 size={14} /></button>
          </div>
          <div className="oc-group oc-text">
            {me && byId[me] && <button onClick={findMe} className="is-me"><LocateFixed size={13} /> Find me</button>}
            <button onClick={expandAll}>Expand all</button>
            <button onClick={collapse}>Collapse</button>
          </div>
        </div>
        {/* department highlight */}
        {depts.length > 1 && (
          <div className="oc-depts">
            {depts.slice(0, 8).map(([d, n], i) => {
              const [bg, fg] = tintOf(d);
              return (
                <button key={d} onClick={() => setDept(x => x === d ? null : d)} style={{ '--bg': bg, '--fg': fg, '--i': i }} className={`${dept === d ? 'is-on' : ''} ${dept && dept !== d ? 'is-off' : ''}`}>
                  <i />{d}<b>{n}</b>
                </button>
              );
            })}
            {dept && <button className="oc-clear" onClick={() => setDept(null)}><X size={11} /> Clear</button>}
          </div>
        )}

        <div ref={canvas} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp} className="ot-canvas oc-canvas">
          {loading ? (
            <div className="oc-loading"><span /><span /><span /></div>
          ) : (
            <div ref={stage} className="oc-stage" style={{ zoom }}>
              <div className="ot"><ul>{roots.map(r => renderNode(r, 0, new Set()))}</ul></div>
            </div>
          )}
        </div>

        <div className="oc-key">
          {Object.entries(PRESENCE).filter(([, [c]]) => c).map(([k, [c, l]]) => <span key={k}><i style={{ background: c }} />{l}</span>)}
        </div>

        {/* person panel */}
        <aside className={`oc-panel ${f ? 'is-open' : ''}`}>
          {f && (
            <div key={f._id} className="oc-panel-in">
              <div className="oc-ph" style={{ '--bg': tintOf(f.department || '')[0] }}>
                <button onClick={() => setFocus(null)} className="oc-x" aria-label="Close"><X size={15} /></button>
                <Face e={f} size={78} />
                <b>{nm(f)}{f._id === me && <em>You</em>}</b>
                <small>{f.designation || '—'}</small>
                <span className="oc-ph-meta">{[f.department, f.employeeId].filter(Boolean).join(' · ')}</span>
                <span className={`oc-pres p-${f.presence}`}><i />{PRESENCE[f.presence]?.[1] || 'Not in yet'}</span>
                <div className="oc-ph-acts">
                  {f._id !== me && <button onClick={() => navigate(`/chat?user=${f._id}`)} className="is-primary"><MessageCircle size={13} /> Message</button>}
                  {f.email && <a href={`mailto:${f.email}`} title={f.email}><Mail size={13} /> Email</a>}
                  {f.phone && <a href={`tel:${f.phone}`} title={f.phone}><Phone size={13} /></a>}
                </div>
              </div>
              <div className="oc-pb">
                {mgr && (
                  <section>
                    <p className="oc-ps">Reports to</p>
                    <button onClick={() => jump(mgr._id)} className="oc-prow is-mgr"><Face e={mgr} size={34} /><span className="min-w-0 flex-1"><b>{nm(mgr)}</b><small>{mgr.designation}</small></span><ArrowUpRight size={14} /></button>
                  </section>
                )}
                <section>
                  <p className="oc-ps">Direct reports · {(kids[f._id] || []).length}{size[f._id] > (kids[f._id] || []).length ? ` (${size[f._id]} in total)` : ''}</p>
                  {(kids[f._id] || []).length === 0 ? <p className="oc-pnone">No one reports to {f.firstName}.</p>
                    : (kids[f._id] || []).map((k, i) => (
                      <button key={k._id} onClick={() => jump(k._id)} className="oc-prow" style={{ '--i': i }}><Face e={k} size={30} /><span className="min-w-0 flex-1"><b>{nm(k)}</b><small>{k.designation}</small></span>{size[k._id] > 0 && <em>{size[k._id]}</em>}</button>
                    ))}
                </section>
                {peersOf.length > 0 && (
                  <section>
                    <p className="oc-ps">Works alongside · {peersOf.length}</p>
                    <div className="oc-peers">
                      {peersOf.slice(0, 14).map(p => <button key={p._id} onClick={() => jump(p._id)} title={nm(p)}><Face e={p} size={30} /></button>)}
                      {peersOf.length > 14 && <span>+{peersOf.length - 14}</span>}
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
