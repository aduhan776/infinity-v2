import React, { useState, useEffect, useRef } from 'react'; 
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import BrainFeed from './pages/BrainFeed';
import Dashboard from './pages/Dashboard';
import TestSeries from './pages/TestSeries';
import AiTests from './pages/AiTests'; 
import Profile from './pages/Profile';
import Library from './pages/Library'; 
import TestPortal from './pages/TestPortal'; 
import AnalysisPortal from './pages/AnalysisPortal';
import Statistics from './pages/Statistics';
import CustomBuilder from './pages/CustomBuilder';
import Login from './pages/Login'; 
import MobileUpload from './pages/MobileUpload';
import Recharge from './pages/Recharge';
import PoolImport from './pages/PoolImport';
import DeleteAccount, { takeReturnToDeleteAccount } from './pages/DeleteAccount';
import './App.css';
import { supabase } from './supabaseClient'; 
import { deriveUsernameFromEmail } from './utils/authHelpers';
import { UserDataProvider, useUserData } from './context/UserDataContext';
import { OrdersProvider } from './context/OrdersContext';
import { UnfinishedSessionProvider } from './context/UnfinishedSessionContext';
import { removeOldDeviceCopies } from './utils/autosave';
import NotificationBell from './components/NotificationBell';
import RollingTitle from './components/RollingTitle';
import useBackClose from './hooks/useBackClose';
import TestRouteGate from './components/TestRouteGate';
import { grantTestTicket, revokeTestTicket } from './utils/testTicket';

function AppShell() {
  // --- 🛰️ GLOBAL AUTH STATES ---
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [showSplash, setShowSplash] = useState(true);
  const [splashZooming, setSplashZooming] = useState(false);

  // --- 🌐 SHARED USER DATA (fetched once, reused by every screen) ---
  // 🛡️ The global admin flag comes straight from here now — the old useAdmin
  // hook ran its own `profiles.select('is_admin')` query for this same value.
  const { full_name: sharedFullName, is_admin: sharedIsAdmin } = useUserData();
  const isAdmin = session?.user ? sharedIsAdmin === true : false; // Live system role state

  // --- 🧭 ROUTING: activeTab is now derived from the URL instead of being
  // its own disconnected state. setActiveTab(x) below is kept as a thin
  // wrapper around navigate('/x') so every existing call site inside this
  // file keeps working unchanged — only its implementation moved. ---
  const navigate = useNavigate();
  const location = useLocation();
  const activeTab = location.pathname === '/' ? 'dashboard' : location.pathname.slice(1);
  // The page that is open already is not opened once more on top of itself (Back
  // would need one press for each time): it goes to its top, and BrainFeed, Test
  // Series and AI Labs to their first screen (goToStart grows, the page does the rest).
  const [goToStart, setGoToStart] = useState(0);
  const setActiveTab = (tab, options) => {
    setShowNotifications(false);
    if (tab !== activeTab) return navigate('/' + tab, options);
    setGoToStart(n => n + 1);
    if (contentRef.current) contentRef.current.scrollTop = 0;
  };
  const openTestSeries = () => {
    setTestSeriesFolder(null);
    setActiveTab('tests');
  };
  const pageTitle = (ADMIN_PAGES.includes(activeTab) && !isAdmin ? null : PAGE_TITLES[activeTab.toLowerCase()]) ?? PAGE_TITLES.dashboard;

  // Every page opens at its top, not where the page before it was scrolled to.
  const contentRef = useRef(null);
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [location.pathname]);

  // --- CORE SYSTEM APPLICATION STATES ---
  // 🧭 isTestActive is now derived from the URL, not separate state — a
  // reload landing directly on /test-portal/:id needs this to be true
  // immediately (before any handler runs), otherwise sidebar/header briefly
  // flash on top of the test screen.
  const isTestActive = location.pathname.startsWith('/test-portal/');
  // 🧭 FIX: Analysis Portal's URL now carries :attemptId
  // (/analysis-portal/xyz), so exact string equality against activeTab
  // ('analysis-portal') no longer matches — it needs the same
  // startsWith pattern as isTestActive above.
  const isAnalysisPortalActive = location.pathname.startsWith('/analysis-portal');
  const setIsTestActive = () => {}; // kept as a no-op so existing call sites below don't need touching
  const [currentTestData, setCurrentTestData] = useState(null);
  const [testResults, setTestResults] = useState(null);

  const [sharedTestInvite, setSharedTestInvite] = useState(null); 
  const [testSeriesFolder, setTestSeriesFolder] = useState(null);
  
  // --- LIVE IN-APP WINDOW NOTIFICATION DROPDOWN STATE ---
  const [showNotifications, setShowNotifications] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);

  // --- REACTIVE HEADER PROFILE ---
  // Derived straight from the shared user data context (fetched once per
  // authenticated user) instead of this file running its own `profiles` read
  // on every tab change and every window focus. Fallback order is unchanged:
  // profile name -> auth metadata name -> email prefix -> "Student".
  const headerUser = {
    name: session?.user
      ? (sharedFullName || session.user.user_metadata?.full_name || session.user.email.split('@')[0])
      : "Student"
  };

  // --- 📱 MOBILE RESPONSIVE STATES ---
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // --- 🔙 BACK PRESS CLOSES THE TOPMOST SHELL OVERLAY ---
  // Gated on the exam/analysis screens so nothing new can activate there —
  // those screens keep their own untouched history guards.
  useBackClose(showNotifications && !isTestActive && !isAnalysisPortalActive, () => setShowNotifications(false));
  useBackClose(showLogoutModal && !isTestActive && !isAnalysisPortalActive, () => setShowLogoutModal(false));
  useBackClose(mobileSidebarOpen && !isTestActive && !isAnalysisPortalActive, () => setMobileSidebarOpen(false));

  // --- 🔧 GOOGLE SIGN-IN USERNAME FIXER ---
  // Google sign-ins can't derive a username from email at signup time (control
  // passes to Google before we ever see the email), so the backend trigger
  // falls back to `user_xxxxx` (first 5 chars of the UUID). This brings those
  // accounts in line with the email-prefix rule used everywhere else, the
  // first time such a user logs back in. Runs quietly in the background —
  // never blocks login, never shows errors to the user.
  const fixFallbackUsername = async (user) => {
    try {
      if (!user?.email) return;

      const { data: profile, error: fetchError } = await supabase
        .from('profiles')
        .select('username')
        .eq('id', user.id)
        .single();

      if (fetchError || !profile) return;
      if (!profile.username || !profile.username.startsWith('user_')) return;

      const MAX_ATTEMPTS = 3;
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const candidateUsername = deriveUsernameFromEmail(user.email);
        const { error: updateError } = await supabase
          .from('profiles')
          .update({ username: candidateUsername })
          .eq('id', user.id);

        if (!updateError) break; // success, stop retrying
        // 23505 = unique_violation — another profile already has this
        // exact random suffix, so loop again with a fresh suffix.
        if (updateError.code !== '23505') break; // some other error, don't retry
      }
    } catch (err) {
      console.error('Fallback username fix skipped (non-blocking):', err);
    }
  };

  // --- 🔄 SUPABASE AUTH LIFECYCLE LISTENER ---
  useEffect(() => {
    // 🧭 REWORKED — the old version treated "timed out / network hiccup"
    // exactly the same as "server said this token is invalid": both cases
    // called setSession(null), which instantly booted the user to the
    // Login screen. That's wrong for a timeout — a slow response means "we
    // don't know yet", not "this session is bad". A student on a fresh
    // page load with a slightly slow connection could get logged out of a
    // perfectly valid session just because the check didn't finish inside
    // the old 8s window (this was actually observed happening).
    //
    // Fixed behaviour:
    //  - Each Supabase call gets its own timeout (was one shared 8s wrapper
    //    around getSession() AND getUser() combined), so a slow step is
    //    named in its own warning instead of a single opaque "timed out".
    //  - A timeout/network error no longer logs the user out immediately.
    //    It retries once (after a short pause) before giving up.
    //  - Only an ACTUAL "invalid token" response from Supabase (getUser()
    //    resolving with an error, not a timeout) — or both attempts here
    //    exhausting their retries — clears the session. A session that
    //    still hasn't been confirmed bad is left alone rather than
    //    assumed bad, so a slow network never signs a valid user out.
    const withTimeout = (promise, ms, label) => {
      return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => {
          console.warn(`[auth] ${label} did not respond within ${ms}ms`);
          reject(new Error(`${label} timed out`));
        }, ms))
      ]);
    };

    // One retry, after a short pause, before we treat a call as failed.
    // Covers a single slow/dropped request without doubling every check's
    // worst-case latency by much (2.5s attempt + 1s pause + 2.5s retry ≈ 6s
    // worst case, vs the old flat single-shot 8s that had no way to recover
    // from a single bad round-trip).
    const withRetry = async (fn, label, ms = 2500) => {
      try {
        return await withTimeout(fn(), ms, label);
      } catch (err) {
        console.warn(`[auth] ${label} failed once (${err.message}), retrying in 1s...`);
        await new Promise((r) => setTimeout(r, 1000));
        return await withTimeout(fn(), ms, `${label} (retry)`);
      }
    };

    const validateActiveSession = async () => {
      try {
        const { data: { session: currentSession } } = await withRetry(
          () => supabase.auth.getSession(), 'getSession'
        );

        if (currentSession) {
          try {
            const { error } = await withRetry(() => supabase.auth.getUser(), 'getUser');
            if (error) {
              // A real answer from Supabase saying this token is invalid —
              // this is the one case that should actually log the user out.
              console.error("Token confirmed invalid by server — signing out:", error);
              await supabase.auth.signOut();
              setSession(null);
            } else {
              setSession(currentSession);
            }
          } catch (verifyErr) {
            // Both attempts at getUser() timed out/failed — we still never
            // got an actual "invalid" answer from the server, so we do NOT
            // sign the user out. Keep the session we already have (it was
            // valid enough to be sitting in localStorage) and let the next
            // check (next focus, or the periodic retry below) sort it out.
            console.warn("Could not verify token after retry (keeping existing session, not logging out):", verifyErr);
            setSession(currentSession);
          }
        } else {
          setSession(null);
        }
      } catch (err) {
        // getSession() itself failed even after a retry — this is normally
        // just reading localStorage, so this is a genuinely unusual case.
        // Still: a failed CHECK is not the same as a CONFIRMED bad session,
        // so we don't force a logout here either.
        console.error("Session validation failed after retry — leaving current auth state as-is:", err);
      } finally {
        setAuthLoading(false);
      }
    };

    validateActiveSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, currentSession) => {
      try {
        if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') {
          try {
            const { data: { user }, error } = await withRetry(() => supabase.auth.getUser(), 'getUser (auth event)');
            if (error) {
              console.error("Token confirmed invalid by server on auth event — signing out:", error);
              await supabase.auth.signOut();
              setSession(null);
              return;
            }
            if (event === 'SIGNED_IN' && user) {
              fixFallbackUsername(user); // fire-and-forget, non-blocking
            }
          } catch (verifyErr) {
            // Same reasoning as above — a timeout here isn't a confirmed
            // invalid token, so don't sign out over it.
            console.warn("Could not verify token after retry on auth event (not logging out):", verifyErr);
          }
        }
        setSession(currentSession);
      } catch (err) {
        console.error("Auth state change handling failed:", err);
      } finally {
        setAuthLoading(false);
      }
    });

    window.addEventListener('focus', validateActiveSession);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('focus', validateActiveSession);
    };
  }, []);

  const handleSignOutAction = async () => {
    await supabase.auth.signOut();
    setActiveTab('dashboard');
    setShowLogoutModal(false);
  };

  // --- DEEP LINK URL HANDLER ---
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedAttemptId = params.get('attemptId');
    const sharedTestId = params.get('testId');
    removeOldDeviceCopies();
    if (sharedAttemptId) {
      // AnalysisPortal loads the attempt by its id.
      navigate('/analysis-portal/' + encodeURIComponent(sharedAttemptId), { replace: true });
    } 
    else if (sharedTestId) {
      setSharedTestInvite({ id: sharedTestId, title: "Shared Mock Test" });
      window.history.replaceState({}, document.title, "/");
    }
  }, []);

  // Signed in from the "Delete account" page: back to it.
  useEffect(() => {
    if (session && takeReturnToDeleteAccount()) navigate('/delete-account', { replace: true });
  }, [session, navigate]);

  const startTestHandler = (test) => {
    grantTestTicket();
    setCurrentTestData(test);
    setIsTestActive(true);
    setTestResults(null);
    navigate('/test-portal/' + encodeURIComponent(test?.id ?? ('test_' + Date.now())));
  };

  const handleResumeTest = (savedSnapshot) => {
    grantTestTicket();
    setCurrentTestData(savedSnapshot); 
    setIsTestActive(true);
    setTestResults(null);
    navigate('/test-portal/' + encodeURIComponent(savedSnapshot?.id ?? ('test_' + Date.now())));
  };

  const handleViewAnalysis = (oldReport) => {
    setTestResults(oldReport);
    setIsTestActive(false);
    // 🧭 FIX: Analysis Portal now carries its identity in the URL
    // (attemptId) so a reload can resolve its own data instead of relying
    // on in-memory testResults (which used to fall back to rendering
    // Dashboard's content inside the sidebar-less Analysis Portal shell).
    // push, not replace: this is opened from the Library or a test series, and
    // Back must lead back there. (A finished test goes through
    // finishTestHandler, which does replace the test screen.)
    const attemptId = oldReport?.attemptId || oldReport?.id || ('attempt_' + Date.now());
    navigate('/analysis-portal/' + encodeURIComponent(attemptId));
  };

  // The arrow on the analysis page does what Back does. Opened by a link there is
  // no page before it in the app, so it leads to the Dashboard.
  const leaveAnalysis = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate('/dashboard', { replace: true });
  };

  const finishTestHandler = (finalReport) => {
    revokeTestTicket();
    setIsTestActive(false);
    if (finalReport) {
      setTestResults(finalReport);
      const attemptId = finalReport?.attemptId || finalReport?.id || ('attempt_' + Date.now());
      navigate('/analysis-portal/' + encodeURIComponent(attemptId), { replace: true });
    } else {
      setActiveTab('dashboard', { replace: true });
    }
  };

  const getNameInitials = (nameString) => {
    if (!nameString || nameString === "Student") return "ST";
    const blocks = nameString.trim().split(' ');
    if (blocks.length >= 2) {
      return (blocks[0][0] + blocks[1][0]).toUpperCase();
    }
    return blocks[0].substring(0, 2).toUpperCase();
  };

  // Once the auth check finishes, trigger the zoom-in transition, then
  // remove the splash overlay after the animation finishes playing.
  useEffect(() => {
    if (!authLoading && showSplash) {
      setSplashZooming(true);
      const t = setTimeout(() => setShowSplash(false), 650);
      return () => clearTimeout(t);
    }
  }, [authLoading, showSplash]);

  // 📱 The QR upload page is opened on a phone that is NOT signed in — the
  // token in the link is its only authorisation. It therefore has to render
  // ahead of both the splash screen and the login gate below, which would
  // otherwise swallow it.
  if (location.pathname.startsWith('/m-upload')) {
    return <MobileUpload />;
  }

  if (showSplash) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#f8fafc', fontFamily: 'Inter, sans-serif' }}>
        <svg
          className={splashZooming ? 'neuxent-splash-logo zooming' : 'neuxent-splash-logo pulsing'}
          viewBox="0 0 100 100" width="90" height="90" style={{ marginBottom: '15px' }}
        >
          <circle cx="50" cy="50" r="42" stroke="black" strokeWidth="6" fill="white" />
          <circle cx="50" cy="50" r="28" stroke="black" strokeWidth="6" fill="white" />
          <circle cx="50" cy="50" r="14" stroke="black" strokeWidth="6" fill="white" />
        </svg>
        {!splashZooming && (
          <>
            <h3 style={{ color: '#1e293b', fontWeight: '900', fontSize: '1.3rem' }}>Loading NEUXENT...</h3>
            <p style={{ color: '#64748b', fontSize: '0.85rem', marginTop: '5px', fontWeight: '500' }}>Please wait a moment</p>
          </>
        )}
      </div>
    );
  }

  // Also for visitors who are not signed in (the web link for Google Play).
  if (location.pathname === '/delete-account') {
    return <DeleteAccount session={session} />;
  }

  if (!session) {
    return <Login />;
  }

  return (
    <div className="app-container" style={{ background: '#ffffff' }}>
      <style>{`
        :root {
          --primary: #000000 !important;
          --bg-dark: #ffffff !important;
          --bg-light: #ffffff !important;
        }
        /* The app is exactly as tall as the visible screen and never moves; only
           .content-view scrolls. 100vh is wrong for this: on a phone it is the
           height without the address bar, so the whole app could be pushed up
           and its top bar was gone. */
        .app-container {
          position: fixed;
          inset: 0;
          width: auto !important;
          height: auto !important;
          overflow: hidden !important;
          overflow: clip !important;
          background-color: #ffffff !important;
        }
        .sidebar {
          background-color: #ffffff !important;
          border-right: 1px solid #e2e8f0 !important;
          padding: 24px 16px !important;
          width: 260px !important;
        }
        .logo h1 {
          color: #000000 !important;
          font-weight: 900 !important;
          letter-spacing: -0.8px !important;
        }
        .logo span {
          color: #000000 !important;
        }
        .menu {
          gap: 4px !important;
          margin-top: 15px !important;
        }
        .menu button {
          color: #475569 !important;
          font-weight: 500 !important;
          font-size: 0.92rem !important;
          padding: 10px 14px !important;
          border-radius: 8px !important;
          display: flex !important;
          align-items: center !important;
          gap: 12px !important;
          transition: all 0.15s ease !important;
          background: none !important;
        }
        .menu button svg {
          stroke: #475569 !important;
          transition: all 0.15s ease !important;
        }
        .menu button:hover {
          background-color: #f1f5f9 !important;
          color: #000000 !important;
        }
        .menu button:hover svg {
          stroke: #000000 !important;
        }
        .menu button.active {
          background-color: #000000 !important;
          color: #ffffff !important;
          font-weight: 600 !important;
        }
        .menu button.active svg {
          stroke: #ffffff !important;
        }
        .main-content {
          min-height: 0;
          overflow: hidden;
          overflow: clip;
          background-color: #ffffff !important;
        }
        /* The bar on top of every page. It reaches over the side padding of
           .main-content, from edge to edge. Pages that fill the screen count
           with its 48px (Dashboard, BrainFeed, AiTests). */
        .top-bar {
          height: 48px !important;
          flex: none !important;
          margin: 0 -20px !important;
          position: relative;
          z-index: 30;
          background-color: #ffffff !important;
          border-bottom: 1px solid #e2e8f0 !important;
          padding: 0 24px 0 32px !important;
        }
        .top-bar-title {
          flex: 1;
          min-width: 0;
          margin: 0;
          overflow: hidden;
          font-family: 'Unbounded', 'Inter', sans-serif;
          font-weight: 600;
          font-size: 21px;
          line-height: 30px;
          color: #0f172a;
        }
        .top-bar-title-letters {
          display: flex;
          height: 30px;
          white-space: pre;
          -webkit-mask: linear-gradient(transparent, #000 22%, #000 78%, transparent);
          mask: linear-gradient(transparent, #000 22%, #000 78%, transparent);
        }
        .content-view {
          padding: 12px 32px 32px !important;
          background-color: #ffffff !important;
        }

        /* 📱 MOBILE LAYOUT — desktop rules above stay untouched */
        @media (max-width: 768px) {
          .sidebar {
            position: fixed !important;
            top: 0 !important;
            left: 0 !important;
            height: 100% !important;
            z-index: 2000 !important;
            transform: translateX(-100%);
            transition: transform 0.25s ease !important;
          }
          .sidebar.mobile-open {
            transform: translateX(0);
            box-shadow: 8px 0 24px rgba(0,0,0,0.15) !important;
          }
          .top-bar {
            padding: 0 12px 0 6px !important;
          }
          .top-bar-title {
            font-size: 17px;
            margin-left: 4px;
          }
          .content-view {
            padding: 8px 16px 84px !important;
            min-width: 0 !important;
            max-width: 100vw !important;
            overflow-x: hidden !important;
          }
          /* the analysis page goes from edge to edge and has no tab bar below it */
          .content-view.analysis-view {
            padding: 0 !important;
            background-color: #f8fafc !important;
          }
          .main-content {
            padding-bottom: 0 !important;
            min-width: 0 !important;
            max-width: 100vw !important;
          }
          .app-container {
            min-width: 0 !important;
            max-width: 100vw !important;
          }
          .bottom-tab-bar {
            display: flex !important;
          }
        }
        @media (min-width: 769px) {
          .bottom-tab-bar {
            display: none !important;
          }
        }

        .mobile-sidebar-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(15, 23, 42, 0.45);
          z-index: 1999;
        }

        .bottom-tab-bar {
          /* 🔒 LOCKED — this bar's size/position must never depend on any
             page's own CSS. Every page (TestSeries, AiTests, etc.) injects
             its own <style> block that can target shared classnames like
             .content-view or .main-content, and those page-scoped overrides
             have in the past leaked into this bar's layout indirectly. Every
             geometry property here carries !important so no page-level rule,
             regardless of specificity or load order, can move, resize, or
             hide this bar. Only App.jsx should ever edit these lines. */
          position: fixed !important;
          bottom: 0 !important;
          left: 0 !important;
          right: 0 !important;
          top: auto !important;
          width: 100% !important;
          height: 60px !important;
          max-height: 60px !important;
          min-height: 60px !important;
          margin: 0 !important;
          transform: none !important;
          background: #ffffff !important;
          border-top: 1px solid #e2e8f0 !important;
          z-index: 999999 !important;
          align-items: center !important;
          justify-content: space-around !important;
          padding-top: 0 !important;
          padding-left: 0 !important;
          padding-right: 0 !important;
          padding-bottom: env(safe-area-inset-bottom) !important;
          box-sizing: border-box !important;
        }
        .bottom-tab-bar button {
          background: none;
          border: none;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 3px;
          color: #94a3b8;
          font-size: 0.62rem;
          font-weight: 600;
          cursor: pointer;
          flex: 1;
          padding: 6px 0;
        }
        .bottom-tab-bar button svg {
          stroke: #94a3b8;
        }
        .bottom-tab-bar button.active {
          color: #000000;
        }
        .bottom-tab-bar button.active svg {
          stroke: #000000;
        }
      `}</style>

      {/* 🎁 IN-APP TEST INVITATION MODAL */}
      {sharedTestInvite && (
        <div style={modalOverlay}>
          <div style={inviteModal}>
            <h2 style={{color: '#000000', margin: '0 0 10px 0'}}>🎁 Test Invitation!</h2>
            <p style={{fontWeight: '600', color: '#475569', fontSize: '0.9rem'}}>A friend has shared a mock test with you.</p>
            <div style={inviteCard}>
               <div style={{fontSize: '0.75rem', color: '#94a3b8', fontWeight: '700'}}>TEST TITLE</div>
               <div style={{fontWeight: '800', color: '#000', marginTop: '4px'}}>{sharedTestInvite.title}</div>
            </div>
            <div style={{display: 'flex', gap: '10px', marginTop: '20px'}}>
              <button style={cancelBtn} onClick={() => setSharedTestInvite(null)}>Maybe Later</button>
              <button style={confirmBtn} onClick={() => {
                startTestHandler({ ...sharedTestInvite, time: 180, questions: 100 });
                setSharedTestInvite(null);
              }}>Start Test Now 🚀</button>
            </div>
          </div>
        </div>
      )}

      {/* 🛑 IN-APP SESSION SIGNOUT CONFIRMATION MODAL */}
      {showLogoutModal && (
        <div style={modalOverlay}>
          <div style={inviteModal}>
            <h2 style={{color: '#000000', margin: '0 0 10px 0'}}>Sign out?</h2>
            <p style={{fontWeight: '600', color: '#475569', fontSize: '0.9rem'}}>Do you want to sign out of your account?</p>
            <div style={{display: 'flex', gap: '10px', marginTop: '25px'}}>
              <button style={cancelBtn} onClick={() => setShowLogoutModal(false)}>Cancel</button>
              <button style={confirmBtn} onClick={handleSignOutAction}>Sign Out</button>
            </div>
          </div>
        </div>
      )}

      {isMobile && mobileSidebarOpen && !isTestActive && !isAnalysisPortalActive && (
        <div className="mobile-sidebar-backdrop" onClick={() => setMobileSidebarOpen(false)} />
      )}

      {!isTestActive && !isAnalysisPortalActive && (
        <aside className={`sidebar ${isMobile && mobileSidebarOpen ? 'mobile-open' : ''}`} style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="logo" style={{ display: 'flex', alignItems: 'center', gap: '10px', paddingLeft: '8px', marginBottom: '24px' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000000" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <circle cx="12" cy="12" r="6"/>
              <circle cx="12" cy="12" r="2"/>
            </svg>
            <h1 style={{ margin: 0, fontSize: '1.35rem' }}>NEUXENT<span>.</span></h1>
          </div>
          
          <nav className="menu" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            {/* 📱 On mobile these 4 live in the bottom tab bar instead — hidden here to avoid duplication. Desktop unaffected. */}
            {!isMobile && (
              <>
                <button className={activeTab === 'dashboard' ? 'active' : ''} onClick={() => setActiveTab('dashboard')}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="7" height="7"/>
                    <rect x="14" y="3" width="7" height="7"/>
                    <rect x="14" y="14" width="7" height="7"/>
                    <rect x="3" y="14" width="7" height="7"/>
                  </svg>
                  Dashboard
                </button>
                <button className={activeTab === 'BrainFeed' ? 'active' : ''} onClick={() => setActiveTab('BrainFeed')}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"/><path d="M12 6v12"/><path d="M6 12h12"/></svg>
                  BrainFeed
                </button>
                <button className={activeTab === 'aitests' ? 'active' : ''} onClick={() => setActiveTab('aitests')}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M10 2h4M12 2v7M5 21h14M5 21l6-12h2l6 12M7 17h10"/>
                  </svg>
                  AI Labs
                </button>
                <button className={activeTab === 'tests' ? 'active' : ''} onClick={openTestSeries}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
                  Test Series
                </button>
              </>
            )}
            <button className={activeTab === 'library' ? 'active' : ''} onClick={() => { setActiveTab('library'); setMobileSidebarOpen(false); }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
              Library
            </button>
            <button className={activeTab === 'statistics' ? 'active' : ''} onClick={() => { setActiveTab('statistics'); setMobileSidebarOpen(false); }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
              Statistics
            </button>
            <button className={activeTab === 'recharge' ? 'active' : ''} onClick={() => { setActiveTab('recharge'); setMobileSidebarOpen(false); }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
              Recharge NEUX
            </button>
            
            {/* 🛡️ SECURITY INTERFACE: Custom Builder Tab hidden from normal students */}
            {isAdmin && (
              <button className={activeTab === 'custom-builder' ? 'active' : ''} onClick={() => { setActiveTab('custom-builder'); setMobileSidebarOpen(false); }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
                </svg>
                Custom Builder
              </button>
            )}
            {isAdmin && (
              <button className={activeTab === 'pool-import' ? 'active' : ''} onClick={() => { setActiveTab('pool-import'); setMobileSidebarOpen(false); }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>
                </svg>
                Pool Import
              </button>
            )}
            
            <button onClick={() => setShowLogoutModal(true)} style={{ color: '#64748b', padding: '10px 14px', marginTop: '12px' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
              Log Out
            </button>

            <div style={upgradeSectionCard}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '700', fontSize: '0.82rem', color: '#0f172a' }}>
                <span style={{ color: '#f59e0b' }}>💎</span> Need more NEUX?
              </div>
              <p style={{ fontSize: '0.72rem', color: '#64748b', margin: '6px 0 12px 0', lineHeight: '1.4', fontWeight: '500' }}>
                Packs from ₹49 with up to 10% bonus. NEUX never expire.
              </p>
              <button type="button" style={upgradeCardActionBtn} onClick={() => { setActiveTab('recharge'); setMobileSidebarOpen(false); }}>
                Recharge NEUX
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
              </button>
            </div>

            <div style={helpLinkActionRow}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
              Help & Support
            </div>
          </nav>
        </aside>
      )}

      <main className="main-content" style={{ padding: (isTestActive || isAnalysisPortalActive) ? '0' : '0 20px 20px', ...(isAnalysisPortalActive ? { minWidth: 0 } : {}) }}>
        {!isTestActive && !isAnalysisPortalActive && (
          <header className="top-bar">
            {isMobile && (
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                style={{ ...utilityHeaderIconButton, width: '44px', height: '44px', flexShrink: 0 }}
                aria-label="Menu"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
                </svg>
              </button>
            )}

            <RollingTitle text={pageTitle} />

            <div className="top-bar-actions" style={{ gap: isMobile ? '8px' : '20px', flexShrink: 0, display: 'flex', alignItems: 'center' }}>
              <NotificationBell
                isOpen={showNotifications}
                setIsOpen={setShowNotifications}
                onOpenOrder={(order) => navigate(order.feature === 'ai_labs' ? '/aitests' : '/BrainFeed', { state: { orderId: order.id } })}
              />

              <div className={`user-profile-btn ${activeTab === 'profile' ? 'active-profile' : ''}`} onClick={() => setActiveTab('profile')} style={cleanHeaderProfileContainerNoAvatar}>
                <div style={initialsProfileCapsuleCircular}>
                  {getNameInitials(headerUser.name)}
                </div>
                {!isMobile && (
                  <div className="profile-info" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                    <span className="user-name" style={{ fontSize: '0.88rem', fontWeight: '600', color: '#0f172a' }}>{headerUser.name}</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="2.5"><polyline points="6 9 12 15 18 9"/></svg>
                  </div>
                )}
              </div>
            </div>
          </header>
        )}

        <section ref={contentRef} className={`content-view${isAnalysisPortalActive ? ' analysis-view' : ''}`} style={{ height: (isTestActive || isAnalysisPortalActive) ? '100%' : 'auto' }}>
          <Routes>
            <Route path="/" element={
              <Dashboard setActiveTab={setActiveTab} setTestSeriesFolder={setTestSeriesFolder} onStartTest={startTestHandler} />
            } />
            <Route path="/dashboard" element={
              <Dashboard setActiveTab={setActiveTab} setTestSeriesFolder={setTestSeriesFolder} onStartTest={startTestHandler} />
            } />
            <Route path="/statistics" element={<Statistics />} />
            <Route path="/BrainFeed" element={<BrainFeed goToStart={goToStart} />} />
            <Route path="/aitests" element={<AiTests goToStart={goToStart} onStartTest={startTestHandler} />} />
            <Route path="/tests" element={
              <TestSeries
                goToStart={goToStart}
                onStartTest={startTestHandler}
                selectedFolder={testSeriesFolder}
                setSelectedFolder={setTestSeriesFolder}
                onViewAnalysis={handleViewAnalysis}
                session={session}
              />
            } />
            <Route path="/library" element={
              <Library onResumeTest={handleResumeTest} onViewAnalysis={handleViewAnalysis} onStartTest={startTestHandler} />
            } />
            {/* 🧭 STEP B: TestPortal now resolves its own data from the URL's
                :testId when currentTestData isn't in memory (e.g. after a
                reload) — so it always renders, no longer gated on currentTestData. */}
            <Route path="/test-portal/:testId" element={
              <TestRouteGate>
                <TestPortal testData={currentTestData} onExit={finishTestHandler} />
              </TestRouteGate>
            } />
            {/* 🧭 AnalysisPortal now resolves its own data from the URL's
                :attemptId when testResults isn't in memory (e.g. after a
                reload) — so it always renders, no longer gated on testResults. */}
            <Route path="/analysis-portal/:attemptId" element={
              <AnalysisPortal results={testResults} onBack={leaveAnalysis} />
            } />
            {/* 🛡️ GATEWAY GUARD: Double checking admin permissions before rendering component */}
            <Route path="/custom-builder" element={
              isAdmin ? (
                <CustomBuilder onStartTest={startTestHandler} />
              ) : (
                <Dashboard setActiveTab={setActiveTab} setTestSeriesFolder={setTestSeriesFolder} onStartTest={startTestHandler} />
              )
            } />
            {/* 🛡️ Admin only. The backend also checks is_admin on every /api/admin call. */}
            <Route path="/pool-import" element={
              isAdmin ? (
                <PoolImport />
              ) : (
                <Dashboard setActiveTab={setActiveTab} setTestSeriesFolder={setTestSeriesFolder} onStartTest={startTestHandler} />
              )
            } />
            <Route path="/profile" element={<Profile />} />
            {/* 💳 Website-only: hide this route and every link to it in the Android app (Play Store rule). */}
            <Route path="/recharge" element={<Recharge />} />
            {/* Unknown paths fall back to Dashboard instead of a blank screen */}
            <Route path="*" element={
              <Dashboard setActiveTab={setActiveTab} setTestSeriesFolder={setTestSeriesFolder} onStartTest={startTestHandler} />
            } />
          </Routes>
        </section>
      </main>

      {isMobile && !isTestActive && !isAnalysisPortalActive && (
        <nav
          className="bottom-tab-bar"
          style={{
            // 🔒 Inline backup for the locked CSS rule above — guarantees
            // correct position/size even in the instant before this
            // component's own <style> tag has been parsed by the browser.
            position: 'fixed',
            bottom: 0,
            left: 0,
            right: 0,
            width: '100%',
            height: '60px',
            zIndex: 999999,
            display: 'flex',
            boxSizing: 'border-box'
          }}
        >
          <button className={activeTab === 'dashboard' ? 'active' : ''} onClick={() => setActiveTab('dashboard')}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>
            </svg>
            Dashboard
          </button>
          <button className={activeTab === 'BrainFeed' ? 'active' : ''} onClick={() => setActiveTab('BrainFeed')}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z"/><path d="M12 6v12"/><path d="M6 12h12"/></svg>
            BrainFeed
          </button>
          <button className={activeTab === 'tests' ? 'active' : ''} onClick={openTestSeries}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
            Test Series
          </button>
          <button className={activeTab === 'aitests' ? 'active' : ''} onClick={() => setActiveTab('aitests')}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 2h4M12 2v7M5 21h14M5 21l6-12h2l6 12M7 17h10"/>
            </svg>
            AI Labs
          </button>
        </nav>
      )}
    </div>
  );
}

// Names in the top bar, by the (lower-case) path of the page.
const PAGE_TITLES = {
  dashboard: 'Dashboard',
  brainfeed: 'BrainFeed',
  tests: 'Test Series',
  aitests: 'AI Labs',
  library: 'Library',
  statistics: 'Statistics',
  profile: 'Profile',
  recharge: 'Recharge',
  'custom-builder': 'Custom Builder',
  'pool-import': 'Pool Import',
};
const ADMIN_PAGES = ['custom-builder', 'pool-import']; // everybody else sees the Dashboard there

// --- HOUSING STYLE OBJECT ARCHITECTURES ---
const modalOverlay = { position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.6)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(4px)' };
const inviteModal = { background: '#fff', padding: '30px', borderRadius: '20px', width: '380px', textAlign: 'center', boxShadow: '0 20px 40px rgba(0,0,0,0.12)', border: '1px solid #e2e8f0', fontFamily: 'Inter, sans-serif' };
const inviteCard = { background: '#f8fafc', padding: '15px', borderRadius: '12px', margin: '15px 0', border: '1px solid #e2e8f0' };
const cancelBtn = { flex: 1, padding: '12px', background: '#f1f5f9', border: 'none', borderRadius: '10px', fontWeight: '700', cursor: 'pointer', color: '#475569', fontSize: '0.85rem' };
const confirmBtn = { flex: 1.5, padding: '12px', background: '#000000', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: '700', cursor: 'pointer', fontSize: '0.85rem' };
const utilityHeaderIconButton = { background: 'none', border: 'none', cursor: 'pointer', padding: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center' };
const cleanHeaderProfileContainerNoAvatar = { display: 'flex', alignItems: 'center', gap: '10px', background: 'none', border: 'none', padding: 0, cursor: 'pointer' };
const initialsProfileCapsuleCircular = { width: '32px', height: '32px', background: '#f1f5f9', color: '#475569', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.78rem', fontWeight: '700', border: '1px solid #e2e8f0' };
const upgradeSectionCard = { background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', marginTop: 'auto', marginBottom: '16px', textAlign: 'left' };
const upgradeCardActionBtn = { width: '100%', border: 'none', background: '#ffffff', color: '#000000', padding: '8px 12px', borderRadius: '8px', fontSize: '0.78rem', fontWeight: '700', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', cursor: 'pointer', border: '1px solid #e2e8f0', boxShadow: '0 1px 2px rgba(0,0,0,0.02)' };
const helpLinkActionRow = { display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.88rem', color: '#64748b', padding: '8px 12px', cursor: 'pointer', fontWeight: '500', borderTop: '1px solid #f1f5f9', paddingTop: '16px' };

// --- 🌐 PROVIDER BOUNDARY ---
// Everything inside AppShell (header, sidebar, every routed page) reads the
// shared profile/credits data from this one provider, so those fields are
// fetched once per authenticated user instead of once per screen.
function App() {
  return (
    <UserDataProvider>
      <OrdersProvider>
        <UnfinishedSessionProvider>
          <AppShell />
        </UnfinishedSessionProvider>
      </OrdersProvider>
    </UserDataProvider>
  );
}

export default App;