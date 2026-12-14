import React, { useEffect, useMemo, useState } from 'react';
import { Search, Check } from 'lucide-react';
import api from '../../utils/api';
import { Avatar } from './Kit';
import { inputCls } from './Modal';

/* Pick several active employees (or everyone). value = { all: bool, ids: string[] } */
export default function PeoplePicker({ value, onChange }) {
  const [people, setPeople] = useState([]); const [q, setQ] = useState('');
  useEffect(() => { api.get('/employees?limit=1000&status=active').then(r => setPeople(r.data.data || [])).catch(() => {}); }, []);
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return people.filter(p => !t || `${p.firstName} ${p.lastName} ${p.employeeId} ${p.department || ''}`.toLowerCase().includes(t)).slice(0, 40); }, [people, q]);
  const toggle = (id) => onChange({ all: false, ids: value.ids.includes(id) ? value.ids.filter(x => x !== id) : [...value.ids, id] });
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-[13px] text-[#2d2a45] p-3 rounded-xl bg-[#f6f7fa]"><input type="checkbox" checked={value.all} onChange={e => onChange({ all: e.target.checked, ids: [] })} className="w-4 h-4 accent-[#5b3fd0]" /> <b>Everyone</b> in the company ({people.length} active)</label>
      {!value.all && (<>
        <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9a9aa8]" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, ID or department" aria-label="Search people" className={`${inputCls} pl-9`} /></div>
        <ul className="max-h-[220px] overflow-y-auto -mx-1">
          {shown.map(p => { const id = p._id || p.id; const on = value.ids.includes(id); return (
            <li key={id}><button type="button" onClick={() => toggle(id)} className={`w-full flex items-center gap-3 px-2 py-1.5 rounded-xl text-left ${on ? 'bg-[#ecebf6]' : 'hover:bg-[#f4f4f8]'}`}>
              <Avatar first={p.firstName} last={p.lastName} photo={p.photoUrl} size={30} />
              <span className="min-w-0 mr-auto"><b className="block text-[13.5px] font-semibold text-[#17113d] truncate">{p.firstName} {p.lastName}</b><small className="block text-[12px] text-[#8a8a98] truncate">{p.employeeId} · {p.department || p.designation || '—'}</small></span>
              {on && <Check size={15} className="text-[#5b3fd0]" />}
            </button></li>); })}
        </ul>
        <p className="text-[12px] text-[#8a8a98]">{value.ids.length} selected</p>
      </>)}
    </div>
  );
}
