import React, { useState, useEffect } from 'react';
import { Search, Phone, Mail, Users, X, ChevronDown, MessageCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import './directory.css';
import api from '../utils/api';
import { useFunctionAccess } from '../context/FunctionAccessContext';

/* A calm, brand-family tint per person — the same name always gets the same one. */
const TINTS = [
  ['#ecebf6', '#2a2260'], ['#e8f5ec', '#2f8f4e'], ['#fdf4e3', '#a06a0a'],
  ['#e6f6fc', '#1b7fa6'], ['#f4eefb', '#6b4ba8'], ['#fdeeee', '#b84a4a'],
];
const tintOf = (name = '') => TINTS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];

function EmployeeCard({ emp, i }) {
  const navigate = useNavigate();
  const [imgError, setImgError] = useState(false);
  const hasPhoto = emp.photoUrl && !imgError;
  const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
  const initials = name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  const [bg, fg] = tintOf(name);
  const id = emp._id || emp.id;
  return (
    <div className="dir-card" style={{ '--bg': bg, '--fg': fg, '--i': Math.min(i, 16) }}>
      <button onClick={() => navigate(`/employees/${id}`)} className="dir-top" title={`Open ${name}`}>
        <span className="dir-av">
          {hasPhoto ? <img src={emp.photoUrl} alt="" onError={() => setImgError(true)} /> : initials || '?'}
        </span>
        <span className="min-w-0 flex-1 text-left">
          <b className="dir-name">{name}</b>
          <span className="dir-role" title={emp.designation || ''}>{emp.designation || '—'}</span>
          <span className="dir-meta">
            {emp.department && <i className="dir-dept">{emp.department}</i>}
            {emp.employeeId && <em>{emp.employeeId}</em>}
          </span>
        </span>
      </button>
      <div className="dir-actions">
        <button onClick={() => navigate(`/chat?user=${id}`)} className="dir-act is-primary"><MessageCircle size={14} /> Message</button>
        {emp.email
          ? <a href={`mailto:${emp.email}`} title={emp.email} className="dir-act" aria-label={`Email ${name}`}><Mail size={14} /></a>
          : <span className="dir-act is-off" title="No email"><Mail size={14} /></span>}
        {emp.phone
          ? <a href={`tel:${emp.phone}`} title={emp.phone} className="dir-act" aria-label={`Call ${name}`}><Phone size={14} /></a>
          : <span className="dir-act is-off" title="No phone number"><Phone size={14} /></span>}
      </div>
    </div>
  );
}

export default function Directory() {
  /* Search Employee under Function Based Permissions. It governs searching by
   * name, not the directory itself — the department, designation and location
   * filters are a separate thing and stay. */
  const { can } = useFunctionAccess();
  const canSearch = can('search_employee');
  const [employees, setEmployees] = useState([]);
  const [filtered, setFiltered] = useState([]);
  const [search, setSearch] = useState('');
  
  // Filters
  const [selectedDept, setSelectedDept] = useState('');
  const [selectedDesignation, setSelectedDesignation] = useState('');
  const [selectedLocation, setSelectedLocation] = useState('');
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(false);

  // Extract unique values
  const departments = [...new Set(employees.map(e => e.department).filter(Boolean))].sort();
  const designations = [...new Set(employees.map(e => e.designation).filter(Boolean))].sort();
  const locations = [...new Set(employees.map(e => e.location).filter(Boolean))].sort();

  useEffect(() => {
    api.get('/employees?limit=200&status=active').then(r => {
      const emps = r.data.data || [];
      setEmployees(emps);
      setFiltered(emps);
    }).catch(console.error).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    let result = employees;
    if (selectedDept) result = result.filter(e => e.department === selectedDept);
    if (selectedDesignation) result = result.filter(e => e.designation === selectedDesignation);
    if (selectedLocation) result = result.filter(e => e.location === selectedLocation);
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(e =>
        `${e.firstName} ${e.lastName} ${e.email} ${e.designation} ${e.department} ${e.employeeId}`.toLowerCase().includes(q)
      );
    }
    setFiltered(result);
  }, [search, selectedDept, selectedDesignation, selectedLocation, employees]);

  const clearFilters = () => {
    setSearch('');
    setSelectedDept('');
    setSelectedDesignation('');
    setSelectedLocation('');
  };

  return (
    <div className="dir-page flex flex-col md:flex-row gap-5 items-start">
      {/* Mobile search + filter toggle — always reachable, unlike the sidebar below */}
      <div className="w-full md:hidden flex items-center gap-2">
        {canSearch && (
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search"
            className="w-full border border-slate-200 rounded text-[14px] pl-9 pr-3 py-2 focus:outline-none focus:border-blue-400"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
        )}
        <button onClick={() => setShowFilters(v => !v)} className="flex-shrink-0 border border-slate-200 rounded px-3 py-2 text-[14px] font-semibold text-slate-600 bg-white">
          Filters
        </button>
      </div>

      {/* Left Sidebar Filter */}
      <div className={`dir-filters w-full md:w-64 flex-shrink-0 ${showFilters ? 'block' : 'hidden'} md:block`}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 text-slate-700">
            <Search size={14} />
            <h3 className="text-[15px] font-bold">{canSearch ? 'Search Employee' : 'Filters'}</h3>
          </div>
          <button onClick={clearFilters} className="text-slate-400 hover:text-slate-700" title="Clear Filters">
             <X size={14} />
          </button>
        </div>
        
        {canSearch && (
          <input
            type="text"
            placeholder="Search"
            className="w-full border border-slate-200 rounded text-[14px] px-3 py-2 mb-4 focus:outline-none focus:border-blue-400"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        )}

        <div className="space-y-4">
          {/* Department Filter */}
          <div>
            <div className="flex items-center justify-between text-[14px] font-semibold text-slate-700 mb-2 cursor-pointer">
              <span>Department</span>
              <ChevronDown size={14} className="text-slate-400" />
            </div>
            <select className="w-full border border-slate-200 rounded px-2 py-1.5 text-[14px] text-slate-600 focus:outline-none focus:border-blue-400" value={selectedDept} onChange={e=>setSelectedDept(e.target.value)}>
              <option value="">All Departments</option>
              {departments.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>

          {/* Location Filter */}
          <div className="border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between text-[14px] font-semibold text-slate-700 mb-2 cursor-pointer">
              <span>Location</span>
              <ChevronDown size={14} className="text-slate-400" />
            </div>
            <select className="w-full border border-slate-200 rounded px-2 py-1.5 text-[14px] text-slate-600 focus:outline-none focus:border-blue-400" value={selectedLocation} onChange={e=>setSelectedLocation(e.target.value)}>
              <option value="">All Locations</option>
              {locations.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>

          {/* Designation Filter */}
          <div className="border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between text-[14px] font-semibold text-slate-700 mb-2 cursor-pointer">
              <span>Designation</span>
              <ChevronDown size={14} className="text-slate-400" />
            </div>
            <select className="w-full border border-slate-200 rounded px-2 py-1.5 text-[14px] text-slate-600 focus:outline-none focus:border-blue-400" value={selectedDesignation} onChange={e=>setSelectedDesignation(e.target.value)}>
              <option value="">All Designations</option>
              {designations.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* Right Content Area */}
      <div className="flex-1 w-full min-w-0">
        <div className="dir-head">
           <div><h2>Directory</h2><p>Everyone in the company. Message, email or call in one click.</p></div>
           <span className="dir-count">{filtered.length} {filtered.length === 1 ? 'person' : 'people'}</span>
        </div>

        {loading ? (
          <div className="flex justify-center py-20"><div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-lg border border-slate-200 shadow-sm text-center py-20">
            <Users size={40} className="text-slate-200 mx-auto mb-3" />
            {employees.length === 0 ? (
              <p className="text-slate-400 font-medium text-base">No employees found</p>
            ) : (
              <>
                <p className="text-slate-400 font-medium text-base">No employees match the filters</p>
                <button onClick={clearFilters} className="text-blue-600 hover:text-blue-700 text-[14px] font-semibold mt-2">Clear Filters</button>
              </>
            )}
          </div>
        ) : (
          <div className="dir-grid">
            {filtered.map((emp, i) => <EmployeeCard key={emp._id || emp.id} emp={emp} i={i} />)}
          </div>
        )}
      </div>
    </div>
  );
}
