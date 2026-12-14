import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, ArrowRight } from 'lucide-react';
import api from '../../utils/api';

/* Home banner: policies HR published that this person still has to accept.
 * Renders nothing when there is nothing waiting. */
export default function PendingPoliciesCard() {
  const navigate = useNavigate();
  const [pending, setPending] = useState([]);
  useEffect(() => {
    let alive = true;
    api.get('/policy-library/pending').then(r => alive && setPending(r.data.data || [])).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!pending.length) return null;
  const one = pending.length === 1;
  return (
    <div className="v4-c12">
    <button onClick={() => navigate(one ? `/policy-library?open=${pending[0]._id}` : '/policy-library')}
      className="w-full text-left rounded-2xl p-4 flex items-center gap-4 bg-white border border-[#e4def7] hover:border-[#5b3fd0] hover:shadow-[0_14px_28px_-20px_rgba(91,63,208,.5)] transition-all">
      <span className="w-11 h-11 rounded-2xl bg-[#f1edfc] text-[#5b3fd0] flex items-center justify-center shrink-0"><BookOpen size={20} /></span>
      <span className="mr-auto min-w-0">
        <span className="block text-[14px] font-semibold text-[#17113d]">{one ? `Please read and accept “${pending[0].title}”` : `${pending.length} policies are waiting for you to read and accept`}</span>
        <span className="block text-[12.5px] text-[#8a8a98]">It takes a minute — and HR can see who has finished.</span>
      </span>
      <span className="text-[13px] font-semibold text-[#5b3fd0] flex items-center gap-1 shrink-0">Open <ArrowRight size={14} /></span>
    </button>
    </div>
  );
}
