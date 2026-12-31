import React from 'react';
import { orderProgress } from '../utils/orders';

const ACCENT = '#7065BA';

// --- 🏗️ The card shown while the server builds a test or a session ---
export const BuildingCard = ({ order, title, note, onBack }) => (
  <div data-testid="building-card" style={cardStyle}>
    <style>{'@keyframes order-spin { to { transform: rotate(360deg); } }'}</style>
    <div style={spinnerStyle} />
    <h3 style={{ color: '#1e293b', fontWeight: '900', fontSize: '1.3rem', margin: 0 }}>{title}</h3>
    <p style={{ color: '#475569', fontSize: '0.88rem', fontWeight: '700', margin: '10px 0 16px 0', overflowWrap: 'anywhere' }}>{order.title}</p>
    <ProgressBar order={order} />
    <p style={{ color: '#475569', fontSize: '0.85rem', fontWeight: '600', margin: '10px 0 0 0' }}>{orderProgress(order)}</p>
    {note && <p style={{ color: '#92400e', background: '#fef3c7', borderRadius: '8px', padding: '9px 12px', fontSize: '0.8rem', fontWeight: '600', margin: '16px 0 0 0' }}>{note}</p>}
    <p style={{ color: '#64748b', fontSize: '0.82rem', lineHeight: '1.6', fontWeight: '500', margin: '18px 0 0 0' }}>
      You can use the rest of the app or close it. The bell on the Dashboard shows a dot when it is ready.
    </p>
    {onBack && <button onClick={onBack} style={plainBtnStyle}>Back</button>}
  </div>
);

const ProgressBar = ({ order }) => (
  <div role="progressbar" aria-valuemin={0} aria-valuemax={order.total} aria-valuenow={order.done} style={{ height: '8px', background: '#EDEBF7', borderRadius: '999px', overflow: 'hidden' }}>
    <div style={{ height: '100%', width: `${Math.max(3, Math.round((order.done / order.total) * 100))}%`, background: ACCENT, borderRadius: '999px', transition: 'width 0.6s ease' }} />
  </div>
);

// --- 📌 One line on the first screen of AI Labs / BrainFeed ---
// building: tap shows the progress. ready: tap opens it.
export const OrderBanner = ({ order, readyText, buildingText, buttonText, busy, onClick }) => {
  const isReady = order.status === 'ready';
  return (
    <button type="button" data-testid="order-banner" onClick={onClick} disabled={busy} style={bannerStyle}>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span style={{ display: 'block', color: '#0f172a', fontWeight: '800', fontSize: '0.86rem' }}>{isReady ? readyText : buildingText}</span>
        <span style={{ display: 'block', color: '#64748b', fontWeight: '600', fontSize: '0.76rem', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {isReady ? order.title : orderProgress(order)}
        </span>
      </span>
      <span style={{ background: isReady ? ACCENT : '#fff', color: isReady ? '#fff' : ACCENT, border: `1px solid ${ACCENT}`, borderRadius: '8px', padding: '7px 12px', fontSize: '0.78rem', fontWeight: '700', flexShrink: 0 }}>
        {busy ? '...' : isReady ? buttonText : 'Progress'}
      </span>
    </button>
  );
};

const cardStyle = { background: '#fff', padding: '34px 26px', borderRadius: '24px', border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(0,0,0,0.06)', width: '100%', maxWidth: '460px', boxSizing: 'border-box', textAlign: 'center', margin: '0 auto' };
const spinnerStyle = { width: '44px', height: '44px', boxSizing: 'border-box', border: '5px solid #f1f5f9', borderTop: `5px solid ${ACCENT}`, borderRadius: '50%', margin: '0 auto 18px auto', animation: 'order-spin 1s linear infinite' };
const plainBtnStyle = { marginTop: '18px', width: '100%', padding: '12px', borderRadius: '12px', border: '1px solid #e2e8f0', background: '#f1f5f9', color: '#0f172a', fontWeight: '700', fontSize: '0.9rem', cursor: 'pointer' };
const bannerStyle = { display: 'flex', alignItems: 'center', gap: '12px', width: '100%', boxSizing: 'border-box', textAlign: 'left', background: '#F6F5FC', border: '1px solid #D9D5F0', borderRadius: '14px', padding: '11px 14px', marginBottom: '14px', cursor: 'pointer', fontFamily: 'inherit' };
