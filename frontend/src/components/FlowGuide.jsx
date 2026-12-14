import React from 'react';

/* FlowGuide — explains a workflow as a short animated journey.
 *
 *   <FlowGuide steps={[{ icon: Send, title: 'Ask', text: 'Pick a date' }, …]} active={1} />
 *
 * The connecting line draws itself left to right and each step lands in turn,
 * so the eye follows the order the work actually happens in. `active` (0-based)
 * highlights where the viewer is right now; omit it for a neutral explainer.
 * Stacks vertically on narrow screens. */
export default function FlowGuide({ steps = [], active = -1, className = '' }) {
  return (
    <ol className={`nx-flow relative grid gap-4 sm:gap-2 ${className}`} style={{ "--n": steps.length }}>
      <span aria-hidden className="nx-flow-line hidden sm:block absolute top-[21px] h-[2px] rounded-full bg-[#e6e6ee] overflow-hidden"
        style={{ left: `calc(${50 / steps.length}% + 26px)`, right: `calc(${50 / steps.length}% + 26px)` }}>
        <span className="nx-flow-fill block h-full w-full rounded-full bg-gradient-to-r from-[#2a2260] via-[#4f4880] to-[#2f8f4e]" />
      </span>
      {steps.map((s, i) => {
        const Icon = s.icon;
        const done = active > i, now = active === i;
        return (
          <li key={s.title} className="nx-flow-step relative flex sm:flex-col items-center sm:text-center gap-3 sm:gap-0" style={{ animationDelay: `${150 + i * 160}ms` }}>
            <span className={`relative z-10 w-[44px] h-[44px] rounded-2xl flex items-center justify-center flex-shrink-0 ring-4 ring-white transition-transform duration-300 hover:-translate-y-0.5
              ${now ? 'bg-[#2a2260] text-white shadow-[0_10px_22px_-10px_rgba(42,34,96,.8)]' : done ? 'bg-[#e8f5ec] text-[#2f8f4e]' : 'bg-[#f1f1f7] text-[#2a2260]'}`}>
              {Icon && <Icon size={19} strokeWidth={2} />}
              <span className="absolute -top-1.5 -right-1.5 w-[18px] h-[18px] rounded-full bg-white text-[10px] font-bold text-[#6b6b7b] flex items-center justify-center shadow-sm">{i + 1}</span>
            </span>
            <span className="sm:mt-2.5 min-w-0">
              <span className="block text-[13px] font-semibold text-[#17113d]">{s.title}</span>
              {s.text && <span className="block text-[11.5px] text-[#8a8a98] mt-0.5 leading-snug">{s.text}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
