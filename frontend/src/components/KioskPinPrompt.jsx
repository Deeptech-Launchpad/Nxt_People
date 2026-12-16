import React, { useEffect, useState } from 'react';
import api from '../utils/api';
import KioskPinCard from './KioskPinCard';

/* Shown only while the office tablet is switched on and this person has no PIN
 * yet, so they find out they can use it. Disappears once a PIN is set. */
export default function KioskPinPrompt() {
  const [show, setShow] = useState(false);
  useEffect(() => { api.get('/attendance-methods/config').then(r => setShow(!!(r.data.data.kioskEnabled && !r.data.data.hasPin))).catch(() => {}); }, []);
  return show ? <div className="mb-4"><KioskPinCard onSaved={() => setShow(false)} /></div> : null;
}
