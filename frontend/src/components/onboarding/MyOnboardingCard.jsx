import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Rocket, ArrowRight, CheckCircle2, Circle, Users } from 'lucide-react';
import api from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { isApprover } from '../../utils/roles';

/* Home card for onboarding. A joiner sees their own checklist progress until it
 * is done; a manager / HR sees how many joiners are still being settled in.
 * Renders nothing at all when there is nothing to show. */
export default function MyOnboardingCard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const plans = (await api.get('/onboarding/plans')).data.data || [];
        const active = plans.filter(p => ['preboarding', 'in_progress'].includes(p.status));
        const mine = active.find(p => String(p.employee._id) === String(user?._id));
        if (mine) {
          const d = (await api.get(`/onboarding/plans/${mine._id}`)).data.data;
          if (alive) setState({ kind: 'mine', plan: mine, tasks: d.tasks });
        } else if (isApprover(user) && active.length) {
          if (alive) setState({ kind: 'team', active });
        }
      } catch { /* a missing plan or no access is simply "nothing to show" */ }
    })();
    return () => { alive = false; };
  }, [user]);

  if (!state) return null;

  if (state.kind === 'team') {
    const open = state.active.reduce((n, p) => n + (p.taskCount - p.completedTaskCount), 0);
    return (
      <div className="v4-c12">
        <button onClick={() => navigate('/team/onboarding')} className="w-full text-left flex items-center gap-4 p-4 rounded-2xl bg-white border border-[#ececf2] hover:border-[#cfcfe0] transition-colors">
          <span className="w-11 h-11 rounded-xl bg-[#e6f6fc] text-[#1b7fa6] flex items-center justify-center shrink-0"><Users size={20} /></span>
          <span className="mr-auto min-w-0">
            <b className="block text-[14px] font-semibold text-[#17113d]">{state.active.length} {state.active.length === 1 ? 'joiner is' : 'joiners are'} being onboarded</b>
            <small className="block text-[12.5px] text-[#8a8a98]">{open} checklist {open === 1 ? 'task' : 'tasks'} still open</small>
          </span>
          <span className="text-[13px] font-semibold text-[#5b3fd0] flex items-center gap-1 shrink-0">Open <ArrowRight size={14} /></span>
        </button>
      </div>
    );
  }

  const { plan, tasks } = state;
  const v = plan.taskCount ? Math.round((plan.completedTaskCount / plan.taskCount) * 100) : 0;
  const mineOpen = tasks.filter(t => t.status !== 'completed' && t.status !== 'waived' && String(t.owner?._id) === String(user._id)).slice(0, 3);
  return (
    <div className="v4-c12">
      <div className="p-5 rounded-2xl bg-white border border-[#ececf2] flex flex-wrap items-center gap-5" style={{ boxShadow: '0 14px 34px -26px rgba(91,63,208,.45)' }}>
        <span className="w-12 h-12 rounded-2xl bg-[#f4eefb] text-[#6b4ba8] flex items-center justify-center shrink-0"><Rocket size={22} /></span>
        <div className="min-w-0 mr-auto basis-[260px]">
          <p className="text-[15px] font-semibold text-[#17113d]">Welcome aboard, {user?.firstName}! Let’s finish setting you up.</p>
          <div className="flex items-center gap-2 mt-2.5 max-w-[360px]">
            <span className="flex-1 h-2 rounded-full bg-[#efeff4] overflow-hidden"><i className="block h-full rounded-full bg-[#5b3fd0]" style={{ width: `${v}%`, transition: 'width .8s cubic-bezier(.2,.8,.2,1)' }} /></span>
            <span className="text-[12px] font-semibold text-[#6b6b7b] tabular-nums">{plan.completedTaskCount}/{plan.taskCount} done</span>
          </div>
        </div>
        {mineOpen.length > 0 && (
          <ul className="space-y-1.5 min-w-[220px]">
            {mineOpen.map(t => <li key={t._id} className="flex items-center gap-2 text-[13px] text-[#4a4a5a]"><Circle size={14} className="text-[#c4c4d0] shrink-0" />{t.title}</li>)}
          </ul>
        )}
        {mineOpen.length === 0 && <p className="text-[13px] text-[#2f8f4e] flex items-center gap-1.5"><CheckCircle2 size={15} /> Your part is done — the rest is with the team.</p>}
        <button onClick={() => navigate(`/team/onboarding?plan=${plan._id}`)} className="h-10 px-4 rounded-xl bg-[#2a2260] text-white text-[13.5px] font-semibold inline-flex items-center gap-1.5 hover:bg-[#1f184d]">Open checklist <ArrowRight size={15} /></button>
      </div>
    </div>
  );
}
