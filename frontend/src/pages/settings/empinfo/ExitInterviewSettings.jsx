import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Lock } from 'lucide-react';
import api from '../../../utils/api';
import { useAuth } from '../../../context/AuthContext';

/* Settings -> Employee Information -> Policy -> Exit Interview.
 *
 * Two pieces of exit-interview configuration, both already backed by
 * existing endpoints (exit-config/no-dues-template, exit-config/no-dues-
 * owner-departments) — this screen only gives HR a place to see and change
 * them. HR_HEAD (admin/director) is the only role the server lets touch the
 * owner-department mapping, and the only one it lets even READ it; HR
 * (hr_admin) can read and toggle the no-dues template rows but the server
 * 403s it on the owner-department endpoints, so that section renders a
 * placeholder for HR instead of calling an endpoint it will be refused. */

const isHrHead = (role) => role === 'admin' || role === 'director';

function NoDuesTemplateSection({ isHeadUser }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    api.get('/exit-interview/exit-config/no-dues-template')
      .then(r => setRows(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Could not load the no-dues template'))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const toggle = async (row) => {
    if (!isHeadUser) return;
    try {
      await api.put(`/exit-interview/exit-config/no-dues-template/${row._id}`, { isActive: !row.isActive });
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not change that row');
    }
  };

  return (
    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
      <table className="w-full text-[15px]">
        <thead className="bg-slate-50 text-slate-500 text-[13.5px]">
          <tr>
            <th className="px-4 py-2.5 text-left font-medium w-16">#</th>
            <th className="px-4 py-2.5 text-left font-medium">Particular</th>
            <th className="px-4 py-2.5 text-left font-medium w-[160px]">Owner</th>
            <th className="px-4 py-2.5 text-left font-medium w-[110px]">Active</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr><td colSpan={4} className="py-10 text-center">
              <div className="inline-block w-6 h-6 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
            </td></tr>
          ) : rows.map(row => (
            <tr key={row._id} className="border-t border-slate-100">
              <td className="px-4 py-2.5 text-slate-500">{row.slNo}</td>
              <td className="px-4 py-2.5 text-slate-800">{row.particular}</td>
              <td className="px-4 py-2.5 text-slate-500">{String(row.ownerRole || '').replace(/_/g, ' ')}</td>
              <td className="px-4 py-2.5">
                <label className={`inline-flex items-center gap-2 ${isHeadUser ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                  title={isHeadUser ? undefined : 'Only HR Head can change this'}>
                  <input type="checkbox" checked={!!row.isActive} disabled={!isHeadUser}
                    onChange={() => toggle(row)}
                    className="w-4 h-4 accent-brand-600 disabled:opacity-50" />
                  <span className="text-[13.5px] text-slate-600">{row.isActive ? 'Active' : 'Inactive'}</span>
                </label>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OwnerDepartmentsSection() {
  const [departments, setDepartments] = useState([]);
  const [mapping, setMapping] = useState({ IT: '', ADMIN: '', ACCOUNTS: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoading(true);
    Promise.all([
      api.get('/departments'),
      api.get('/exit-interview/exit-config/no-dues-owner-departments'),
    ])
      .then(([deptRes, mapRes]) => {
        setDepartments(deptRes.data.data || deptRes.data || []);
        const m = mapRes.data.data || {};
        setMapping({ IT: m.IT || '', ADMIN: m.ADMIN || '', ACCOUNTS: m.ACCOUNTS || '' });
      })
      .catch(err => toast.error(err.response?.data?.message || 'Could not load department mapping'))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const save = async () => {
    setSaving(true);
    try {
      await api.put('/exit-interview/exit-config/no-dues-owner-departments', mapping);
      toast.success('Saved');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not save that mapping');
    } finally {
      setSaving(false);
    }
  };

  const CATEGORIES = [
    { key: 'IT', label: 'IT' },
    { key: 'ADMIN', label: 'Admin' },
    { key: 'ACCOUNTS', label: 'Accounts' },
  ];

  if (loading) {
    return <div className="py-10 text-center">
      <div className="inline-block w-6 h-6 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
    </div>;
  }

  return (
    <div className="border border-slate-200 rounded-xl bg-white p-5 space-y-4 max-w-xl">
      {CATEGORIES.map(cat => {
        const selected = departments.find(d => d._id === mapping[cat.key]);
        return (
          <div key={cat.key} className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[14.5px] font-medium text-slate-800">{cat.label} no-dues owner</div>
              <div className="text-[12.5px] text-slate-500">The department whose head clears {cat.label} no-dues items.</div>
            </div>
            <select value={mapping[cat.key]} onChange={e => setMapping(m => ({ ...m, [cat.key]: e.target.value }))}
              className="h-10 min-w-[220px] border border-slate-300 rounded-lg px-3 text-[14px] text-slate-700">
              <option value="">— Not set —</option>
              {departments.map(d => (
                <option key={d._id} value={d._id}>{d.name}{d.head ? '' : ' (no head set)'}</option>
              ))}
            </select>
            {selected && !selected.head && (
              <span className="text-[12px] text-amber-600">No department head — items won't resolve an approver.</span>
            )}
          </div>
        );
      })}
      <div className="pt-2">
        <button onClick={save} disabled={saving}
          className="bg-brand-600 hover:bg-brand-500 disabled:opacity-60 text-white px-4 h-10 rounded-lg text-[14.5px] font-medium">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

export default function ExitInterviewSettings() {
  const { user } = useAuth();
  const isHeadUser = isHrHead(user?.role);

  return (
    <div className="max-w-4xl space-y-8">
      <section>
        <h3 className="text-[16px] font-semibold text-slate-800 mb-1">No-Dues Template</h3>
        <p className="text-[13.5px] text-slate-500 mb-3">
          The clearance items every exit's No-Dues stage is built from. HR Head can enable or disable a row; HR can view it.
        </p>
        <NoDuesTemplateSection isHeadUser={isHeadUser} />
      </section>

      <section>
        <h3 className="text-[16px] font-semibold text-slate-800 mb-1">IT / Admin / Accounts No-Dues Owners</h3>
        <p className="text-[13.5px] text-slate-500 mb-3">
          Which real department's head approves IT, Admin and Accounts no-dues items. HR Head only.
        </p>
        {isHeadUser ? (
          <OwnerDepartmentsSection />
        ) : (
          <div className="border border-slate-200 rounded-xl bg-slate-50 p-6 flex items-center gap-3 text-slate-500 text-[14px]">
            <Lock size={16} /> Visible to HR Head only.
          </div>
        )}
      </section>
    </div>
  );
}
