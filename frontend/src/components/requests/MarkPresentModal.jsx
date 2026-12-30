import React, { useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../utils/api';
import { DateField } from '../../utils/datetime';
import TimeInput from '../TimeInput';
import RequestShell, { Field, inputClass } from './RequestShell';

/* Admin-direct "Mark Present" — Attendance → Team's answer for the day a
 * genuine Regularization request can't be used at all: the method switched
 * off in Configuration, the window long closed, or the per-period limit
 * already used up by the very incident this is meant to fix. Full access
 * only (the button that opens this is already canManage-gated the same way
 * Request is), and skips the whole request/approval queue — there is no
 * approval step, because an admin acting directly on someone else's day IS
 * the approval. The server still refuses a payroll-locked period and a
 * check-out at or before its check-in, same as an ordinary regularization
 * would.
 */
export default function MarkPresentModal({ date, employeeId, onClose, onDone }) {
  const [day, setDay] = useState(date || new Date().toLocaleDateString('en-CA'));
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (!day) return toast.error('Pick a date');
    if (!checkIn) return toast.error('A check-in time is required');
    setSaving(true);
    try {
      await api.post('/regularizations/mark-present', {
        employeeId, date: day, checkIn, checkOut: checkOut || undefined, reason: reason.trim() || undefined,
      });
      toast.success('Marked present');
      onDone();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not mark this day present');
    } finally {
      setSaving(false);
    }
  };

  return (
    <RequestShell title="Mark Present" onClose={onClose} onSubmit={submit} submitting={saving} submitLabel="Mark Present">
      <div className="space-y-4">
        <p className="text-[13px] text-slate-500 -mt-1">
          Writes this day as Present immediately, with no approval step. Use it only when a real
          Regularization request can't be filed — this bypasses that review entirely.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Date" required>
            <DateField value={day} onChange={setDay} />
          </Field>
          <div />
          <Field label="Check-in" required>
            <TimeInput value={checkIn} onChange={setCheckIn} />
          </Field>
          <Field label="Check-out" hint="Leave blank if the day should stay open">
            <TimeInput value={checkOut} onChange={setCheckOut} assumePm after={checkIn} />
          </Field>
        </div>
        <Field label="Reason" hint="Shown on this person's Regularization history as the reason for the correction">
          <input className={inputClass} placeholder="e.g. Check-in system error, confirmed present on site"
            value={reason} onChange={e => setReason(e.target.value)} />
        </Field>
      </div>
    </RequestShell>
  );
}
