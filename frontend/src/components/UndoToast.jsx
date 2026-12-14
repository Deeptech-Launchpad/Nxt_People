import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Check, X, RotateCcw, Loader2 } from 'lucide-react';
import './celebrate/celebrate.css';

/* "Request sent · Undo" for 10 seconds after a request is filed.
 *
 * The request is sent immediately (closing the tab can't lose it); Undo then
 * withdraws it through the same endpoint a normal cancel uses, so balances are
 * refunded and the rules that govern cancelling still apply. If the server
 * refuses (say the request was approved in those few seconds) the toast stays
 * and the error is shown. */
function UndoToastView({ t, message, sub, onUndo, seconds }) {
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      await onUndo();
      toast.dismiss(t.id);
    } catch (err) {
      setBusy(false);
      toast.error(err?.response?.data?.message || 'Could not undo that request');
    }
  };
  return (
    <div className={`nx-undo ${t.visible ? 'is-in' : 'is-out'}`} role="status" style={{ '--s': `${seconds}s` }}>
      <span className="nx-undo-ico"><Check size={14} strokeWidth={3} /></span>
      <span className="nx-undo-text">
        <b>{message}</b>
        {sub && <small>{sub}</small>}
      </span>
      <button type="button" onClick={undo} disabled={busy} className="nx-undo-btn">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} {busy ? 'Undoing…' : 'Undo'}
      </button>
      <button type="button" onClick={() => toast.dismiss(t.id)} aria-label="Dismiss" className="nx-undo-x"><X size={14} /></button>
      {!busy && <i className="nx-undo-bar" />}
    </div>
  );
}

export function undoToast(message, onUndo, { sub = '', seconds = 10 } = {}) {
  return toast.custom((t) => <UndoToastView t={t} message={message} sub={sub} onUndo={onUndo} seconds={seconds} />, {
    duration: seconds * 1000,
    position: 'bottom-center',
  });
}
