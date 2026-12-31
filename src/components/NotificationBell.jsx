import React, { useState } from 'react';
import { useOrders } from '../context/OrdersContext';
import { orderNote, orderProgress } from '../utils/orders';

// --- 🔔 The bell in the header: finished tests and BrainFeed sessions ---
// Red dot = something finished that was not looked at yet. Opening the list
// takes the dot away; what was new stays marked while the list is open.
const headline = (o) => {
  const what = o.feature === 'ai_labs' ? 'test' : o.isMore ? '"Load More" batch' : 'BrainFeed session';
  if (o.status === 'building') return `Your ${what} is being built`;
  return o.status === 'ready' ? `Your ${what} is ready` : `Your ${what} could not be built`;
};
const when = (o) => new Date(o.finishedAt || o.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const NotificationBell = ({ isOpen, setIsOpen, onOpenOrder }) => {
  const { orders, markSeen } = useOrders();
  const [fresh, setFresh] = useState([]); // unseen when the list was opened
  const unseen = orders.filter(o => o.status !== 'building' && !o.seen).map(o => o.id);

  const toggle = () => {
    if (!isOpen) { setFresh(unseen); markSeen(unseen); }
    setIsOpen(!isOpen);
  };

  return (
    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
      <button type="button" onClick={toggle} aria-label={unseen.length ? `Notifications, ${unseen.length} new` : 'Notifications'} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '6px', display: 'flex', position: 'relative' }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#475569" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
        {unseen.length > 0 && <span data-testid="bell-dot" style={{ position: 'absolute', top: '4px', right: '5px', width: '9px', height: '9px', borderRadius: '50%', background: '#ef4444', border: '1.5px solid #fff' }} />}
      </button>

      {isOpen && (
        <div data-testid="bell-list" style={listStyle}>
          {orders.length === 0 && <p style={{ margin: 0, padding: '14px 16px', textAlign: 'center', fontSize: '0.82rem', fontWeight: '600', color: '#64748b' }}>No new notifications for now</p>}
          {orders.map(o => (
            <button key={o.id} type="button" disabled={o.status === 'failed'} onClick={() => { setIsOpen(false); onOpenOrder(o); }}
              style={{ ...rowStyle, background: fresh.includes(o.id) || unseen.includes(o.id) ? '#F6F5FC' : '#fff', cursor: o.status === 'failed' ? 'default' : 'pointer' }}>
              <span style={{ display: 'block', fontSize: '0.83rem', fontWeight: '800', color: o.status === 'failed' ? '#b91c1c' : '#0f172a' }}>{headline(o)}</span>
              <span style={{ display: 'block', fontSize: '0.77rem', fontWeight: '600', color: '#475569', marginTop: '2px', overflowWrap: 'anywhere' }}>{o.title}</span>
              {o.status === 'building' && <span style={noteStyle}>{orderProgress(o)}</span>}
              {o.status !== 'building' && orderNote(o) && <span style={noteStyle}>{orderNote(o)}</span>}
              <span style={{ display: 'block', fontSize: '0.7rem', color: '#94a3b8', fontWeight: '500', marginTop: '3px' }}>{when(o)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const listStyle = { position: 'absolute', top: '100%', right: '-40px', marginTop: '10px', width: 'min(330px, calc(100vw - 32px))', maxHeight: '60vh', overflowY: 'auto', background: '#fff', border: '1px solid #e2e8f0', boxShadow: '0 10px 25px rgba(0,0,0,0.08)', borderRadius: '12px', zIndex: 1000 };
const rowStyle = { display: 'block', width: '100%', textAlign: 'left', border: 'none', borderBottom: '1px solid #f1f5f9', padding: '11px 14px', fontFamily: 'inherit' };
const noteStyle = { display: 'block', fontSize: '0.75rem', color: '#64748b', fontWeight: '500', marginTop: '3px', lineHeight: '1.4' };

export default NotificationBell;
