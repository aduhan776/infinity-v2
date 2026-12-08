import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { authFetch } from '../utils/apiClient';
import { supabase } from '../supabaseClient';
import { useUserData } from '../context/UserDataContext';

// --- 💳 RECHARGE (website only) ---
// Buys NEUX through Razorpay Checkout. Prices always come from the backend
// (/api/packs) and the order is created server-side, so nothing the browser
// sends can change what a pack costs or how much NEUX it gives.
// NOTE: when the Android app (Capacitor) is built, this page and every link
// to it must be hidden inside the app — Play Store allows only consumption
// of NEUX there, not buying.

const ACCENT = '#7065BA';
const API = import.meta.env.VITE_API_BASE_URL;
const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

// Loads Razorpay's checkout script once, on demand.
let checkoutScriptPromise = null;
function loadCheckoutScript() {
  if (typeof window !== 'undefined' && window.Razorpay) return Promise.resolve(true);
  if (!checkoutScriptPromise) {
    checkoutScriptPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = CHECKOUT_SRC;
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => { checkoutScriptPromise = null; resolve(false); };
      document.body.appendChild(script);
    });
  }
  return checkoutScriptPromise;
}

const formatNeux = (n) => Number(n || 0).toLocaleString('en-IN');
const POPULAR_CODE = 'popular';

export default function Recharge() {
  const { neux_balance: neuxBalance, updateNeuxBalance } = useUserData();

  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [packs, setPacks] = useState([]);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [customAmount, setCustomAmount] = useState('');
  const [busyCode, setBusyCode] = useState(null); // pack code being paid for
  const [notice, setNotice] = useState(null);     // { type: 'success'|'error'|'info', title, message }

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch(`${API}/api/packs`);
        const data = await res.json();
        if (cancelled) return;
        if (!data.success) throw new Error(data.error || 'Could not load packs.');
        setPacks(Array.isArray(data.packs) ? data.packs : []);
        setEnabled(data.enabled !== false);
      } catch (err) {
        if (!cancelled) setLoadError(err.message || 'Could not load packs.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const fixedPacks = useMemo(() => packs.filter(p => !p.isCustom), [packs]);
  const customPack = useMemo(() => packs.find(p => p.isCustom) || null, [packs]);

  const customAmountNum = Number(customAmount);
  const customValid = !!customPack
    && Number.isInteger(customAmountNum)
    && customAmountNum >= customPack.minInr
    && customAmountNum <= customPack.maxInr;
  const customNeux = customValid ? customAmountNum * customPack.neuxPerInr : 0;

  // Bonus vs the plain ₹1 = rate pricing, shown on fixed packs.
  const baseRate = customPack?.neuxPerInr || 15;
  const bonusPercent = (p) => {
    const base = p.priceInr * baseRate;
    return base > 0 ? Math.round(((p.neux - base) / base) * 100) : 0;
  };

  const verifyPayment = useCallback(async (response, neux) => {
    try {
      const res = await authFetch(`${API}/api/payments/verify`, {
        method: 'POST',
        body: JSON.stringify({
          razorpay_order_id: response.razorpay_order_id,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature
        })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Could not verify the payment.');
      if (typeof data.neuxBalance === 'number') updateNeuxBalance(data.neuxBalance);
      setNotice({
        type: 'success',
        title: 'Recharge successful',
        message: `+${formatNeux(neux)} NEUX added. New balance: ${formatNeux(data.neuxBalance)} NEUX.`
      });
    } catch (err) {
      setNotice({
        type: 'info',
        title: 'Payment received',
        message: `${err.message || 'We could not confirm it yet.'} Your NEUX will appear shortly — refresh this page in a minute.`
      });
    } finally {
      setBusyCode(null);
    }
  }, [updateNeuxBalance]);

  const startPayment = useCallback(async (pack) => {
    setNotice(null);
    if (pack.isCustom && !customValid) {
      setNotice({ type: 'error', title: 'Check the amount', message: `Enter a whole amount between ₹${pack.minInr} and ₹${pack.maxInr}.` });
      return;
    }
    setBusyCode(pack.code);
    try {
      const scriptOk = await loadCheckoutScript();
      if (!scriptOk || !window.Razorpay) throw new Error('Could not load the payment window. Check your internet and try again.');

      const res = await authFetch(`${API}/api/payments/create-order`, {
        method: 'POST',
        body: JSON.stringify({ packCode: pack.code, ...(pack.isCustom ? { customAmountInr: customAmountNum } : {}) })
      });
      const order = await res.json();
      if (!order.success) throw new Error(order.error || 'Could not start the payment.');

      const { data: { session } } = await supabase.auth.getSession();
      const email = session?.user?.email || '';

      const checkout = new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'NEUXENT',
        description: `${order.packName} — ${formatNeux(order.neux)} NEUX`,
        prefill: email ? { email } : {},
        theme: { color: ACCENT },
        handler: (response) => verifyPayment(response, order.neux),
        modal: {
          ondismiss: () => {
            setBusyCode(null);
            setNotice({ type: 'info', title: 'Payment cancelled', message: 'No money was taken. You can try again anytime.' });
          }
        }
      });
      checkout.on('payment.failed', (resp) => {
        setBusyCode(null);
        setNotice({
          type: 'error',
          title: 'Payment failed',
          message: resp?.error?.description || 'The payment did not go through. No NEUX were charged — please try again.'
        });
      });
      checkout.open();
    } catch (err) {
      setBusyCode(null);
      setNotice({ type: 'error', title: 'Could not start payment', message: err.message || 'Please try again.' });
    }
  }, [customValid, customAmountNum, verifyPayment]);

  const noticeColors = {
    success: { bg: '#ecfdf5', border: '#a7f3d0', title: '#047857' },
    error: { bg: '#fef2f2', border: '#fecaca', title: '#b91c1c' },
    info: { bg: '#eff6ff', border: '#bfdbfe', title: '#1d4ed8' }
  };

  return (
    <div style={{ maxWidth: '980px', margin: '0 auto', padding: isMobile ? '8px 4px 90px' : '10px 10px 40px', fontFamily: 'Inter, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: isMobile ? 'flex-start' : 'center', justifyContent: 'space-between', gap: '12px', flexDirection: isMobile ? 'column' : 'row', marginBottom: '22px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: isMobile ? '1.5rem' : '1.9rem', fontWeight: 800, color: '#0f172a' }}>Recharge NEUX</h1>
          <p style={{ margin: '6px 0 0', color: '#64748b', fontSize: '0.9rem', fontWeight: 500 }}>
            One balance for everything — BrainFeed session 15 NEUX · AI Labs 1 NEUX per question (Subjective 2). NEUX never expire.
          </p>
        </div>
        <div style={balancePill}>
          <span style={{ fontSize: '0.72rem', color: '#6b63b0', fontWeight: 700, letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>YOUR BALANCE</span>
          <span style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
            {neuxBalance === null ? 'Loading...' : `${formatNeux(neuxBalance)} NEUX`}
          </span>
        </div>
      </div>

      {notice && (
        <div style={{ background: noticeColors[notice.type].bg, border: `1px solid ${noticeColors[notice.type].border}`, borderRadius: '12px', padding: '14px 16px', marginBottom: '20px', display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
          <div>
            <div style={{ fontWeight: 800, color: noticeColors[notice.type].title, fontSize: '0.95rem' }}>{notice.title}</div>
            <div style={{ color: '#334155', fontSize: '0.86rem', marginTop: '4px', fontWeight: 500 }}>{notice.message}</div>
          </div>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', fontSize: '1.1rem', alignSelf: 'flex-start' }} aria-label="Close">×</button>
        </div>
      )}

      {loading && <div style={mutedBox}>Loading packs...</div>}
      {!loading && loadError && <div style={{ ...mutedBox, color: '#b91c1c' }}>{loadError}</div>}
      {!loading && !loadError && !enabled && (
        <div style={{ ...mutedBox, color: '#b45309' }}>Recharge is not available right now. Please try again later.</div>
      )}

      {!loading && !loadError && enabled && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, 1fr)', gap: isMobile ? '10px' : '16px' }}>
            {fixedPacks.map((p) => {
              const popular = p.code === POPULAR_CODE;
              const bonus = bonusPercent(p);
              const busy = busyCode === p.code;
              return (
                <div key={p.code} style={{ ...packCard, border: popular ? `2px solid ${ACCENT}` : '1px solid #e2e8f0', boxShadow: popular ? '0 8px 24px rgba(112,101,186,0.18)' : packCard.boxShadow }}>
                  {popular && <div style={popularTag}>⭐ Most popular</div>}
                  <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{p.name}</div>
                  <div style={{ fontSize: isMobile ? '1.45rem' : '1.75rem', fontWeight: 800, color: '#0f172a', marginTop: '6px' }}>{formatNeux(p.neux)}</div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 700, color: ACCENT }}>NEUX</div>
                  <div style={{ minHeight: '22px', marginTop: '8px' }}>
                    {bonus > 0 && <span style={bonusBadge}>+{bonus}% bonus</span>}
                  </div>
                  <button
                    type="button"
                    disabled={!!busyCode}
                    onClick={() => startPayment(p)}
                    style={{ ...payBtn, background: popular ? ACCENT : '#0f172a', opacity: busyCode && !busy ? 0.55 : 1, cursor: busyCode ? 'not-allowed' : 'pointer' }}
                  >
                    {busy ? 'Opening...' : `Pay ₹${p.priceInr}`}
                  </button>
                </div>
              );
            })}
          </div>

          {customPack && (
            <div style={{ ...packCard, marginTop: '18px', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', gap: '14px', textAlign: 'left' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '1rem' }}>Custom amount</div>
                <div style={{ color: '#64748b', fontSize: '0.82rem', marginTop: '4px', fontWeight: 500 }}>
                  Any whole amount from ₹{customPack.minInr} to ₹{formatNeux(customPack.maxInr)} · ₹1 = {customPack.neuxPerInr} NEUX (no bonus)
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div style={amountInputWrap}>
                  <span style={{ color: '#64748b', fontWeight: 700 }}>₹</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={customPack.minInr}
                    max={customPack.maxInr}
                    step="1"
                    placeholder={String(customPack.minInr)}
                    value={customAmount}
                    onChange={(e) => setCustomAmount(e.target.value.replace(/[^\d]/g, ''))}
                    style={amountInput}
                  />
                </div>
                <div style={{ minWidth: '110px', fontWeight: 800, color: customValid ? ACCENT : '#94a3b8', fontSize: '0.95rem' }}>
                  {customValid ? `= ${formatNeux(customNeux)} NEUX` : '= — NEUX'}
                </div>
                <button
                  type="button"
                  disabled={!!busyCode || !customValid}
                  onClick={() => startPayment(customPack)}
                  style={{ ...payBtn, width: 'auto', marginTop: 0, padding: '11px 18px', background: '#0f172a', opacity: (!customValid || (busyCode && busyCode !== customPack.code)) ? 0.5 : 1, cursor: (!customValid || busyCode) ? 'not-allowed' : 'pointer' }}
                >
                  {busyCode === customPack.code ? 'Opening...' : customValid ? `Pay ₹${customAmountNum}` : 'Pay'}
                </button>
              </div>
            </div>
          )}

          <p style={{ color: '#94a3b8', fontSize: '0.76rem', marginTop: '18px', lineHeight: 1.5, fontWeight: 500 }}>
            Payments are processed securely by Razorpay (UPI, cards, net banking, wallets). NEUX are added as soon as the payment is confirmed.
            Feature prices in NEUX may change in future; NEUX you already hold never expire.
          </p>
        </>
      )}
    </div>
  );
}

// --- STYLES ---
const balancePill = { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', background: '#f3f2fb', border: '1px solid #dcd9f3', borderRadius: '12px', padding: '10px 16px' };
const mutedBox = { background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '18px', color: '#64748b', fontWeight: 600, fontSize: '0.9rem' };
const packCard = { position: 'relative', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '18px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' };
const popularTag = { position: 'absolute', top: '-11px', left: '50%', transform: 'translateX(-50%)', background: ACCENT, color: '#fff', fontSize: '0.68rem', fontWeight: 800, padding: '3px 10px', borderRadius: '999px', whiteSpace: 'nowrap' };
const bonusBadge = { background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontSize: '0.72rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px' };
const payBtn = { width: '100%', marginTop: '12px', border: 'none', color: '#fff', padding: '11px 12px', borderRadius: '10px', fontWeight: 800, fontSize: '0.9rem' };
const amountInputWrap = { display: 'flex', alignItems: 'center', gap: '6px', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '0 12px', background: '#fff' };
const amountInput = { border: 'none', outline: 'none', width: '110px', padding: '11px 0', fontSize: '1rem', fontWeight: 700, color: '#0f172a', background: 'transparent' };
