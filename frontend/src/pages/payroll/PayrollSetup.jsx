/**
 * Payroll → Salary Setup (admin only)
 *
 * Admin sees active employees with their current monthly gross + annual
 * CTC; Edit opens a modal to set up/revise a structure two ways: Custom
 * (type basic/HRA/conveyance + any number of named "other" components
 * directly) or From Template (pick a reusable template, type an annual
 * CTC, the template's FIXED/PERCENT_OF_CTC split fills the rest). PF/ESI/
 * Professional Tax are no longer typed in — they're computed from
 * Compliance Settings at generation time; this modal shows a live preview
 * using the same rates, with optional per-employee overrides.
 */
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { Search, Pencil, History, X, IndianRupee, Info, Upload, Download, FileSpreadsheet, Plus, Trash2, Check } from 'lucide-react';
import api from '../../utils/api';
import toast from 'react-hot-toast';
import useSortable from '../../components/table/useSortable';
import SortableTh from '../../components/table/SortableTh';
import { fmtINR, StatCard } from './_shared';
import { askConfirm } from '../../utils/confirm';

// Mirrors utils/payroll-calc.js's formulas for a live client-side preview —
// the server is still the source of truth at generation time; this is a
// convenience so the admin isn't setting up a structure blind.
// ESIC rounds a contribution UP to the next rupee, which is why 12,788 x
// 3.25% is charged as 416 and not 415.61. Mirrors roundUpRupee in
// utils/payroll-calc.js.
const roundUpRupee = (n) => Math.ceil((Number(n) || 0) - 1e-9);

/* The wage ESI is charged on — NOT the gross. Some components are excluded
 * (the statutory bonus, by default), which is why the employer share here is
 * 3.25% of basic + HRA. The exclusion list is compliance settings. */
function esiWageOf({ basic, hra, conveyance, otherComponents }, settings) {
  const excludes = new Set((settings?.esiWageExcludes || []).map(n => String(n).trim().toLowerCase()));
  const extra = (otherComponents || [])
    .filter(c => !excludes.has(String(c?.name ?? '').trim().toLowerCase()))
    .reduce((s, c) => s + (Number(c.value) || 0), 0);
  return (Number(basic) || 0) + (Number(hra) || 0) + (Number(conveyance) || 0) + extra;
}

function previewDeductions({ basic, gross, esiWage, state, pfApplicable, esiApplicable,
                             pfOverride, esiOverride, ptOverride, pfWageBasis,
                             epsEnabled, epsAtActualWage, settings }) {
  if (!settings) return { pf: 0, esi: 0, pt: 0, employerPf: 0, employerEsi: 0, employerAdmin: 0, employerEdli: 0, employerPfAll: 0 };

  // 'actual' contributes on the real basic; 'restricted' caps it at the
  // ceiling. Admin and EDLI are always billed on the restricted wage.
  const restrictedWage = Math.min(basic, settings.pfWageCeiling);
  const pfWage = pfWageBasis === 'actual' ? basic : restrictedWage;

  const pf = pfOverride !== '' && pfOverride != null ? Number(pfOverride)
    : pfApplicable ? Math.round(pfWage * settings.pfRate * 100) / 100 : 0;
  const esi = esiOverride !== '' && esiOverride != null ? Number(esiOverride)
    : (esiApplicable && esiWage <= settings.esiThreshold) ? roundUpRupee(esiWage * settings.esiEmployeeRate) : 0;

  let pt = ptOverride !== '' && ptOverride != null ? Number(ptOverride) : 0;
  if ((ptOverride === '' || ptOverride == null) && Array.isArray(settings.ptSlabs)) {
    const stateSlabs = settings.ptSlabs.find(s => String(s.state || '').toLowerCase() === String(state || '').toLowerCase());
    if (stateSlabs?.slabs?.length) {
      const sorted = [...stateSlabs.slabs].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
      const match = sorted.find(s => s.upTo == null || gross <= s.upTo);
      pt = match ? Number(match.amountPerMonth) : 0;
    }
  }

  const employerPf = pfApplicable ? Math.round(pfWage * settings.pfRate * 100) / 100 : 0;
  const epsWage = epsAtActualWage ? pfWage : restrictedWage;
  const employerEps = (pfApplicable && epsEnabled !== false)
    ? Math.round(epsWage * settings.pfRate * 8.33 / 12 * 100) / 100 : 0;
  const employerAdmin = pfApplicable ? Math.round(restrictedWage * (settings.epfAdminRate || 0) * 100) / 100 : 0;
  const employerEdli = pfApplicable ? Math.round(restrictedWage * (settings.edliRate || 0) * 100) / 100 : 0;
  const employerEsi = (esiApplicable && esiWage <= settings.esiThreshold)
    ? roundUpRupee(esiWage * settings.esiEmployerRate) : 0;

  return {
    pf, esi, pt,
    employerPf, employerEps, employerEpf: Math.round((employerPf - employerEps) * 100) / 100,
    employerAdmin, employerEdli, employerEsi,
    // Every employer rupee of EPF: the 12% plus admin plus EDLI.
    employerPfAll: Math.round((employerPf + employerAdmin + employerEdli) * 100) / 100,
  };
}

function StructureModal({ employee, onClose, onSaved }) {
  const [mode, setMode] = useState('custom');
  const [templates, setTemplates] = useState([]);
  const [templateId, setTemplateId] = useState('');
  const [ctcAnnual, setCtcAnnual] = useState('');
  const [templatePreview, setTemplatePreview] = useState(null);
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState({
    basic: 0, hra: 0, conveyance: 0, otherComponents: [],
    pfApplicable: true, esiApplicable: false,
    pfOverride: '', esiOverride: '', ptOverride: '', notes: '',
    // Defaults match what payroll did before these choices existed: PF on the
    // restricted wage, EPS on, EPS pegged to the restricted wage.
    pfWageBasis: 'restricted', epsEnabled: true, epsAtActualWage: false, benefits: [],
  });
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  // Snapshot of the editable fields taken right after a successful load —
  // compared on close so an admin isn't allowed to silently lose edits.
  const [formSnapshot, setFormSnapshot] = useState(null);
  // Code on Wages findings for the saved structure (half-of-pay, minimum wage).
  const [wageIssues, setWageIssues] = useState([]);

  const loadStructure = () => {
    if (!employee?._id) return;
    setLoading(true);
    setLoadError(false);
    Promise.all([
      api.get(`/payroll/admin/employees/${employee._id}/structure`),
      api.get('/payroll/templates'),
      api.get('/payroll/compliance-settings'),
    ]).then(([structRes, tplRes, settingsRes]) => {
      const cur = structRes.data.data?.current;
      let loadedForm = form;
      if (cur) {
        loadedForm = {
          basic: cur.basic || 0, hra: cur.hra || 0, conveyance: cur.conveyance || 0,
          otherComponents: Array.isArray(cur.otherComponents) ? cur.otherComponents : [],
          pfApplicable: cur.pfApplicable !== false, esiApplicable: !!cur.esiApplicable,
          pfOverride: cur.pfOverride ?? '', esiOverride: cur.esiOverride ?? '', ptOverride: cur.ptOverride ?? '',
          pfWageBasis: cur.pfWageBasis === 'actual' ? 'actual' : 'restricted',
          epsEnabled: cur.epsEnabled !== false, epsAtActualWage: cur.epsAtActualWage === true,
          benefits: Array.isArray(cur.benefits) ? cur.benefits : [],
          notes: cur.notes || '',
        };
        setForm(loadedForm);
      }
      setHistory(structRes.data.data?.history || []);
      setWageIssues(structRes.data.data?.wageCheck?.issues || []);
      setTemplates(tplRes.data.data || []);
      setSettings(settingsRes.data.data);
      setFormSnapshot(JSON.stringify({ mode: 'custom', templateId: '', ctcAnnual: '', form: loadedForm }));
    }).catch(err => {
      setLoadError(true);
      toast.error(err.response?.data?.message || 'Failed to load');
    }).finally(() => setLoading(false));
  };

  useEffect(loadStructure, [employee?._id]);

  useEffect(() => {
    if (mode !== 'template' || !templateId || !ctcAnnual) { setTemplatePreview(null); return; }
    api.post(`/payroll/templates/${templateId}/apply-preview`, { ctcAnnual: Number(ctcAnnual) })
      .then(r => setTemplatePreview(r.data.data))
      .catch(err => {
        setTemplatePreview(null);
        toast.error(err.response?.data?.message || 'Failed to load template preview');
      });
  }, [mode, templateId, ctcAnnual]);

  // Closing (Cancel/X) with unsaved edits asks for confirmation instead of
  // silently discarding them. formSnapshot is null until the initial load
  // resolves, so closing early (still loading) never prompts.
  const requestClose = async () => {
    const dirty = formSnapshot !== null && formSnapshot !== JSON.stringify({ mode, templateId, ctcAnnual, form });
    if (dirty && !await askConfirm('You have unsaved changes. Discard them?')) return;
    onClose();
  };

  const effective = mode === 'template' && templatePreview ? templatePreview : form;
  const otherTotal = (effective.otherComponents || []).reduce((s, c) => s + (Number(c.value) || 0), 0);
  const gross = Number(effective.basic || 0) + Number(effective.hra || 0) + Number(effective.conveyance || 0) + otherTotal;
  const esiWage = esiWageOf({
    basic: Number(effective.basic || 0), hra: Number(effective.hra || 0),
    conveyance: Number(effective.conveyance || 0), otherComponents: effective.otherComponents,
  }, settings);
  const benefitsMonthly = (form.benefits || []).reduce((s, b) => s + (Number(b.monthly) || 0), 0);
  const ded = useMemo(() => previewDeductions({
    basic: Number(effective.basic || 0), gross, esiWage, state: employee.state,
    pfApplicable: form.pfApplicable, esiApplicable: form.esiApplicable,
    pfOverride: form.pfOverride, esiOverride: form.esiOverride, ptOverride: form.ptOverride,
    pfWageBasis: form.pfWageBasis, epsEnabled: form.epsEnabled, epsAtActualWage: form.epsAtActualWage,
    settings,
  }), [effective, gross, esiWage, form.pfApplicable, form.esiApplicable, form.pfOverride, form.esiOverride,
       form.ptOverride, form.pfWageBasis, form.epsEnabled, form.epsAtActualWage, settings, employee.state]);

  /* Cost to company is every rupee the employer spends, which this used to
   * get wrong: it was gross + employer PF only, leaving out employer ESI and
   * the EPF admin charge. Against Zoho that understated one employee's CTC by
   * 5,688 a year, and CTC is what goes on an offer letter. */
  const ctcMonthly = gross + ded.employerPfAll + ded.employerEsi + benefitsMonthly;
  const totals = {
    gross, ded: ded.pf + ded.esi + ded.pt, net: gross - (ded.pf + ded.esi + ded.pt),
    ctc: mode === 'template' && ctcAnnual ? Number(ctcAnnual) : Math.round(ctcMonthly * 12 * 100) / 100,
    ctcMonthly, benefitsMonthly, esiWage,
  };

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const setOther = (i, key, v) => setForm(f => ({ ...f, otherComponents: f.otherComponents.map((c, idx) => idx === i ? { ...c, [key]: v } : c) }));
  const addOther = () => setForm(f => ({ ...f, otherComponents: [...f.otherComponents, { name: '', value: 0 }] }));
  const removeOther = (i) => setForm(f => ({ ...f, otherComponents: f.otherComponents.filter((_, idx) => idx !== i) }));
  const setBenefit = (i, key, v) => setForm(f => ({ ...f, benefits: f.benefits.map((b, idx) => idx === i ? { ...b, [key]: v } : b) }));
  const addBenefit = (name) => setForm(f => ({ ...f, benefits: [...(f.benefits || []), { name: name || '', monthly: 0 }] }));
  const removeBenefit = (i) => setForm(f => ({ ...f, benefits: f.benefits.filter((_, idx) => idx !== i) }));

  const onSave = async (e) => {
    e?.preventDefault();
    if (mode === 'template') {
      if (!templateId) return toast.error('Select a template');
      if (!ctcAnnual || Number(ctcAnnual) <= 0) return toast.error('Enter a valid annual CTC');
    } else {
      const otherSum = (form.otherComponents || []).reduce((s, c) => s + (Number(c.value) || 0), 0);
      const grossCheck = Number(form.basic || 0) + Number(form.hra || 0) + Number(form.conveyance || 0) + otherSum;
      if (grossCheck <= 0) return toast.error('Enter at least one earnings component greater than 0');
    }
    setSaving(true);
    try {
      const body = mode === 'template'
        ? { mode: 'template', templateId, ctcAnnual: Number(ctcAnnual), pfApplicable: form.pfApplicable, esiApplicable: form.esiApplicable,
            pfOverride: form.pfOverride === '' ? null : Number(form.pfOverride),
            esiOverride: form.esiOverride === '' ? null : Number(form.esiOverride),
            ptOverride: form.ptOverride === '' ? null : Number(form.ptOverride),
            pfWageBasis: form.pfWageBasis, epsEnabled: form.epsEnabled,
            epsAtActualWage: form.epsAtActualWage, benefits: form.benefits, notes: form.notes }
        : { mode: 'custom', basic: form.basic, hra: form.hra, conveyance: form.conveyance, otherComponents: form.otherComponents,
            pfApplicable: form.pfApplicable, esiApplicable: form.esiApplicable,
            pfOverride: form.pfOverride === '' ? null : Number(form.pfOverride),
            esiOverride: form.esiOverride === '' ? null : Number(form.esiOverride),
            ptOverride: form.ptOverride === '' ? null : Number(form.ptOverride),
            pfWageBasis: form.pfWageBasis, epsEnabled: form.epsEnabled,
            epsAtActualWage: form.epsAtActualWage, benefits: form.benefits, notes: form.notes };
      const r = await api.put(`/payroll/admin/employees/${employee._id}/structure`, body);
      toast.success('Salary structure saved');
      (r.data.wageCheck?.issues || []).filter(i => i.level === 'warn').forEach(i => toast(i.message, { icon: '⚠️', duration: 7000 }));
      onSaved?.(r.data.data);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Save failed');
    } finally { setSaving(false); }
  };

  const Toggle = ({ on, onChange, label, disabled }) => (
    <button type="button" disabled={disabled} onClick={() => onChange(!on)}
      className={`flex items-center justify-between gap-3 w-full h-9 px-3 rounded-xl border text-[12.5px] transition-all disabled:opacity-40 ${on ? 'border-[#cfcde0] bg-[#f7f6fd] text-[#17113d] font-semibold' : 'border-[#ececf2] text-[#6e6d80] hover:border-[#dcdbe8]'}`}>
      <span className="truncate">{label}</span>
      <span className={`relative w-8 h-[18px] rounded-full flex-shrink-0 transition-colors ${on ? 'bg-[#2f8f4e]' : 'bg-[#d2d1dd]'}`}>
        <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-all ${on ? 'left-[16px]' : 'left-[2px]'}`} />
      </span>
    </button>
  );
  const Head = ({ children, tone = '#6e6d80', right }) => (
    <div className="flex items-center justify-between mb-2.5">
      <p className="text-[11px] font-bold uppercase tracking-[.14em]" style={{ color: tone }}>{children}</p>{right}
    </div>
  );
  const dedTotal = totals.ded;
  const pctNet = totals.gross > 0 ? Math.max(0, Math.min(100, (totals.net / totals.gross) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-[1000] bg-[#0e0a26]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl w-full max-w-[1180px] h-[min(720px,94vh)] shadow-[0_50px_100px_-30px_rgba(14,10,38,.45)] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 flex items-center gap-4 border-b border-[#efeff4] flex-shrink-0">
          <span className="w-11 h-11 rounded-2xl bg-[#ecebf6] text-[#2a2260] flex items-center justify-center font-semibold text-[14px]">{employee.firstName?.[0]}{employee.lastName?.[0]}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#9a9aa8]">Salary structure</p>
            <p className="text-[17px] font-semibold text-[#17113d] truncate">{employee.firstName} {employee.lastName}{employee.employeeId && <span className="font-normal text-[#9a9aa8] text-[13px] ml-2">{employee.employeeId}</span>}</p>
          </div>
          <div className="inline-flex rounded-xl bg-[#f1f1f6] p-1">
            {[['custom', 'Custom entry'], ['template', 'From template']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setMode(k)}
                className={`h-8 px-3.5 rounded-lg text-[12.5px] font-medium transition-all ${mode === k ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b] hover:text-[#17113d]'}`}>{l}</button>
            ))}
          </div>
          {history.length > 0 && (
            <button type="button" onClick={() => setShowHistory(x => !x)}
              className={`h-9 px-3 rounded-xl border text-[12.5px] font-semibold flex items-center gap-1.5 ${showHistory ? 'border-[#2a2260] text-[#2a2260] bg-[#f7f6fd]' : 'border-[#e2e2ea] text-[#4a4a5a] hover:bg-[#f6f6f9]'}`}>
              <History size={13} /> History · {history.length}
            </button>
          )}
          <button onClick={requestClose} className="w-9 h-9 rounded-xl text-[#9a9aa8] hover:bg-[#f4f4f8] hover:text-[#17113d] flex items-center justify-center"><X size={17} /></button>
        </div>

        <form onSubmit={onSave} className="flex-1 min-h-0 flex">
          {loading ? (
            <div className="flex-1 flex justify-center items-center"><div className="w-6 h-6 border-[3px] border-[#2a2260] border-t-transparent rounded-full animate-spin" /></div>
          ) : loadError ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center">
              <p className="text-[14px] text-[#6e6d80]">Couldn't load this employee's salary data.</p>
              <button type="button" onClick={loadStructure} className="text-[13px] font-semibold text-[#2a2260]">Retry</button>
            </div>
          ) : (
            <>
              {/* ── Column 1: earnings ── */}
              <div className="w-[34%] min-w-0 p-6 border-r border-[#f1f1f5] flex flex-col overflow-y-auto scrollbar-none">
                {wageIssues.length > 0 && (
                  <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 space-y-1">
                    {wageIssues.map(i => (
                      <p key={i.code} className={`text-[12px] leading-snug ${i.level === 'block' ? 'text-rose-700 font-semibold' : 'text-amber-800'}`}>{i.message}</p>
                    ))}
                  </div>
                )}
                {mode === 'template' ? (
                  <>
                    <Head tone="#2a2260">Template</Head>
                    <select value={templateId} onChange={e => setTemplateId(e.target.value)}
                      className="w-full h-10 border border-[#e6e6ee] rounded-xl px-3 text-[13px] outline-none mb-3">
                      <option value="">Select a template…</option>
                      {templates.map(t => <option key={t.id} value={t.id}>{t.name}{t.band ? ` (${t.band})` : ''}</option>)}
                    </select>
                    {templates.length === 0 && <p className="text-[12px] text-[#a06a0a] -mt-1 mb-3">No templates yet — create one under Payroll → Salary Templates.</p>}
                    <FieldRow label="Annual CTC" hint="Total yearly cost to company" value={ctcAnnual} onChange={setCtcAnnual} />
                    {templatePreview && (
                      <div className="mt-4 rounded-2xl bg-[#f8f8fb] p-4 text-[13px] space-y-1.5 nx-in">
                        <p className="text-[11px] font-bold uppercase tracking-[.14em] text-[#9a9aa8] mb-1">Monthly split</p>
                        <Line k="Basic" v={fmtINR(templatePreview.basic)} />
                        <Line k="HRA" v={fmtINR(templatePreview.hra)} />
                        <Line k="Conveyance" v={fmtINR(templatePreview.conveyance)} />
                        {(templatePreview.otherComponents || []).map((c, i) => <Line key={i} k={c.name} v={fmtINR(c.value)} />)}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <Head tone="#2f8f4e">Monthly earnings</Head>
                    <div className="space-y-2">
                      <FieldRow label="Basic" hint="Usually 30–50% of CTC" value={form.basic} onChange={v => set('basic', v)} />
                      <FieldRow label="HRA" hint="House rent allowance" value={form.hra} onChange={v => set('hra', v)} />
                      <FieldRow label="Conveyance" hint="₹1,600 a month is tax-free" value={form.conveyance} onChange={v => set('conveyance', v)} />
                    </div>
                    <div className="mt-5">
                      <Head right={<button type="button" onClick={addOther} className="h-7 px-2 rounded-lg text-[12px] font-semibold text-[#2a2260] hover:bg-[#f4f4f8] flex items-center gap-1"><Plus size={13} /> Add</button>}>Other components</Head>
                      {form.otherComponents.length === 0 && <p className="text-[12px] text-[#a3a3b0]">Medical, special allowance, bonus… add any extra earning here.</p>}
                      <div className="space-y-2">
                        {form.otherComponents.map((c, i) => (
                          <div key={i} className="flex gap-2 items-center nx-qa-item">
                            <input value={c.name} onChange={e => setOther(i, 'name', e.target.value)} placeholder="e.g. Medical"
                              className="flex-1 min-w-0 h-9 border border-[#e6e6ee] rounded-xl px-3 text-[13px] outline-none" />
                            <input type="number" min={0} value={c.value} onChange={e => setOther(i, 'value', Number(e.target.value) || 0)}
                              className="w-24 h-9 border border-[#e6e6ee] rounded-xl px-3 text-[13px] text-right outline-none tabular-nums" />
                            <button type="button" onClick={() => removeOther(i)} className="w-8 h-8 rounded-lg text-[#c4c4cf] hover:text-[#c43b3b] hover:bg-[#fdecec] flex items-center justify-center"><Trash2 size={13} /></button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
                <div className="mt-auto pt-5">
                  <Head>Note <span className="normal-case tracking-normal font-normal text-[#b4b4c0]">· optional</span></Head>
                  <textarea rows={2} value={form.notes} onChange={e => set('notes', e.target.value)}
                    placeholder="e.g. Post-appraisal revision, effective next cycle"
                    className="w-full border border-[#e6e6ee] rounded-xl px-3 py-2 text-[13px] outline-none resize-none" />
                </div>
              </div>

              {/* ── Column 2: deductions & statutory ── */}
              <div className="w-[36%] min-w-0 p-6 border-r border-[#f1f1f5] overflow-y-auto scrollbar-none">
                <Head tone="#c43b3b" right={<span className="text-[11px] text-[#a3a3b0]">auto · type to override</span>}>Deductions</Head>
                <div className="space-y-2">
                  <PreviewRow label="PF (employee)" preview={ded.pf} override={form.pfOverride} onChange={v => set('pfOverride', v)} max={gross} />
                  <PreviewRow label="ESI (employee)" preview={ded.esi} override={form.esiOverride} onChange={v => set('esiOverride', v)} max={gross} />
                  <PreviewRow label="Professional tax" preview={ded.pt} override={form.ptOverride} onChange={v => set('ptOverride', v)} max={gross} />
                </div>

                <div className="mt-5">
                  <Head>Statutory</Head>
                  <div className="grid grid-cols-2 gap-2">
                    <Toggle on={form.pfApplicable} onChange={v => set('pfApplicable', v)} label="PF applicable" />
                    <Toggle on={form.esiApplicable} onChange={v => set('esiApplicable', v)} label="ESI applicable" />
                  </div>
                  {form.pfApplicable && (
                    <div className="mt-2 space-y-2 nx-in">
                      <div className="inline-flex w-full rounded-xl bg-[#f1f1f6] p-1">
                        {[['restricted', `Capped at ${fmtINR(settings?.pfWageCeiling || 15000)}`], ['actual', 'Actual wage (no cap)']].map(([k, l]) => (
                          <button key={k} type="button" onClick={() => set('pfWageBasis', k)}
                            className={`flex-1 h-8 rounded-lg text-[12px] font-medium transition-all ${form.pfWageBasis === k ? 'bg-white text-[#17113d] shadow-sm' : 'text-[#6b6b7b]'}`}>{l}</button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Toggle on={form.epsEnabled} onChange={v => set('epsEnabled', v)} label="Pension (EPS)" />
                        <Toggle on={form.epsAtActualWage} disabled={!form.epsEnabled} onChange={v => set('epsAtActualWage', v)} label="EPS on actual" />
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-5">
                  <Head right={
                    <select value="" onChange={e => { if (e.target.value) addBenefit(e.target.value); }}
                      className="h-7 text-[12px] font-semibold border border-[#e6e6ee] rounded-lg px-2 text-[#2a2260] outline-none">
                      <option value="">+ Add</option><option value="Mediclaim">Mediclaim</option><option value="Gratuity">Gratuity</option>
                      <option value="Accident Insurance">Accident insurance</option><option value="Other">Other</option>
                    </select>}>Employer pays</Head>
                  <div className="rounded-2xl bg-[#f8f8fb] p-3 space-y-1.5 text-[12.5px]">
                    {form.pfApplicable && <div className="flex justify-between"><span className="text-[#6e6d80]">EPF (12%) <span className="text-[#a3a3b0]">· EPS {fmtINR(ded.employerEps)}</span></span><span className="font-semibold text-[#17113d] tabular-nums">{fmtINR(ded.employerPf)}</span></div>}
                    {ded.employerAdmin > 0 && <div className="flex justify-between"><span className="text-[#6e6d80]">EPF admin</span><span className="font-semibold text-[#17113d] tabular-nums">{fmtINR(ded.employerAdmin)}</span></div>}
                    {ded.employerEdli > 0 && <div className="flex justify-between"><span className="text-[#6e6d80]">EDLI</span><span className="font-semibold text-[#17113d] tabular-nums">{fmtINR(ded.employerEdli)}</span></div>}
                    {form.esiApplicable && <div className="flex justify-between"><span className="text-[#6e6d80]">ESI <span className="text-[#a3a3b0]">on {fmtINR(totals.esiWage)}</span></span><span className="font-semibold text-[#17113d] tabular-nums">{fmtINR(ded.employerEsi)}</span></div>}
                    {(form.benefits || []).map((b, i) => (
                      <div key={i} className="flex items-center gap-2 nx-qa-item">
                        <input value={b.name} onChange={e => setBenefit(i, 'name', e.target.value)} placeholder="Benefit"
                          className="flex-1 min-w-0 h-8 bg-white border border-[#e6e6ee] rounded-lg px-2 text-[12.5px] outline-none" />
                        <input type="number" min="0" value={b.monthly} onChange={e => setBenefit(i, 'monthly', e.target.value)}
                          className="w-20 h-8 bg-white border border-[#e6e6ee] rounded-lg px-2 text-[12.5px] text-right outline-none tabular-nums" />
                        <button type="button" onClick={() => removeBenefit(i)} className="text-[#c4c4cf] hover:text-[#c43b3b]"><Trash2 size={13} /></button>
                      </div>
                    ))}
                    {!form.pfApplicable && !form.esiApplicable && !(form.benefits || []).length && <p className="text-[#a3a3b0]">Nothing on top of gross yet.</p>}
                  </div>
                </div>
              </div>

              {/* ── Column 3: live summary ── */}
              <aside className="flex-1 min-w-0 p-6 bg-[#f7f7fb] flex flex-col">
                {showHistory && history.length > 0 ? (
                  <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none nx-in">
                    <Head right={<button type="button" onClick={() => setShowHistory(false)} className="text-[12px] font-semibold text-[#2a2260]">Back</button>}>Past revisions</Head>
                    <div className="space-y-2">
                      {history.map(h => (
                        <div key={h.id} className="flex items-center justify-between bg-white rounded-xl border border-[#ececf2] px-3 py-2.5 text-[13px]">
                          <span className="text-[#6e6d80]">{new Date(h.effectiveFrom).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                          <span className="font-semibold text-[#17113d] tabular-nums">{fmtINR(h.monthlyGross)} / mo</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex-1">
                    <p className="text-[11px] font-bold uppercase tracking-[.16em] text-[#9a9aa8]">Take-home every month</p>
                    <p key={Math.round(totals.net)} className={`nx-tick text-[34px] font-semibold leading-tight tabular-nums mt-1 ${totals.net < 0 ? 'text-[#c43b3b]' : 'text-[#17113d]'}`}>{fmtINR(totals.net)}</p>

                    {/* where the gross goes */}
                    <div className="mt-4 h-3 rounded-full overflow-hidden flex bg-[#e6e6ee]">
                      <span className="h-full bg-[#2f8f4e] transition-[width] duration-700" style={{ width: `${pctNet}%` }} />
                      <span className="h-full bg-[#e46c6c] transition-[width] duration-700" style={{ width: totals.gross > 0 ? `${100 - pctNet}%` : "0%" }} />
                    </div>
                    <div className="mt-2 flex justify-between text-[11.5px]">
                      <span className="flex items-center gap-1.5 text-[#4a4a5a]"><i className="w-2 h-2 rounded-full bg-[#2f8f4e]" />Take-home {Math.round(pctNet)}%</span>
                      <span className="flex items-center gap-1.5 text-[#4a4a5a]"><i className="w-2 h-2 rounded-full bg-[#e46c6c]" />Deductions {fmtINR(dedTotal)}</span>
                    </div>

                    <div className="mt-5 rounded-2xl bg-white border border-[#ececf2] divide-y divide-[#f1f1f5] text-[13px]">
                      {[
                        ['Monthly gross', totals.gross, '#17113d'],
                        ['Deductions', -dedTotal, '#c43b3b'],
                        ['Monthly CTC', totals.ctcMonthly, '#17113d'],
                      ].map(([l, v, c]) => (
                        <div key={l} className="flex justify-between px-4 py-2.5"><span className="text-[#6e6d80]">{l}</span><span className="font-semibold tabular-nums" style={{ color: c }}>{v < 0 ? `− ${fmtINR(-v)}` : fmtINR(v)}</span></div>
                      ))}
                      <div className="flex justify-between items-center px-4 py-3 bg-[#ecebf6]/60 rounded-b-2xl"><span className="font-semibold text-[#2a2260]">Annual CTC</span><span className="text-[18px] font-semibold text-[#2a2260] tabular-nums">{fmtINR(totals.ctc)}</span></div>
                    </div>
                    <p className="text-[11.5px] text-[#9a9aa8] mt-3 leading-relaxed">CTC = gross + what the employer pays on top (EPF, ESI, benefits). None of that is taken from the employee's pay.</p>
                  </div>
                )}

                <div className="pt-4 space-y-2 flex-shrink-0">
                  <button type="submit" disabled={saving || loading || (mode === 'template' && (!templateId || !ctcAnnual || Number(ctcAnnual) <= 0))}
                    className="w-full h-11 rounded-xl text-[14px] font-semibold text-white bg-[#2a2260] hover:bg-[#1f184d] disabled:opacity-40 shadow-[0_12px_24px_-14px_rgba(42,34,96,.8)] flex items-center justify-center gap-2">
                    <Check size={16} /> {saving ? 'Saving…' : 'Save structure'}
                  </button>
                  <button type="button" onClick={requestClose} className="w-full h-9 rounded-xl text-[13px] font-medium text-[#6e6d80] hover:bg-white">Cancel</button>
                </div>
              </aside>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

function FieldRow({ label, hint, value, onChange }) {
  return (
    <label className="flex items-center gap-3 rounded-xl border border-[#ececf2] bg-white pl-3 pr-1 h-12 focus-within:border-[#7a74a0] focus-within:shadow-[0_0_0_3px_rgba(42,34,96,.08)] transition-all">
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-semibold text-[#17113d]">{label}</span>
        {hint && <span className="block text-[11px] text-[#a3a3b0] truncate">{hint}</span>}
      </span>
      <span className="relative w-[130px] flex-shrink-0">
        <IndianRupee size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
        <input type="number" min={0} step="0.01" value={value || 0}
          onChange={e => onChange(e.target.value === '' ? 0 : Number(e.target.value))}
          className="w-full h-10 pl-7 pr-2 rounded-lg bg-[#f6f6f9] text-[14px] font-semibold text-[#17113d] text-right outline-none tabular-nums" />
      </span>
    </label>
  );
}

function PreviewRow({ label, preview, override, onChange, max }) {
  const overridden = override !== '' && override != null;
  return (
    <label className={`flex items-center gap-3 rounded-xl border pl-3 pr-1 h-12 transition-all focus-within:border-[#7a74a0] ${overridden ? 'border-[#f3dfb4] bg-[#fffaf0]' : 'border-[#ececf2] bg-white'}`}>
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-semibold text-[#17113d]">{label}</span>
        <span className="block text-[11px] text-[#a3a3b0]">{overridden ? <span className="text-[#a06a0a]">Overridden · computed {fmtINR(preview)}</span> : 'Calculated automatically'}</span>
      </span>
      <span className="relative w-[130px] flex-shrink-0">
        <IndianRupee size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9a9aa8]" />
        <input type="number" min={0} max={max} step="0.01" value={override} placeholder={String(Math.round(Number(preview) || 0))}
          onChange={e => onChange(e.target.value)}
          className="w-full h-10 pl-7 pr-2 rounded-lg bg-[#f6f6f9] text-[14px] font-semibold text-[#17113d] text-right outline-none tabular-nums placeholder:text-[#9a9aa8] placeholder:font-medium" />
      </span>
    </label>
  );
}

function Totals({ label, value, color, emphasis }) {
  return (
    <div>
      <p className="text-[12px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={`text-[17px] font-bold ${color} ${emphasis ? 'text-[18px]' : ''}`}>{fmtINR(value)}</p>
    </div>
  );
}
function Line({ k, v, c = 'text-[#17113d]' }) {
  return <div className="flex items-center justify-between"><span className="text-[#6e6d80]">{k}</span><span className={`font-semibold tabular-nums ${c}`}>{v}</span></div>;
}

/* ── Page ──────────────────────────────────────────────────────────────── */
export default function PayrollSetup() {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);

  const load = () => {
    setLoading(true);
    api.get('/payroll/admin/employees')
      .then(r => setEmployees(r.data.data || []))
      .catch(err => toast.error(err.response?.data?.message || 'Failed to load employees'))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const filtered = employees.filter(e => {
    if (!search) return true;
    const q = search.toLowerCase();
    return `${e.firstName || ''} ${e.lastName || ''}`.toLowerCase().includes(q)
        || (e.employeeId || '').toLowerCase().includes(q)
        || (e.designation || '').toLowerCase().includes(q)
        || (e.department || '').toLowerCase().includes(q);
  });

  const sort = useSortable(filtered, {
    id: 'payroll-setup',
    columns: {
      employee: { get: e => `${e.firstName || ''} ${e.lastName || ''}`.trim(), type: 'text' },
      designation: { get: e => e.designation, type: 'text' },
      monthlyGross: { get: e => (e.structure?.monthlyGross == null ? null : Number(e.structure.monthlyGross)), type: 'number' },
      ctcAnnual: { get: e => (e.structure?.ctcAnnual == null ? null : Number(e.structure.ctcAnnual)), type: 'number' },
    },
  });

  const stats = useMemo(() => {
    const withStructure = employees.filter(e => e.structure);
    const totalCTC = withStructure.reduce((s, e) => s + (e.structure?.ctcAnnual || 0), 0);
    return { total: employees.length, configured: withStructure.length, pending: employees.length - withStructure.length, totalCTC };
  }, [employees]);

  return (
    <div className="pay-page min-h-full bg-[#f6f7fa] px-6 py-5 space-y-5">
      <div>
        <h1 className="text-[20px] font-bold text-slate-800">Salary Setup</h1>
        <p className="text-[15px] text-slate-500 mt-1">Set up each employee's salary — custom entry or from a reusable template.</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard label="Total Employees" value={stats.total} />
        <StatCard label="Structure Set" value={stats.configured} color="text-emerald-700" />
        <StatCard label="Pending Setup" value={stats.pending} color={stats.pending > 0 ? 'text-amber-700' : 'text-slate-500'} />
        <StatCard label="Annual Payroll" value={fmtINR(stats.totalCTC)} color="text-blue-700" />
      </div>

      <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl px-4 py-3 flex-wrap gap-3">
        <div className="relative w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="text" placeholder="Search by name / ID / role / dept" value={search} onChange={e => setSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-[15px] focus:outline-none focus:border-blue-400" />
        </div>
        <div className="flex items-center gap-2">
          <BulkUpload onDone={load} />
          <p className="text-[13px] text-slate-500 ml-2">Showing {filtered.length} of {employees.length}</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-left text-[15px]">
          <thead className="bg-slate-50 text-[13px] font-bold text-slate-600 uppercase tracking-wider">
            <tr>
              <SortableTh sort={sort} k="employee" className="px-4 py-2.5">Employee</SortableTh>
              <SortableTh sort={sort} k="designation" className="px-4 py-2.5">Designation</SortableTh>
              <SortableTh sort={sort} k="monthlyGross" className="px-4 py-2.5 text-right">Monthly Gross</SortableTh>
              <SortableTh sort={sort} k="ctcAnnual" className="px-4 py-2.5 text-right">Annual CTC</SortableTh>
              <th className="px-4 py-2.5 w-20"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={5} className="py-10 text-center text-slate-400">Loading…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={5} className="py-10 text-center text-slate-400">
                {employees.length === 0 ? 'No employees found.' : 'No employees match the filter.'}
              </td></tr>
            ) : sort.sorted.map(emp => (
              <tr key={emp._id} className="hover:bg-slate-50">
                <td className="px-4 py-3 max-w-[220px]">
                  <div className="font-semibold text-slate-800 truncate">{emp.firstName} {emp.lastName}</div>
                  <div className="text-[13px] text-slate-400 font-mono truncate">{emp.employeeId}</div>
                </td>
                <td className="px-4 py-3 text-slate-600 max-w-[180px]">
                  <div className="truncate">{emp.designation || '—'}</div>
                  <div className="text-[13px] text-slate-400 truncate">{emp.department || ''}</div>
                </td>
                <td className="px-4 py-3 text-right font-medium text-slate-700">
                  {emp.structure ? fmtINR(emp.structure.monthlyGross) : <span className="text-amber-600 text-[13px]">Not set up</span>}
                </td>
                <td className="px-4 py-3 text-right font-semibold text-blue-700">{emp.structure ? fmtINR(emp.structure.ctcAnnual) : '—'}</td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => setEditing(emp)} className="inline-flex items-center gap-1 text-[14px] font-semibold text-blue-600 hover:text-blue-800">
                    <Pencil size={12} /> Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && <StructureModal employee={editing} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

function BulkUpload({ onDone }) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState(null);

  const downloadTemplate = async () => {
    try {
      const r = await api.get('/payroll/admin/structure-template', { responseType: 'blob' });
      const u = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = u; a.download = 'salary_structure_template.xlsx'; a.click();
      URL.revokeObjectURL(u);
    } catch (err) { toast.error(err.response?.data?.message || 'Template download failed'); }
  };

  const handleFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setUploading(true);
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await api.post('/payroll/admin/bulk-upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setResult(r.data.results);
      toast.success(`Processed ${r.data.results.processed} rows · ${r.data.results.succeeded} updated`);
      onDone?.();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Upload failed');
    } finally { setUploading(false); e.target.value = ''; }
  };

  return (
    <div className="relative flex items-center gap-2">
      <button onClick={downloadTemplate} title="Download xlsx template"
        className="flex items-center gap-1.5 border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 px-2.5 py-1.5 rounded-lg text-[14px] font-semibold">
        <Download size={12} /> Template
      </button>
      <button onClick={() => fileRef.current?.click()} disabled={uploading}
        title="Upload a filled template — each row updates one employee's structure"
        className="flex items-center gap-1.5 border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 px-2.5 py-1.5 rounded-lg text-[14px] font-semibold disabled:opacity-60">
        <Upload size={12} /> {uploading ? 'Uploading…' : 'Bulk Upload'}
      </button>
      <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" />
      {result && (
        <div className="absolute z-50 right-0 top-full mt-2 bg-white border border-slate-200 rounded-xl shadow-2xl p-4 w-80">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[15px] font-bold text-slate-800 flex items-center gap-2"><FileSpreadsheet size={14} className="text-emerald-600" /> Upload summary</p>
            <button onClick={() => setResult(null)} className="text-slate-400 hover:text-slate-600">✕</button>
          </div>
          <div className="space-y-1 text-[14px]">
            <Line k="Processed" v={result.processed} />
            <Line k="Succeeded" v={result.succeeded} c="text-emerald-700" />
            <Line k="Not found" v={result.notFound?.length || 0} c={result.notFound?.length ? 'text-amber-700' : 'text-slate-500'} />
            <Line k="Errors" v={result.failed?.length || 0} c={result.failed?.length ? 'text-rose-700' : 'text-slate-500'} />
          </div>
          {result.notFound?.length > 0 && (
            <details className="mt-2 text-[13px] text-slate-500">
              <summary className="cursor-pointer">Show missing IDs ({result.notFound.length})</summary>
              <p className="font-mono mt-1 break-words">{result.notFound.join(', ')}</p>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
