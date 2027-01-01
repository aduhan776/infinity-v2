import React, { useEffect, useState } from 'react';
import { authFetch } from '../utils/apiClient';
import { readJson } from '../utils/poolImportApi';
import { ghostBtn, muted, notice, off, panel, sectionTitle } from './poolImportStyles';

// --- 💸 REFUND DUE (admins only) ---
// Payments that arrived after the student had deleted the account. Shows
// nothing when there are none. The money is given back in the Razorpay
// dashboard; "Mark as refunded" only takes the payment off this list.

const API = import.meta.env.VITE_API_BASE_URL;

export default function RefundsDue() {
  const [payments, setPayments] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    authFetch(`${API}/api/admin/refunds-due`).then(readJson)
      .then(body => setPayments(body.payments))
      .catch(e => setError(`Refunds due: ${e.message}`));
  }, []);

  const markDone = async (id) => {
    setBusyId(id);
    setError('');
    try {
      await readJson(await authFetch(`${API}/api/admin/refunds-due/done`, { method: 'POST', body: JSON.stringify({ id }) }));
      setPayments(prev => prev.filter(p => p.id !== id));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  if (!payments.length && !error) return null;
  return (
    <div style={{ ...panel, marginBottom: '14px' }}>
      {error && <div style={notice(false)}>{error}</div>}
      {payments.length > 0 && (
        <>
          <b style={sectionTitle}>Refund due ({payments.length})</b>
          <p style={muted}>These payments arrived after the student deleted the account. Refund them in the Razorpay dashboard first, then mark them here.</p>
          {payments.map(p => (
            <div key={p.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', marginTop: '12px', fontSize: '0.88rem', color: '#0f172a' }}>
              <b>₹{(p.amount_paise / 100).toLocaleString('en-IN')}</b>
              <span style={{ overflowWrap: 'anywhere' }}>{p.razorpay_payment_id || p.razorpay_order_id}</span>
              <span style={muted}>{new Date(p.updated_at).toLocaleDateString('en-IN')}</span>
              <button type="button" style={{ ...ghostBtn, ...off(busyId === p.id) }} disabled={busyId === p.id} onClick={() => markDone(p.id)}>Mark as refunded</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
