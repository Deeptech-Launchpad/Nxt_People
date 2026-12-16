import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { registerConfirmHost } from '../utils/confirm';
import { registerUndoHost } from '../utils/undo';

/* Draws the dialog for askConfirm(). Mounted once in App.
 * Danger dialogs focus "Cancel" so a stray Enter never deletes anything.
 * Esc and a click outside both mean "no". Tab stays inside the dialog. */
function ConfirmDialog() {
  const [req, setReq] = useState(null);
  const queue = useRef([]);
  const boxRef = useRef(null);
  const lastFocus = useRef(null);

  useEffect(() => registerConfirmHost((r) => setReq((cur) => { if (cur) { queue.current.push(r); return cur; } lastFocus.current = document.activeElement; return r; })), []);

  const close = useCallback((answer) => {
    setReq((cur) => { cur?.resolve(answer); return queue.current.shift() || null; });
  }, []);

  useEffect(() => {
    if (!req) { try { lastFocus.current?.focus?.(); } catch { /* element gone */ } return undefined; }
    const box = boxRef.current;
    const btns = box ? [...box.querySelectorAll('button')] : [];
    (req.danger ? btns[0] : btns[btns.length - 1])?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); }
      if (e.key === 'Tab' && btns.length) {
        const first = btns[0], last = btns[btns.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [req, close]);

  if (!req) return null;
  const Icon = req.danger ? AlertTriangle : HelpCircle;
  return createPortal(
    <div className="fixed inset-0 z-[10005] bg-[#17113d]/45 backdrop-blur-[2px] flex items-center justify-center p-4" onClick={() => close(false)}>
      <div ref={boxRef} role="alertdialog" aria-modal="true" aria-labelledby="nx-confirm-title" aria-describedby="nx-confirm-msg"
        className="w-full max-w-[420px] bg-white rounded-3xl shadow-2xl p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex gap-3.5">
          <span className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${req.danger ? 'bg-[#fdeeee] text-[#c0392b]' : 'bg-[#ecebf6] text-[#2a2260]'}`}><Icon size={19} /></span>
          <div className="min-w-0">
            <h2 id="nx-confirm-title" className="text-[16px] font-semibold text-[#17113d]">{req.title}</h2>
            <p id="nx-confirm-msg" className="text-[13.5px] text-[#3d3a57] mt-1 leading-relaxed">{req.message}</p>
            {req.detail && <p className="text-[12.5px] text-[#8a8a98] mt-1.5 leading-relaxed whitespace-pre-line">{req.detail}</p>}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button type="button" onClick={() => close(false)} className="h-10 px-4 rounded-xl border border-[#e2e2ea] bg-white text-[13px] font-medium text-[#3d3a57] hover:bg-[#f7f7fb] focus-visible:ring-4 focus-visible:ring-[#5b3fd0]/20 outline-none">{req.cancelLabel}</button>
          <button type="button" onClick={() => close(true)}
            className={`h-10 px-4 rounded-xl text-[13px] font-semibold text-white outline-none focus-visible:ring-4 ${req.danger ? 'bg-[#c0392b] hover:bg-[#a93226] focus-visible:ring-[#c0392b]/25' : 'bg-[#2a2260] hover:bg-[#1f1950] focus-visible:ring-[#5b3fd0]/25'}`}>{req.confirmLabel}</button>
        </div>
      </div>
    </div>, document.body);
}

/* "Removed — Undo" snackbar. Bottom-left, stacks, pauses while hovered, Esc is not needed. */
function UndoBar({ item, onGone }) {
  const [paused, setPaused] = useState(false);
  const left = useRef(item.ms);
  const t0 = useRef(Date.now());
  const timer = useRef(null);
  const finish = useCallback(() => { item.run(); onGone(item.id); }, [item, onGone]);
  useEffect(() => {
    if (paused) return undefined;
    t0.current = Date.now();
    timer.current = setTimeout(finish, left.current);
    return () => { clearTimeout(timer.current); left.current = Math.max(300, left.current - (Date.now() - t0.current)); };
  }, [paused, finish]);
  return (
    <div role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
      className="pointer-events-auto relative overflow-hidden flex items-center gap-3 pl-4 pr-2 h-12 rounded-2xl bg-[#17113d] text-white shadow-2xl text-[13px] min-w-[260px]">
      <span className="mr-auto">{item.message}</span>
      <button type="button" onClick={() => { item.undo(); onGone(item.id); }} className="h-8 px-3 rounded-xl bg-white/15 hover:bg-white/25 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-white/70">Undo</button>
      <span aria-hidden className="absolute left-0 bottom-0 h-[3px] bg-[#9d8cf5]" style={{ width: '100%', transformOrigin: 'left', animation: `nxUndo ${item.ms}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }} />
    </div>
  );
}

function UndoBars() {
  const [items, setItems] = useState([]);
  useEffect(() => registerUndoHost((it) => setItems((l) => [...l, it])), []);
  const gone = useCallback((id) => setItems((l) => l.filter((x) => x.id !== id)), []);
  if (!items.length) return null;
  return createPortal(
    <div className="fixed left-4 md:left-[112px] bottom-14 z-[10006] flex flex-col gap-2 pointer-events-none">
      <style>{'@keyframes nxUndo{from{transform:scaleX(1)}to{transform:scaleX(0)}} @media (prefers-reduced-motion:reduce){[role=status] span[aria-hidden]{animation:none!important}}'}</style>
      {items.map((it) => <UndoBar key={it.id} item={it} onGone={gone} />)}
    </div>, document.body);
}

export default function ConfirmHost() { return <><ConfirmDialog /><UndoBars /></>; }
