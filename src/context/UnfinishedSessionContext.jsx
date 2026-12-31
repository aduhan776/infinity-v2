import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../utils/apiClient';
import { useUserData } from './UserDataContext';

// --- ▶️ THE BRAINFEED SESSION TO GO ON WITH ---
// The server knows which session a student has left in the middle
// (backend: routes/brainfeed.js). It is asked for as soon as the app opens and
// whenever the app comes back to the front, so that BrainFeed has the answer
// ready and can ask "Resume your session?" at once, not later in the form.
//
// unfinished: undefined = not known yet, null = none,
//             { id, exam, subjectSection, subject, total, answered }

const API = import.meta.env.VITE_API_BASE_URL;
const UnfinishedSessionContext = createContext(null);

// The session this tab is in the middle of ("<session id>|<question>"), so that
// a reload opens it again. Set and removed by the BrainFeed page.
// eslint-disable-next-line react-refresh/only-export-components
export const TAB_SESSION_KEY = 'infinity_brainfeed_tab_session';

export function UnfinishedSessionProvider({ children }) {
  const { userId } = useUserData();
  const [state, setState] = useState({ userId: null, session: undefined });
  const unfinished = state.userId === userId ? state.session : undefined;
  const requestRef = useRef(0); // only the latest answer counts

  const setUnfinished = useCallback((session) => {
    requestRef.current++;
    setState({ userId, session });
  }, [userId]);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const request = ++requestRef.current;
    let session = null; // no answer from the server: nobody is kept waiting
    try {
      const response = await authFetch(`${API}/api/brainfeed/unfinished`, { method: 'GET', signal: AbortSignal.timeout(5000) });
      const data = await response.json();
      if (data.success) session = data.session;
    } catch (err) {
      console.warn('Could not look for an unfinished session:', err);
    }
    if (request === requestRef.current) setState({ userId, session });
  }, [userId]);

  // The app was loaded on another page: that was no reload of the session.
  useEffect(() => {
    if (/brainfeed/i.test(window.location.pathname)) return;
    try { sessionStorage.removeItem(TAB_SESSION_KEY); } catch { /* storage blocked */ }
  }, []);

  useEffect(() => {
    if (!userId) return;
    const first = setTimeout(refresh, 0);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(first); document.removeEventListener('visibilitychange', onVisible); };
  }, [userId, refresh]);

  // "Start Fresh": the server forgets it as the one to go on with. The session
  // and its answers stay under Past Sessions.
  const dismissUnfinished = useCallback(() => {
    setUnfinished(null);
    authFetch(`${API}/api/brainfeed/unfinished/dismiss`, { method: 'POST' })
      .catch(err => console.warn('Could not dismiss the unfinished session:', err));
  }, [setUnfinished]);

  const value = useMemo(() => ({ unfinished, setUnfinished, dismissUnfinished }), [unfinished, setUnfinished, dismissUnfinished]);
  return <UnfinishedSessionContext.Provider value={value}>{children}</UnfinishedSessionContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUnfinishedSession() {
  const context = useContext(UnfinishedSessionContext);
  if (!context) throw new Error('useUnfinishedSession() must be used inside an <UnfinishedSessionProvider>.');
  return context;
}
