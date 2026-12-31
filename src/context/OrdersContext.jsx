import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../utils/apiClient';
import { useUserData } from './UserDataContext';

// --- 🧾 ORDERS: tests and BrainFeed sessions the server is building ---
// The page only places an order; the server builds it, also when the app is
// closed (backend: services/orders/). This context asks for the progress every
// few seconds while something is being built, otherwise only when the app is
// opened or comes back to the front. AI Labs, BrainFeed and the bell read it.

const POLL_MS = 4000;
const API = import.meta.env.VITE_API_BASE_URL;
const OrdersContext = createContext(null);

export function OrdersProvider({ children }) {
  const { userId, updateNeuxBalance } = useUserData();
  const [state, setState] = useState({ userId: null, orders: [] });
  const orders = useMemo(() => (state.userId === userId ? state.orders : []), [state, userId]);
  const requestRef = useRef(0); // only the latest answer counts

  const refresh = useCallback(async () => {
    if (!userId) return;
    const request = ++requestRef.current;
    try {
      const response = await authFetch(`${API}/api/orders`, { method: 'GET' });
      const data = await response.json();
      if (request !== requestRef.current || !data.success) return;
      setState({ userId, orders: data.orders });
      updateNeuxBalance(data.neuxBalance);
    } catch (err) {
      console.warn('Could not read the orders (tried again later):', err);
    }
  }, [userId, updateNeuxBalance]);

  const isBuilding = orders.some(o => o.status === 'building');
  useEffect(() => {
    if (!userId) return;
    const first = setTimeout(refresh, 0);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(first); document.removeEventListener('visibilitychange', onVisible); };
  }, [userId, refresh]);
  useEffect(() => {
    if (!isBuilding) return;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [isBuilding, refresh]);

  // Places an order. keyField is the field that names it for the server
  // (clientKey / sessionId). When no answer came back, the same order sent
  // again carries the same name, so it is never built or charged twice.
  // Returns the server's answer; throws when the server cannot be reached.
  const unansweredRef = useRef(new Map());
  const placeOrder = useCallback(async (path, payload, keyField) => {
    const body = { ...payload };
    const signature = path + JSON.stringify(payload);
    if (keyField) {
      body[keyField] = unansweredRef.current.get(signature) || crypto.randomUUID();
      unansweredRef.current.set(signature, body[keyField]);
    }
    const response = await authFetch(`${API}${path}`, { method: 'POST', body: JSON.stringify(body) });
    const data = await response.json();
    unansweredRef.current.delete(signature);
    updateNeuxBalance(data.success ? data.neuxBalance : data.available);
    if (data.success) {
      requestRef.current++; // an answer still on its way does not know this order yet
      setState(prev => ({ userId, orders: [data.order, ...(prev.userId === userId ? prev.orders : []).filter(o => o.id !== data.order.id)] }));
    }
    return data;
  }, [userId, updateNeuxBalance]);

  const markSeen = useCallback((ids) => {
    const unseen = orders.filter(o => ids.includes(o.id) && !o.seen && o.status !== 'building').map(o => o.id);
    if (!unseen.length) return;
    requestRef.current++;
    setState(prev => ({ ...prev, orders: prev.orders.map(o => (unseen.includes(o.id) ? { ...o, seen: true } : o)) }));
    authFetch(`${API}/api/orders/seen`, { method: 'POST', body: JSON.stringify({ ids: unseen }) })
      .catch(err => console.warn('Could not mark the notification as read:', err));
  }, [orders]);

  const value = useMemo(() => ({ orders, refresh, placeOrder, markSeen }), [orders, refresh, placeOrder, markSeen]);
  return <OrdersContext.Provider value={value}>{children}</OrdersContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useOrders() {
  const context = useContext(OrdersContext);
  if (!context) throw new Error('useOrders() must be used inside an <OrdersProvider>.');
  return context;
}
