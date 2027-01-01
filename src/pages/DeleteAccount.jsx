import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { authFetch } from '../utils/apiClient';
import { clearAccountFromDevice } from '../utils/autosave';
import { useUserData } from '../context/UserDataContext';
import Login from './Login';

// --- 🗑️ DELETE ACCOUNT (/delete-account) ---
// Opens without signing in too: Google Play asks for a web link where account
// deletion is explained and can be started. What is said here must stay the
// same as in the Privacy Policy and in the backend (services/deleteAccount.js).

const API = import.meta.env.VITE_API_BASE_URL;
const WORD = 'DELETE';

// Google sign-in always comes back to the start page; App.jsx reads this and
// returns to this page.
const RETURN_KEY = 'infinity_return_to_delete_account';
const setReturn = (on) => {
  try { if (on) sessionStorage.setItem(RETURN_KEY, '1'); else sessionStorage.removeItem(RETURN_KEY); } catch { /* storage blocked: the student opens the page again */ }
};
// eslint-disable-next-line react-refresh/only-export-components
export function takeReturnToDeleteAccount() {
  try {
    const on = sessionStorage.getItem(RETURN_KEY) === '1';
    sessionStorage.removeItem(RETURN_KEY);
    return on;
  } catch { return false; }
}

export default function DeleteAccount({ session }) {
  const navigate = useNavigate();
  const { neux_balance: neux, is_admin: isAdmin } = useUserData();
  const [signingIn, setSigningIn] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleted, setDeleted] = useState(false);

  const goBack = () => { setReturn(false); navigate(session ? '/profile' : '/', { replace: true }); };

  const handleDelete = async (e) => {
    e.preventDefault();
    if (busy || typed.trim().toUpperCase() !== WORD) return;
    setBusy(true);
    setError('');
    try {
      const userId = session.user.id;
      const response = await authFetch(`${API}/api/account/delete`, { method: 'POST', body: JSON.stringify({ confirm: WORD }) });
      const data = await response.json();
      if (!data.success) throw new Error(data.error);
      setDeleted(true);
      clearAccountFromDevice(userId);
      await supabase.auth.signOut({ scope: 'local' });
    } catch (err) {
      console.error('Account deletion failed:', err);
      setError(err instanceof TypeError || !err.message ? 'We could not reach the server. Please check your internet and try again.' : err.message);
    } finally {
      setBusy(false);
    }
  };

  if (deleted) {
    return (
      <Page>
        <h1 style={title}>Your account has been deleted</h1>
        <p style={text}>Your data has been removed. Thank you for learning with NEUXENT.</p>
        <button type="button" style={plainBtn} onClick={() => navigate('/', { replace: true })}>Go to the sign-in page</button>
      </Page>
    );
  }

  if (!session && signingIn) return <Login />;

  return (
    <Page>
      <h1 style={title}>Delete your NEUXENT account</h1>
      <p style={text}>This is permanent and happens at once. It cannot be undone.</p>

      <h2 style={heading}>What is deleted</h2>
      <ul style={list}>
        <li>Your name, email and sign-in</li>
        <li>All your tests, answers, photos, scores and ranks</li>
        <li>Your BrainFeed sessions and saved questions</li>
        <li>Your NEUX balance and NEUX history</li>
      </ul>

      <h2 style={heading}>What is kept</h2>
      <p style={text}>
        Records of your payments (amount, date and payment ID) for 8 years, for tax and accounting. They are kept without your name, email or account.
        Payments that were not completed are removed within 30 days. Razorpay, our payment partner, keeps its own records.
      </p>

      {!session && (
        <div style={actions}>
          <button type="button" style={darkBtn} onClick={() => { setReturn(true); setSigningIn(true); }}>Sign in to delete your account</button>
          <button type="button" style={plainBtn} onClick={goBack}>Back</button>
        </div>
      )}

      {session && isAdmin && (
        <>
          <div style={warning}>Admin accounts cannot be deleted here.</div>
          <div style={actions}><button type="button" style={plainBtn} onClick={goBack}>Back</button></div>
        </>
      )}

      {session && !isAdmin && (
        <form onSubmit={handleDelete}>
          {neux !== 0 && (
            <div style={warning}>
              {neux === null ? 'Any NEUX you have left will be lost.' : `You have ${neux.toLocaleString('en-IN')} NEUX left. They will be lost.`} Unused NEUX are not refunded.
            </div>
          )}
          <p style={{ ...text, overflowWrap: 'anywhere' }}>Signed in as <b>{session.user.email}</b></p>
          <label htmlFor="delete-word" style={label}>Type {WORD} to confirm</label>
          <input id="delete-word" style={input} value={typed} onChange={e => setTyped(e.target.value)} disabled={busy}
            autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          {error && <div role="alert" style={errorBox}>{error}</div>}
          <div style={actions}>
            <button type="submit" style={{ ...redBtn, ...(typed.trim().toUpperCase() !== WORD || busy ? disabled : null) }} disabled={typed.trim().toUpperCase() !== WORD || busy}>
              {busy ? 'Deleting…' : 'Delete my account forever'}
            </button>
            <button type="button" style={plainBtn} onClick={goBack} disabled={busy}>Keep my account</button>
          </div>
        </form>
      )}
    </Page>
  );
}

const Page = ({ children }) => (
  <div style={page}>
    <main style={card}>{children}</main>
  </div>
);

const page = { minHeight: '100dvh', background: '#f8fafc', padding: '24px 16px', boxSizing: 'border-box', fontFamily: 'Inter, sans-serif' };
const card = { maxWidth: '560px', margin: '0 auto', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '20px', padding: '28px 24px', boxSizing: 'border-box' };
const title = { margin: '0 0 10px', color: '#0f172a', fontSize: '1.45rem', fontWeight: 900, lineHeight: 1.25 };
const heading = { margin: '20px 0 8px', color: '#0f172a', fontSize: '1rem', fontWeight: 800 };
const text = { margin: '0 0 12px', color: '#475569', fontSize: '0.92rem', lineHeight: 1.55 };
const list = { ...text, paddingLeft: '20px' };
const warning = { background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', borderRadius: '12px', padding: '12px 14px', fontSize: '0.9rem', fontWeight: 600, lineHeight: 1.5, margin: '18px 0' };
const errorBox = { background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: '12px', padding: '10px 14px', fontSize: '0.88rem', fontWeight: 600, marginTop: '12px' };
const label = { display: 'block', color: '#334155', fontSize: '0.88rem', fontWeight: 700, marginBottom: '6px' };
const input = { width: '100%', boxSizing: 'border-box', padding: '12px 14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '1rem' };
const actions = { display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '18px' };
const button = { borderRadius: '12px', padding: '12px 18px', fontSize: '0.92rem', fontWeight: 800, cursor: 'pointer', border: '1px solid transparent' };
const darkBtn = { ...button, background: '#0f172a', color: '#fff' };
const redBtn = { ...button, background: '#dc2626', color: '#fff' };
const plainBtn = { ...button, background: '#fff', color: '#334155', border: '1px solid #cbd5e1' };
const disabled = { opacity: 0.45, cursor: 'not-allowed' };
