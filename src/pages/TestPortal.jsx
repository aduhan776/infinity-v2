import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../supabaseClient'; 
import { authFetch } from '../utils/apiClient';
import { OptionContent, QuestionFigure } from '../components/QuestionFigure';
import { hasOnlyFigures, preloadFigures } from '../utils/figures';
import LatexText from '../components/LatexText';
import { QRCodeCanvas } from 'qrcode.react';
import { useUserData } from '../context/UserDataContext';
import { clearAutosave, hasAnswers, pickSavedRun, readAutosave, writeAutosave } from '../utils/autosave';
import { registerOverlay, unregisterOverlay } from '../utils/backStack';
import { ReportButton, ReportDialog } from '../components/ReportQuestion';
import useQuestionReports from '../hooks/useQuestionReports';
import { reportKey } from '../utils/questionReports';
import { isPreviewTest, newAttemptId, previewReport, submitAttempt } from '../utils/attempts';
import { isWritten, marksOfQuestion, paperInfo } from '../utils/paperInfo';
import { shortTitle } from '../utils/resultStats';
import useBackClose from '../hooks/useBackClose';
import Icon from '../components/Icon';
import QuestionPalette from '../components/QuestionPalette';
import TestBox from '../components/TestBox';
import TestIntro from '../components/TestIntro';
import SwipePager from '../components/SwipePager';

// --- 📱 MOBILE BREAKPOINT DETECTION ---
const useIsMobile = (breakpoint = 768) => {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth <= breakpoint
  );
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth <= breakpoint);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, [breakpoint]);
  return isMobile;
};

// True only when a test object actually carries its questions (a flat
// questions_list or sections with questions). Some callers (Library's
// "Reattempt Test", the AI folder on Dashboard, shared-test invites) only
// have the attempt/summary row, which has the id and title but no
// questions — using that as-is opened an empty paper ("Question 1 of 0").
const hasPlayableQuestions = (d) => {
  if (!d) return false;
  if (Array.isArray(d.questions_list) && d.questions_list.length > 0) return true;
  if (Array.isArray(d.sections)) {
    return d.sections.some(sec => Array.isArray(sec?.questions) && sec.questions.length > 0);
  }
  return false;
};

const TestPortal = ({ testData, onExit }) => {
  // --- 📄 THE PAPER AND THE PAUSED RUN ---
  // testData comes from the page that started the test. After a reload, and
  // from places that only know the id, the paper is loaded by its id. In every
  // case the server is asked first for a paused run of this test: paused tests
  // live only there, so the same run goes on whatever device it was paused on.
  const { testId: urlTestId } = useParams();
  const { userId } = useUserData();
  const navigate = useNavigate();
  const [resolvedTestData, setResolvedTestData] = useState(null);
  const [resolveError, setResolveError] = useState(null);
  const [isResolving, setIsResolving] = useState(true);

  useEffect(() => {
    if (!userId) return; // known a moment after a reload
    if (!urlTestId) {
      setIsResolving(false);
      setResolveError("No test specified.");
      return;
    }

    let cancelled = false;
    setIsResolving(true);
    setResolveError(null);

    (async () => {
      try {
        if (!isPreviewTest(urlTestId)) try {
          const draftRes = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/drafts/by-test/${encodeURIComponent(urlTestId)}`, {
            method: 'GET'
          });
          const draftJson = await draftRes.json();
          if (cancelled) return;
          if (draftJson.success && draftJson.draft && hasPlayableQuestions(draftJson.draft.draft_meta)) {
            const row = draftJson.draft;
            const meta = row.draft_meta || {};
            setResolvedTestData({
              id: row.test_id,
              title: row.title,
              status: 'draft',
              time: meta.time,
              questions: meta.questions,
              questions_list: meta.questions_list,
              sections: meta.sections,
              hasSectionalTiming: meta.hasSectionalTiming || false,
              mode: meta.mode,
              answers: row.answers || {},
              uploads: {}, // 📎 uploads are deliberately never persisted into a paused draft (see handleSaveForLater) — nothing to restore
              timeTracker: row.time_tracker || {},
              lastIndex: meta.lastIndex || 0,
              currentSectionIdx: meta.currentSectionIdx || 0,
              markedForReview: meta.markedForReview || [],
              rawSeconds: row.raw_seconds,
              sectionTimeLeft: meta.sectionTimeLeft,
              attemptId: meta.attemptId
            });
            setIsResolving(false);
            return;
          }
          if (!draftJson.success && draftRes.status !== 404) throw new Error(draftJson.error);
          // 404 / no draft found — fall through to loading a fresh test below.
        } catch (draftErr) {
          // Network hiccup: a paused run must not be overwritten by a new one
          // without the student knowing, so say it instead of starting fresh.
          console.warn("Could not check for a paused run:", draftErr);
          if (!cancelled) setResolveError("Network error — could not load the test. Please check your connection.");
          return;
        }

        if (hasPlayableQuestions(testData)) {
          if (!cancelled) setResolvedTestData(testData);
          return;
        }

        // 🧭 AI Labs tests ("AI-FULL-..." / "AI-TOPIC-...") now live only in
        // Supabase (ai_generated_tests) — the old IndexedDB copy was removed
        // because it couldn't survive a different device/browser, and
        // inconsistent per-page store definitions had already caused it to
        // silently fail for some users. This fetch works the same on any
        // device the student is logged in on.
        if (urlTestId.startsWith('AI-FULL-') || urlTestId.startsWith('AI-TOPIC-')) {
          const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/ailabs/generated-tests/${encodeURIComponent(urlTestId)}`, {
            method: 'GET'
          });
          const json = await res.json();
          if (cancelled) return;
          if (json.success && json.test?.test_structure) {
            setResolvedTestData(json.test.test_structure);
          } else {
            setResolveError(json.error || "This AI test could not be found. It may have been removed, or belongs to a different account.");
          }
          setIsResolving(false);
          return;
        }

        // Otherwise treat it as a mock_tests / Test Series id — fetch stripped
        // (no answers) since this is a fresh/reattempt load, not a review.
        const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/load?testId=${encodeURIComponent(urlTestId)}`);
        const json = await res.json();
        if (cancelled) return;
        if (json.success && json.test) {
          setResolvedTestData({ ...json.test, hasSectionalTiming: json.test.has_sectional_timing || false });
        } else {
          setResolveError(json.error || "Could not load this test. It may no longer be available.");
        }
      } catch (err) {
        if (!cancelled) setResolveError("Network error — could not load the test. Please check your connection.");
      } finally {
        if (!cancelled) setIsResolving(false);
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTestId, testData, userId]);

  // --- 1. DATA PARSING & FALLBACKS ---
  const data = resolvedTestData || { title: "Standard Mock Test", time: 180, questions: 100, id: 'test_' + Date.now() };
  const hasSections = !!data.sections && data.sections.length > 0;
  const isSectionalTimed = data.hasSectionalTiming || false;

  const questions = React.useMemo(() => {
    if (hasSections) {
      let flatList = [];
      data.sections.forEach((sec, secIdx) => {
        if (sec && Array.isArray(sec.questions)) {
          sec.questions.forEach((q) => {
            flatList.push({
              ...q,
              sectionIndex: secIdx,
              sectionName: sec.name,
              sectionTime: sec.time
            });
          });
        }
      });
      return flatList;
    }
    return data.questions_list || Array.from({ length: data.questions || 100 }, (_, i) => ({
      id: i,
      type: (i + 1) % 5 === 0 ? 'Subjective' : 'Objective',
      question: (i + 1) % 5 === 0 
        ? `Q${i + 1}: Analyze the impact of the 42nd Constitutional Amendment on the Preamble of India.`
        : `Q${i + 1}: Which of the following constitutional amendments is known as the 'Mini Constitution' of India?`,
      options: ["42nd Amendment", "44th Amendment", "73rd Amendment", "86th Amendment"],
      marks: "+2.0",
      neg: "-0.66",
      sectionIndex: 0,
      sectionName: "General Paper",
      sectionTime: data.time || 180
    }));
  }, [data]);

  // --- 2. CORE PORTAL STATES ---
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState({}); 
  const [uploads, setUploads] = useState({}); 

  // --- 📱 QR PHONE UPLOAD ---
  // A short-lived window the student opens per question: scan, shoot the
  // answer on a phone, and the photos land here. The real attemptId isn't
  // created until submission, so QR uploads are filed under a stable id
  // generated once when the portal mounts. Files pulled in from the phone
  // keep their storage path, so submission reuses it instead of uploading
  // the same bytes a second time.
  const [qrOpen, setQrOpen] = useState(false);
  const [qrToken, setQrToken] = useState('');
  const [qrSecondsLeft, setQrSecondsLeft] = useState(0);
  const [qrReceivedCount, setQrReceivedCount] = useState(0);
  const [qrError, setQrError] = useState('');
  const [qrLoading, setQrLoading] = useState(false);
  const qrExpiresAtRef = useRef(null);
  const qrSessionIdRef = useRef(null);
  const qrSeenPathsRef = useRef(new Set());
  const [isPaused, setIsPaused] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false); 
  const [markedForReview, setMarkedForReview] = useState([]);
  const [showSummary, setShowSummary] = useState(false);
  const [selectedPreview, setSelectedPreview] = useState(null); 
  const fileInputRef = useRef(null);

  const isSubmittingRef = useRef(false);
  const [submitNote, setSubmitNote] = useState(''); // progress line on the "Submitting" overlay
  // The clock submits the test once. If that fails (no connection), it must not
  // fire again every second: the student then submits by hand.
  const timeIsUpRef = useRef(false);
  // Id of this test run (see utils/attempts.js). Set once the paper is loaded:
  // the id from the autosave / draft that is resumed, otherwise a new one.
  const attemptIdRef = useRef(null);
  // Set true only by a genuine submit or Save-for-Later — used by the
  // unmount cleanup below to know autosave was already handled, so it
  // doesn't need to (and shouldn't) also try to clear it again.
  const intentionalExitRef = useRef(false);

  // True once the real test is loaded (never for the placeholder data used while resolving).
  const draftSaveReadyRef = useRef(false);
  // Latest draft writers, so the unmount cleanup (which only re-runs on data.id) never uses stale closures.
  const latestDraftWritersRef = useRef({ flushAutosave: null, syncDraftToCloud: null });
  const syncedRef = useRef(false); // the server has a copy of this run

  // 🧭 BROWSER BACK-BUTTON → PAUSE MODAL (safe version)
  // Requirement: pressing the browser's own back button mid-test must
  // always show the same pause-confirmation modal as the in-app Pause
  // button — including on the very first press.
  //
  // A previous version of this tried to actively manage history depth
  // (calling history.back() during exit, re-pushing aggressively on every
  // press). That fought the browser's *real* navigation stack — which also
  // contains genuine entries like a Google OAuth login redirect — and
  // caused real corruption (back button landing on the Google account
  // picker, a stuck submitting flag that silently broke the Submit button).
  //
  // --- 🔙 ONE overlay, not a nested pair. Back #1 pops it and shows the
  // pause modal (url unchanged); Back #2 is then ordinary navigation to the
  // previous page, and the unmount cleanup below leaves a resumable draft
  // behind. The modal's "Continue test" CLICK re-arms the guard,
  // and a click is user activation, so that re-push is safe: Chromium marks
  // the entry a no-activation push came from as skippable, which is why a
  // marker must never be pushed in response to a Back press.
  //
  // Guards registered at mount must stay single: StrictMode's dev
  // double-mount leaves a dead marker under any nested pair, which swallows
  // the next Back press.
  // --- 🚦 START PAGE ---
  // The test begins with a button on the page before it (components/TestIntro.jsx).
  // Until then nothing runs and nothing is saved: no clock, no autosave, and Back
  // simply leaves. A reload in the middle of a test skips that page.
  const [isReady, setIsReady] = useState(false);          // the saved run, if any, is in place
  const [hasStarted, setHasStarted] = useState(false);
  const [isResumedRun, setIsResumedRun] = useState(false);
  const hasStartedRef = useRef(false);
  const startTest = useCallback(() => { hasStartedRef.current = true; setHasStarted(true); }, []);

  useEffect(() => {
    if (!hasStarted || isPaused || isResolving || resolveError) return; // only guard the real, interactive test screen
    const innerId = registerOverlay(() => setIsPaused(true));
    return () => unregisterOverlay(innerId);
  }, [hasStarted, isPaused, isResolving, resolveError]);

  // 🚩 Report window for the current question + which ones are already reported.
  // It shuts itself when the test is being submitted (time over).
  const reports = useQuestionReports(hasStarted && !isResolving && !resolveError, isSubmitting);

  // --- 📱 MOBILE UI STATES ---
  const isMobile = useIsMobile();
  const [showDrawer, setShowDrawer] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = (msg) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMsg(msg);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 1200);
  };

  // --- TIMING STATES ---
  const [currentSectionIdx, setCurrentSectionIdx] = useState(0);
  const [globalTimeLeft, setGlobalTimeLeft] = useState(
    data.rawSeconds !== undefined && data.rawSeconds !== null ? data.rawSeconds : (data.time || 180) * 60
  );
  // The section clock at the start of a fresh test.
  const firstSectionSeconds = () => (hasSections && isSectionalTimed ? data.sections[0].time : (data.time || 180)) * 60;
  const [sectionTimeLeft, setSectionTimeLeft] = useState(() => data.sectionTimeLeft ?? firstSectionSeconds());

  // --- STOPWATCH --- seconds spent on each question, by its place in the paper
  const [timeTracker, setTimeTracker] = useState({});
  const qStopwatch = timeTracker[currentQ] || 0;

  const stateRef = useRef({ answers, uploads, globalTimeLeft, sectionTimeLeft, currentSectionIdx, timeTracker, questions, isSubmitting });
  useEffect(() => {
    stateRef.current = { answers, uploads, globalTimeLeft, sectionTimeLeft, currentSectionIdx, timeTracker, questions, isSubmitting };
  }, [answers, uploads, globalTimeLeft, sectionTimeLeft, currentSectionIdx, timeTracker, questions, isSubmitting]);

  // --- 3. PERSISTENCE RESUME SNAPSHOTS ---
  // Goes on with the paused run from the server, or with the copy on this device
  // when that one is further ahead (see pickSavedRun). The marker in
  // sessionStorage survives a reload but not a closed tab: it tells a reload
  // in the middle of the test from a fresh start.
  const TEST_TAB_MARKER_KEY = 'infinity_testportal_active_tab_' ;
  const hasRestoredRef = useRef(false);
  useEffect(() => {
    if (isResolving || hasRestoredRef.current) return;
    hasRestoredRef.current = true;
    try {
      const isSameTabReload = sessionStorage.getItem(TEST_TAB_MARKER_KEY + data.id) === '1';
      const run = pickSavedRun(readAutosave(userId, data.id), data.status === 'draft' ? data : null, isSameTabReload);
      syncedRef.current = data.status === 'draft';
      attemptIdRef.current = run?.attemptId || newAttemptId(data.id);
      if (run) {
        setIsResumedRun(true);
        if (isSameTabReload) startTest();
        setAnswers(run.answers || {});
        setUploads(run.uploads || {});
        setGlobalTimeLeft(run.rawSeconds ?? globalTimeLeft);
        setSectionTimeLeft(run.sectionTimeLeft ?? firstSectionSeconds());
        setCurrentSectionIdx(run.currentSectionIdx || 0);
        setCurrentQ(run.lastIndex || 0);
        setTimeTracker(run.timeTracker || {});
        setMarkedForReview(run.markedForReview || []);
      } else {
        clearAutosave(userId, data.id); // an old copy that is not used must not come back later
        // 🐛 FIX: no autosave, no draft — a genuinely fresh start. Both clocks
        // were initialized off the fallback placeholder data on first render
        // (before fetch-by-id resolved), so they need to be corrected to the
        // real test's times now that data is the real paper.
        setGlobalTimeLeft(data.rawSeconds !== undefined && data.rawSeconds !== null ? data.rawSeconds : (data.time || 180) * 60);
        setSectionTimeLeft(firstSectionSeconds());
      }
    } catch (e) {
      console.error("Could not restore the saved test:", e);
    }
    setIsReady(true);
  }, [isResolving, data.id]);

  // Mark this tab as "actively running this specific test" for as long as
  // it's in progress — this is what lets a same-tab reload be told apart
  // from a fresh open of the same test later. Set as soon as we know the
  // real test id (not the placeholder), matching the same isResolving gate
  // as everything else here.
  useEffect(() => {
    if (isResolving || !hasStarted) return;
    sessionStorage.setItem(TEST_TAB_MARKER_KEY + data.id, '1');
  }, [isResolving, hasStarted, data.id]);

  // 🐛 IMPORTANT DISTINCTION: React's unmount cleanup fires for BOTH a real
  // browser reload AND an in-app navigation away — there's no way to tell
  // them apart from the cleanup function alone, because a real reload
  // destroys the whole JS context (the cleanup may not even reliably run
  // before that happens). The one thing that DOES only fire for a real
  // page reload/close (not in-app navigation) is the 'beforeunload' event.
  // So: beforeunload sets a flag saying "a real reload/close is happening,
  // preserve everything" — and the unmount-cleanup below only clears things
  // when that flag was NOT set, meaning it must have been in-app navigation.
  const isRealPageUnloadRef = useRef(false);
  useEffect(() => {
    const handleBeforeUnload = () => { isRealPageUnloadRef.current = true; };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  useEffect(() => {
    return () => {
      if (isRealPageUnloadRef.current) return; // genuine reload/close — keep marker + autosave
      if (!hasStartedRef.current) return; // left from the start page: whatever was saved stays as it is
      try { sessionStorage.removeItem(TEST_TAB_MARKER_KEY + data.id); } catch (e) { /* ignore */ }
      // 🧭 REQUIREMENT: any non-submit exit with at least one answer leaves a
      // resumable paused draft. Only a real submit removes it (handleFinalSubmit
      // deletes the record itself). Nothing is ever deleted from here.
      //
      // This fires for every in-app way of leaving that is not submit or
      // Save-for-Later: browser Back navigating away for real within the SPA,
      // switching routes via the sidebar/bottom bar, and so on. If
      // handleFinalSubmit or handleSaveForLater already ran they set
      // intentionalExitRef, so they've already handled their own cleanup and
      // this skips entirely. A genuine tab/window close is handled by the
      // beforeunload early return above, which preserves everything as-is.
      if (!intentionalExitRef.current) {
        // Leaving without submitting: the server gets the last state, and the
        // copy on this device goes once it is there. Nothing answered = nothing saved.
        const { flushAutosave: flush, syncDraftToCloud: sync } = latestDraftWritersRef.current;
        if (draftSaveReadyRef.current && hasAnswers(stateRef.current.answers) && sync) {
          flush();
          sync().then(saved => { if (saved) clearAutosave(userId, data.id); });
        } else {
          clearAutosave(userId, data.id);
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.id]);

  // 🧭 STEP C: AUTOSAVE WRITER
  // Debounced write on any answer/upload/mark/timer change, a safety-net
  // interval, and a final flush on tab-hide/unload — so a reload, crash, or
  // backgrounded app never loses more than a few seconds of progress.
  const autosaveDebounceRef = useRef(null);

  const buildAutosaveSnapshot = useCallback(() => {
    const snapshot = stateRef.current;
    return {
      id: data.id,
      lastIndex: currentQ,
      currentSectionIdx: snapshot.currentSectionIdx,
      answers: snapshot.answers,
      uploads: snapshot.uploads,
      timeTracker: snapshot.timeTracker,
      markedForReview: markedForReview,
      rawSeconds: snapshot.globalTimeLeft,
      sectionTimeLeft: snapshot.sectionTimeLeft,
      attemptId: attemptIdRef.current,
      synced: syncedRef.current,
    };
  }, [data.id, currentQ, markedForReview]);

  // ☁️ The paused copy on the server ("Paused tests" in the Library). Saved every
  // 60 seconds, when the app goes to the background, and when the student pauses
  // or leaves. Returns false when it did not work.
  // forLater: the student pressed "Save for later". That also keeps a test without
  // any answer, and deletes the oldest paused test when there are too many; the
  // automatic saving never does.
  // pauseLimit: the server's text when this test cannot be paused (too big).
  const [pauseLimit, setPauseLimit] = useState('');
  const pauseLimitRef = useRef('');
  const syncDraftToCloud = useCallback(async (forLater = false) => {
    const snapshot = stateRef.current;
    if (!hasStartedRef.current || snapshot.isSubmitting || !attemptIdRef.current || isPreviewTest(data.id)) return false;
    if (!forLater && !hasAnswers(snapshot.answers)) return false;
    const send = async () => {
      const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/save-draft`, {
        method: 'POST',
        body: JSON.stringify({
          testId: data.id,
          makeRoom: forLater,
          attemptId: attemptIdRef.current,
          title: data.title,
          timeLeft: Math.floor(snapshot.globalTimeLeft / 60),
          rawSeconds: snapshot.globalTimeLeft,
          answers: snapshot.answers,
          timeTracker: snapshot.timeTracker,
          lastIndex: currentQ,
          currentSectionIdx: snapshot.currentSectionIdx,
          markedForReview: markedForReview,
          sectionTimeLeft: snapshot.sectionTimeLeft,
          questionsList: data.questions_list,
          sections: data.sections,
          mode: data.mode,
          time: data.time || 180,
          questions: data.questions,
          hasSectionalTiming: data.hasSectionalTiming
        })
      });
      return res.json();
    };
    try {
      let saved = await send();
      if (saved.skipped && !stateRef.current.isSubmitting) {
        // Resumed from an old draft whose test was submitted meanwhile (another
        // device): this is a new run, so it needs its own id.
        attemptIdRef.current = newAttemptId(data.id);
        saved = await send();
      }
      pauseLimitRef.current = saved.limit ? saved.error : '';
      setPauseLimit(pauseLimitRef.current);
      if (saved.full) return false; // 50 paused tests already: this one stays on the device until "Save for later"
      if (!saved.success) throw new Error(saved.error);
      syncedRef.current = true;
      return true;
    } catch (e) {
      console.warn("The paused copy could not be saved on the server (tried again later):", e);
      return false;
    }
  }, [data, currentQ, markedForReview]);

  const flushAutosave = useCallback(() => {
    if (stateRef.current.isSubmitting) return; // don't resurrect a test that's mid-submit
    if (!hasStartedRef.current || !draftSaveReadyRef.current || !attemptIdRef.current) return; // not started, or the paper is not there yet
    writeAutosave(userId, data.id, buildAutosaveSnapshot());
  }, [userId, data.id, buildAutosaveSnapshot]);

  useEffect(() => { draftSaveReadyRef.current = !isResolving && !resolveError; }, [isResolving, resolveError]);
  useEffect(() => { latestDraftWritersRef.current = { flushAutosave, syncDraftToCloud }; }, [flushAutosave, syncDraftToCloud]);

  // Pause modal open (in-app Pause button or Back #1): push the draft now, while the student
  // is reading the modal, so it already exists whichever way they leave.
  useEffect(() => {
    if (!isPaused || !draftSaveReadyRef.current) return;
    if (!hasAnswers(stateRef.current.answers)) return;
    flushAutosave();
    syncDraftToCloud();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPaused]);

  // Debounced write whenever the things worth saving change.
  useEffect(() => {
    if (autosaveDebounceRef.current) clearTimeout(autosaveDebounceRef.current);
    autosaveDebounceRef.current = setTimeout(flushAutosave, 800);
    return () => clearTimeout(autosaveDebounceRef.current);
  }, [hasStarted, answers, uploads, markedForReview, currentQ, currentSectionIdx, flushAutosave]);


  // Safety-net interval, mainly for the ticking timer (which changes every
  // second and shouldn't debounce-write that often).
  useEffect(() => {
    const interval = setInterval(flushAutosave, 12000);
    return () => clearInterval(interval);
  }, [flushAutosave]);

  useEffect(() => {
    const cloudInterval = setInterval(() => syncDraftToCloud(), 60000);
    return () => clearInterval(cloudInterval);
  }, [syncDraftToCloud]);

  // Last-chance flush if the tab is hidden/closed or the app is backgrounded.
  useEffect(() => {
    const handleVisibility = () => { if (document.visibilityState === 'hidden') { flushAutosave(); syncDraftToCloud(); } };
    window.addEventListener('beforeunload', flushAutosave);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushAutosave);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [flushAutosave, syncDraftToCloud]);

  useEffect(() => {
    if (questions[currentQ]) {
      setCurrentSectionIdx(questions[currentQ].sectionIndex);
    }
  }, [currentQ, questions]);

  // The next question's pictures are ready before the student gets there.
  useEffect(() => { preloadFigures(questions[currentQ + 1]); }, [currentQ, questions]);


  const formatTime = (seconds) => {
    if (seconds <= 0) return "0:00";
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const isAttempted = (idx) => {
    const ans = answers[idx];
    const up = uploads[idx];
    return (ans !== undefined && ans !== null && ans !== "") || (up && up.length > 0);
  };

  // Photos are not part of a paused test (the window says so).
  const [isSavingForLater, setIsSavingForLater] = useState(false);
  const handleSaveForLater = async () => {
    setIsSavingForLater(true);
    const saved = isPreviewTest(data.id) || await syncDraftToCloud(true);
    setIsSavingForLater(false);
    if (!saved) {
      flushAutosave();
      if (pauseLimitRef.current) return; // the window already says why
      alert("Your test could not be saved. Please check your internet connection and try again.\n\nYour answers are safe on this page.");
      return;
    }
    alert("Your test is saved. You can continue it from your Library.");
    intentionalExitRef.current = true;
    clearAutosave(userId, data.id);
    onExit(null);
  };

  const submitBecauseTimeIsUp = () => {
    if (timeIsUpRef.current) return;
    timeIsUpRef.current = true;
    handleFinalSubmit();
  };

  // --- SECTION BOXES (papers with sectional timing) ---
  const [askSubmitSection, setAskSubmitSection] = useState(false); // "Submit this section?"
  const [sectionOver, setSectionOver] = useState(null);            // { name, next }: the time of a section ran out
  const closeAskSubmitSection = useCallback(() => setAskSubmitSection(false), []);
  useBackClose(askSubmitSection, closeAskSubmitSection);
  // The clocks stand still until the student begins, in a pause, and while the
  // "time is over" box is open (the next section starts with its button).
  const isClockStopped = !hasStarted || isPaused || !!sectionOver;

  // Moves on to the next section; after the last one the test is submitted.
  // byClock: the time ran out. Otherwise the student ended the section by hand.
  const handleSectionTimeout = useCallback((byClock = false) => {
    if (!hasSections) return;
    setAskSubmitSection(false);
    const nextSectionIdx = stateRef.current.currentSectionIdx + 1;
    if (nextSectionIdx < data.sections.length) {
      if (byClock) setSectionOver({ name: data.sections[nextSectionIdx - 1].name, next: data.sections[nextSectionIdx].name });
      setShowSummary(false);
      setShowDrawer(false);
      const firstQOfNextSec = stateRef.current.questions.findIndex(q => q.sectionIndex === nextSectionIdx);
      setCurrentSectionIdx(nextSectionIdx);
      setSectionTimeLeft(data.sections[nextSectionIdx].time * 60);
      if (firstQOfNextSec >= 0) setCurrentQ(firstQOfNextSec);
    } else if (byClock) {
      submitBecauseTimeIsUp();
    } else {
      handleFinalSubmit();
    }
  }, [data, hasSections]);

  // 📤 Photos of written answers go to the private bucket first; the server gets
  // only their paths. A photo that is already there (sent from the phone by QR,
  // or uploaded before a submit that failed) is not sent a second time.
  const uploadAnswerPhotos = async (uploadsByQuestion) => {
    const stored = {};
    for (const [qKey, files] of Object.entries(uploadsByQuestion)) {
      for (const [fileIdx, file] of (files || []).entries()) {
        let path = file.path;
        if (!path) {
          const { data: { session } } = await supabase.auth.getSession();
          if (!session?.user) throw new Error("Your session expired. Please sign in again.");
          const photo = await (await fetch(file.url)).blob(); // file.url is a data: URL
          const safeName = (file.name || 'photo').replace(/[^a-zA-Z0-9._-]/g, '_');
          path = `${session.user.id}/${attemptIdRef.current}/${qKey}_${fileIdx}_${Date.now()}_${safeName}`;
          const { error } = await supabase.storage
            .from('subjective-uploads')
            .upload(path, photo, { contentType: file.type || photo.type });
          if (error) {
            console.error("Photo upload failed:", path, error);
            throw new Error(`The photo of question ${Number(qKey) + 1} could not be uploaded.`);
          }
          const uploadedPath = path;
          setUploads(prev => ({ ...prev, [qKey]: (prev[qKey] || []).map((f, i) => (i === fileIdx ? { ...f, path: uploadedPath } : f)) }));
        }
        (stored[qKey] ||= []).push({ name: file.name, type: file.type, path });
      }
    }
    return stored;
  };

  // 📝 SUBMIT. The server marks the test and saves the attempt; the score and
  // the right answers come back only after that (utils/attempts.js). Until then
  // nothing is deleted here: if anything fails, the test stays open with all
  // answers and the student can submit again without making a second attempt.
  const handleFinalSubmit = useCallback(async () => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setShowSummary(false);

    const { answers: given, uploads: photos, timeTracker: times, globalTimeLeft: rawSeconds, questions: paper } = stateRef.current;
    let report;
    try {
      if (isPreviewTest(data.id)) {
        report = previewReport({ test: data, questions: paper, answers: given, timeTracker: times, rawSeconds });
      } else {
        const storedPhotos = await uploadAnswerPhotos(photos);
        const written = paper.flatMap((q, index) => (q.type === 'Subjective' && (String(given[index] || '').trim() || storedPhotos[index])
          ? [{ index, answer: given[index] || '', files: storedPhotos[index] || [] }]
          : []));
        attemptIdRef.current ||= newAttemptId(data.id);
        report = await submitAttempt({
          attemptId: attemptIdRef.current, testId: data.id, answers: given, uploads: storedPhotos,
          timeTracker: times, rawSeconds, written, onProgress: setSubmitNote
        });
      }
    } catch (err) {
      console.error("Submit failed:", err);
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      setSubmitNote('');
      alert(`Your test is not submitted yet.\n\n${err.message}${err.isLimit ? '' : '\n\nYour answers are safe on this page. Please submit again.'}`);
      return;
    }

    // Saved. The server has removed the paused copy of this test; now the copy on this device.
    intentionalExitRef.current = true;
    clearAutosave(userId, data.id);
    onExit(report); // leaves this page, so the overlay stays until then
  }, [data, onExit, userId]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (isClockStopped || stateRef.current.isSubmitting) return;
      
      setGlobalTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          submitBecauseTimeIsUp();
          return 0;
        }
        return prev - 1;
      });

      if (isSectionalTimed) {
        setSectionTimeLeft(prevSec => {
          if (prevSec <= 1) {
            handleSectionTimeout(true);
            return 0;
          }
          return prevSec - 1;
        });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [isClockStopped, isSectionalTimed, handleFinalSubmit, handleSectionTimeout]);

  // Counts the question on screen straight into timeTracker. A separate stopwatch
  // used to write 0 over the first question's time when a paused test was resumed.
  useEffect(() => {
    if (isClockStopped || isSubmitting) return;
    const qTimer = setInterval(() => {
      setTimeTracker(prev => ({ ...prev, [currentQ]: (prev[currentQ] || 0) + 1 }));
    }, 1000);
    return () => clearInterval(qTimer);
  }, [currentQ, isClockStopped, isSubmitting]);

  // 🚨 SAFETY CEILING: absolute max file size accepted before we even try to process it
  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB
  const IMAGE_MAX_DIMENSION = 1600; // longest side, in px, after compression
  const IMAGE_JPEG_QUALITY = 0.7;

  // Resizes + re-encodes an image on an invisible canvas so heavy phone-camera
  // photos don't bloat local storage or the evaluation payload.
  const compressImageFile = (file) => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > IMAGE_MAX_DIMENSION) {
          height = Math.round(height * (IMAGE_MAX_DIMENSION / width));
          width = IMAGE_MAX_DIMENSION;
        } else if (height >= width && height > IMAGE_MAX_DIMENSION) {
          width = Math.round(width * (IMAGE_MAX_DIMENSION / height));
          height = IMAGE_MAX_DIMENSION;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(objectUrl);
        resolve(canvas.toDataURL('image/jpeg', IMAGE_JPEG_QUALITY));
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      };
      img.src = objectUrl;
    });
  };

  const handleFileUpload = (e) => {
    const files = Array.from(e.target.files);

    files.forEach(async (file) => {
      // Hard ceiling: block anything absurdly large before we even try to process it
      if (file.size > MAX_UPLOAD_BYTES) {
        alert(`"${file.name}" is over 10MB and can't be uploaded. Please choose a smaller file.`);
        return;
      }
      if (!file.type.startsWith('image/') && file.type !== 'application/pdf') {
        alert(`"${file.name}" can't be uploaded. Only photos and PDF files are allowed.`);
        return;
      }

      // Images: auto-compress silently in the background, no size complaint shown
      if (file.type.startsWith('image/')) {
        try {
          const compressedDataUrl = await compressImageFile(file);
          setUploads(prev => ({
            ...prev,
            [currentQ]: [...(prev[currentQ] || []), { url: compressedDataUrl, name: file.name, type: 'image/jpeg' }]
          }));
        } catch (err) {
          console.error("Image compression failed:", err);
          alert(`Could not process "${file.name}". Please try a different image.`);
        }
        return;
      }

      // PDFs (or anything else): no client-side compression possible, store as-is
      const reader = new FileReader();
      reader.onloadend = () => {
        setUploads(prev => ({
          ...prev,
          [currentQ]: [...(prev[currentQ] || []), { url: reader.result, name: file.name, type: file.type }]
        }));
      };
      reader.readAsDataURL(file);
    });

    e.target.value = null; 
  };

  const handleFileUploadReset = (fIdx) => {
    const up = [...(uploads[currentQ] || [])];
    up.splice(fIdx, 1);
    setUploads({ ...uploads, [currentQ]: up });
  };

  // --- 📱 QR PHONE UPLOAD -------------------------------------------------

  // One stable id per portal session, used as the storage folder for QR
  // uploads (the real attemptId only exists once the test is submitted).
  const getQrSessionId = () => {
    if (!qrSessionIdRef.current) {
      qrSessionIdRef.current = `${data?.id || 'test'}_qrs_${Date.now()}`;
    }
    return qrSessionIdRef.current;
  };

  const openQrWindow = async () => {
    setQrError('');
    setQrLoading(true);
    setQrReceivedCount(0);

    // 🐛 FIX: this used to start from an empty set, so reopening the QR for a
    // question made the poll treat photos still sitting in the folder as new
    // and pull them in a second time. Seed it with what's already attached
    // to this question instead — anything previously imported is skipped.
    qrSeenPathsRef.current = new Set(
      (uploads[currentQ] || []).map(f => f.path).filter(Boolean)
    );

    try {
      const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/qr/create-session`, {
        method: 'POST',
        body: JSON.stringify({ attemptId: getQrSessionId(), questionIndex: currentQ })
      });
      const result = await res.json();
      if (!result.success) {
        setQrError(result.error || 'Could not open the upload window. Please try again.');
        setQrLoading(false);
        return;
      }

      qrExpiresAtRef.current = result.expiresAt;
      setQrToken(result.token);
      setQrSecondsLeft(Math.max(0, Math.round((result.expiresAt - Date.now()) / 1000)));
      setQrOpen(true);
    } catch (err) {
      console.error('Could not open QR session:', err);
      setQrError('Could not reach the server. Please try again.');
    } finally {
      setQrLoading(false);
    }
  };

  const closeQrWindow = (endSession = true) => {
    // Tell the server the session is over so the phone stops accepting
    // uploads immediately instead of staying live until the clock runs out.
    if (endSession && qrToken) {
      const tokenToClose = qrToken;
      authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/qr/close`, {
        method: 'POST',
        body: JSON.stringify({ token: tokenToClose })
      }).catch(err => console.warn('Could not close QR session:', err));
    }

    setQrOpen(false);
    setQrToken('');
    qrExpiresAtRef.current = null;
  };

  // Countdown — the phone runs the same clock off the same expiry.
  useEffect(() => {
    if (!qrOpen) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.round((qrExpiresAtRef.current - Date.now()) / 1000));
      setQrSecondsLeft(left);
      if (left <= 0) closeQrWindow(false); // expired on its own — nothing to close
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrOpen]);

  // Poll for photos while the window is open. Only runs during that window,
  // so this is a handful of small requests, never a background drip.
  useEffect(() => {
    if (!qrOpen) return;

    const questionAtOpen = currentQ;
    const tokenAtOpen = qrToken;

    const poll = async () => {
      try {
        const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/qr/list`, {
          method: 'POST',
          body: JSON.stringify({ attemptId: getQrSessionId(), questionIndex: questionAtOpen, token: tokenAtOpen })
        });
        const result = await res.json();
        if (!result.success || !Array.isArray(result.files)) return;

        const fresh = result.files.filter(f => f.path && !qrSeenPathsRef.current.has(f.path));

        if (fresh.length > 0) {
          fresh.forEach(f => qrSeenPathsRef.current.add(f.path));

          // Pull each new photo in for preview. The storage path travels with
          // it so submission can reuse the already-uploaded file rather than
          // sending the same bytes again.
          const prepared = await Promise.all(fresh.map(async (f) => {
            let previewUrl = f.url;
            try {
              const blobRes = await fetch(f.url);
              const blob = await blobRes.blob();
              previewUrl = URL.createObjectURL(blob);
            } catch {
              // Fall back to the signed URL directly if the fetch fails.
            }
            return { url: previewUrl, name: f.name, type: f.mimeType, path: f.path, fromPhone: true };
          }));

          setUploads(prev => {
            const existing = prev[questionAtOpen] || [];
            // Second guard against a photo landing twice — two polls can
            // overlap on a slow connection and both see the same file.
            const existingPaths = new Set(existing.map(f => f.path).filter(Boolean));
            const toAdd = prepared.filter(f => !existingPaths.has(f.path));
            if (toAdd.length === 0) return prev;
            return { ...prev, [questionAtOpen]: [...existing, ...toAdd] };
          });
          setQrReceivedCount(prev => prev + prepared.length);
        }

        // The phone pressed "Finish Uploading" — close here too, but only
        // after the photos above have been taken in.
        if (result.sessionEnded) {
          closeQrWindow(false);
        }
      } catch (err) {
        console.warn('QR poll failed:', err);
      }
    };

    poll();
    const interval = setInterval(poll, 5000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrOpen]);

  // Toggles the current question's marked-for-review state and confirms it
  // with a short toast — used by both the desktop text button and the
  // mobile "!" icon.
  const toggleMarkReview = () => {
    const isMarked = markedForReview.includes(currentQ);
    if (isMarked) {
      setMarkedForReview(markedForReview.filter(i => i !== currentQ));
      showToast("Removed from review");
    } else {
      setMarkedForReview([...markedForReview, currentQ]);
      showToast("Question marked for review");
    }
  };

  // Lets the student tap an already-selected option again to deselect it,
  // replacing the old explicit "Clear Response" button on both mobile and desktop.
  const handleOptionSelect = (idx) => {
    setAnswers({ ...answers, [currentQ]: answers[currentQ] === idx ? null : idx });
  };

  const handlePrevNavigation = () => {
    if (currentQ > 0) {
      if (isSectionalTimed && questions[currentQ - 1] && questions[currentQ - 1].sectionIndex !== currentSectionIdx) return;
      setCurrentQ(prev => prev - 1);
    }
  };

  // 🚨 FIXED: Increments cleanly forward count structures safely
  const handleNextNavigation = () => {
    if (currentQ < questions.length - 1) {
      if (isSectionalTimed && questions[currentQ + 1] && questions[currentQ + 1].sectionIndex !== currentSectionIdx) return;
      setCurrentQ(prev => prev + 1); 
    } else {
      setShowSummary(true);
    }
  };

  // Which section to visually highlight in the tab row — derived from the
  // actual current question rather than currentSectionIdx, since in
  // free-switching (non-strict) mode the user can move across sections via
  // Previous/Next without going through handleSectionSwitch.
  const activeSectionForDisplay = questions[currentQ] ? questions[currentQ].sectionIndex : currentSectionIdx;

  // Jump directly to a section's first question. Only allowed when the test
  // does NOT have strict sectional timing — strict-timed tests lock this.
  const handleSectionSwitch = (secIdx) => {
    if (isSectionalTimed) return;
    if (secIdx === activeSectionForDisplay) return;
    const firstQOfSec = questions.findIndex(q => q.sectionIndex === secIdx);
    if (firstQOfSec >= 0) {
      setCurrentSectionIdx(secIdx);
      setCurrentQ(firstQOfSec);
    }
  };

  // Lets a user finish a strict-timed section early instead of sitting idle
  // until the section clock runs out. Reuses the exact same transition logic
  // handleSectionTimeout already uses on auto-timeout.
  const isLastSection = hasSections && currentSectionIdx >= data.sections.length - 1;
  const sectionNow = hasSections ? data.sections[currentSectionIdx] : null;
  const handleSubmitSection = () => {
    if (!isSectionalTimed || !hasSections) return;
    setShowDrawer(false);
    setAskSubmitSection(true);
  };
  // A long section name would make the button two or three lines high.
  const submitSectionLabel = isLastSection
    ? 'Submit Section and Test'
    : sectionNow && sectionNow.name.length <= 18 ? `Submit ${sectionNow.name}` : 'Submit Section';

  // Flag button for the question on screen. The window keeps the question it was
  // opened for, even if a section ends and the portal moves on meanwhile.
  const renderReportButton = () => {
    const q = questions[currentQ];
    if (!q) return null;
    const key = reportKey(q.id, data.id, currentQ + 1);
    return (
      <ReportButton
        compact={isMobile}
        reported={reports.isReported(key)}
        onClick={() => reports.open({
          key,
          questionId: q.id,
          testId: data.id,
          questionNo: currentQ + 1,
          from: 'testportal',
          canReportAnswer: false, // answers are never shown during a test
          hasOptions: q.type === 'Objective',
          hint: 'Your test timer keeps running.'
        })}
      />
    );
  };

  const attemptedCount = questions.filter((_, i) => isAttempted(i)).length;

  // The question numbers, section by section (side panel and phone menu).
  const pelletState = (i) => {
    if (currentQ === i) return 'current';
    const reviewed = markedForReview.includes(i);
    if (isAttempted(i)) return reviewed ? 'answeredMarked' : 'answered';
    return reviewed ? 'marked' : 'empty';
  };
  const paletteGroups = (hasSections ? data.sections : [{ name: '' }]).map((sec, secIdx) => {
    const items = questions.flatMap((q, index) => (!hasSections || q.sectionIndex === secIdx ? [{ index, state: pelletState(index) }] : []));
    return {
      key: secIdx,
      name: sec.name,
      items,
      answered: items.filter(item => isAttempted(item.index)).length,
      locked: isSectionalTimed && secIdx !== currentSectionIdx,
      done: isSectionalTimed && secIdx < currentSectionIdx
    };
  });
  const unattemptedCount = questions.length - attemptedCount;
  const reviewCount = markedForReview.length;

  // 🧭 STEP B: while resolving test data after a reload (or if it failed to
  // resolve), show a minimal loading/error screen instead of falling through
  // to render the full portal against fallback/dummy data.
  if (isResolving || (!isReady && !resolveError)) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: '14px', background: '#f8fafc' }}>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        <div style={{ width: '40px', height: '40px', border: '4px solid #e2e8f0', borderTopColor: '#1e293b', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
        <p style={{ fontSize: '0.9rem', color: '#64748b', fontWeight: '600' }}>Loading your test...</p>
      </div>
    );
  }

  if (resolveError) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: '14px', background: '#f8fafc', padding: '24px', textAlign: 'center' }}>
        <p style={{ fontSize: '1rem', color: '#dc2626', fontWeight: '700' }}>Couldn't load this test</p>
        <p style={{ fontSize: '0.85rem', color: '#64748b', maxWidth: '360px' }}>{resolveError}</p>
        <button
          onClick={() => onExit && onExit(null)}
          style={{ marginTop: '8px', padding: '10px 20px', borderRadius: '10px', border: 'none', background: '#1e293b', color: '#fff', fontWeight: '700', fontSize: '0.85rem', cursor: 'pointer' }}
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  if (!hasStarted) {
    return (
      <TestIntro
        title={shortTitle(data.title)}
        minutes={data.time || 180}
        info={paperInfo(questions, data.sections)}
        isSectionalTimed={isSectionalTimed}
        countsForRank={!String(data.id).startsWith('AI-') && !isPreviewTest(data.id)}
        resume={isResumedRun ? {
          questionNo: currentQ + 1,
          clock: formatTime(isSectionalTimed ? sectionTimeLeft : globalTimeLeft),
          answered: attemptedCount,
          marked: reviewCount,
          sectionIndex: currentSectionIdx
        } : null}
        note={data.note}
        isMobile={isMobile}
        onStart={startTest}
        onBack={() => (window.history.state?.idx > 0 ? navigate(-1) : onExit(null))}
      />
    );
  }

  // One question with its options or its answer field. On phones the neighbours
  // are drawn too; only the current one can be used.
  const renderQuestion = (i, isCurrent) => {
    const q = questions[i];
    return (
      <div style={{...styles.qInnerFrame, ...(isMobile ? styles.qInnerFrameMobile : {})}}>
        <p style={{...styles.qText, ...(isMobile ? styles.qTextMobile : {})}}><LatexText text={q.question} compactSpacing="half" /></p>
        <QuestionFigure image={q.image} style={{ margin: isMobile ? '-4px 0 16px' : '-6px 0 20px' }} />
        {q.type === 'Objective' ? (
          <div style={{ ...styles.optionsGrid, ...(hasOnlyFigures(q.options) ? { gridTemplateColumns: '1fr 1fr' } : {}) }}>
            {(q.options || []).map((opt, idx) => (
              <div key={idx} style={{...styles.optCard, ...(isMobile ? styles.optCardMobile : {}), border: answers[i] === idx ? '2px solid #6366f1' : '1px solid #e2e8f0', background: answers[i] === idx ? '#f5f7ff' : '#fff'} } onClick={() => handleOptionSelect(idx)}>
                <span style={{...styles.optLabel, background: answers[i] === idx ? '#6366f1' : '#f1f5f9', color: answers[i] === idx ? '#fff' : '#1e293b'}}>{String.fromCharCode(65 + idx)}</span>
                <OptionContent value={opt} label={String.fromCharCode(65 + idx)} compactSpacing="half" />
              </div>
            ))}
          </div>
        ) : (
          <div style={styles.subjectiveFrame}>
            <div style={styles.uploadSectionTop}>
              <div style={styles.uploadActions}>
                <div style={{flex: 1}}>
                  <p style={styles.sectionTitle}>Handwritten Attachments (Photo/PDF)</p>
                  <button onClick={() => fileInputRef.current.click()} style={styles.uploadBtn}>Upload Media File</button>
                  {isCurrent && <input type="file" ref={fileInputRef} multiple accept="image/*, .pdf" style={{display:'none'}} onChange={handleFileUpload} />}
                </div>
                {!isMobile && (
                  <div style={{ ...styles.qrContainer, cursor: 'pointer', opacity: qrLoading ? 0.6 : 1 }} onClick={qrLoading ? undefined : openQrWindow}>
                    <div style={styles.qrBox}>
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#475569" strokeWidth="2">
                        <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" />
                        <line x1="14" y1="14" x2="14" y2="17" /><line x1="17" y1="14" x2="21" y2="14" /><line x1="17" y1="18" x2="17" y2="21" /><line x1="20" y1="17" x2="21" y2="21" />
                      </svg>
                    </div>
                    <div style={styles.qrText}>{qrLoading ? 'Opening...' : <>Scan to upload<br/>from phone</>}</div>
                  </div>
                )}
              </div>
              <div style={styles.previewStrip}>
                {(uploads[i] || []).map((file, fIdx) => (
                  <div key={fIdx} style={styles.thumbWindow} onClick={() => setSelectedPreview(file)}>
                    <button style={styles.delBtn} onClick={(e) => { e.stopPropagation(); handleFileUploadReset(fIdx); }} aria-label="Remove this file"><Icon name="close" size={12} /></button>
                    {file.type.includes('image') ? <img src={file.url} style={styles.thumbImg} alt="Thumbnail"/> : <div style={styles.pdfIcon}>PDF</div>}
                  </div>
                ))}
              </div>
            </div>
            <textarea style={styles.textArea} placeholder="Type your answer here..." value={answers[i] || ""} onChange={(e) => setAnswers({ ...answers, [i]: e.target.value })} />
          </div>
        )}
      </div>
    );
  };

  const question = questions[currentQ];
  const marks = question ? marksOfQuestion(question) : null;
  const isMarked = markedForReview.includes(currentQ);
  const isLastQuestion = currentQ === questions.length - 1;

  return (
    <div className="portalContainer" style={styles.portalContainer}>
      <style>{`.portalContainer button { font-family: inherit; } @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>

      {isSubmitting && (
        <div style={styles.submittingOverlay}>
          <div style={styles.spinnerCard}>
            <div style={styles.spinner}></div>
            <h3 style={{ color: '#000000', fontWeight: '900', marginTop: '22px', marginBottom: '8px', fontSize: '1.25rem' }}>Submitting your test...</h3>
            <p style={{ color: '#64748b', fontSize: '0.86rem', fontWeight: '500', margin: 0, lineHeight: '1.5' }}>
              {submitNote || "Please wait while we grade your responses. This will only take a moment."} Don't close this window.
            </p>
          </div>
        </div>
      )}

      {isMobile ? (
        <header style={styles.mobileHeaderBar}>
          <button onClick={() => setIsPaused(true)} style={styles.mobilePauseIcon} title="Pause" aria-label="Pause"><Icon name="pause" /></button>
          <div style={styles.mobileTitleBlock}>
            <div style={styles.mobileTimerText}>
              {isSectionalTimed ? formatTime(sectionTimeLeft) : formatTime(globalTimeLeft)}
            </div>
            <div style={styles.mobileTestName}>{shortTitle(data.title)}</div>
          </div>
          <button onClick={() => setShowDrawer(true)} style={styles.mobileHamburger} title="Question palette" aria-label="Question palette"><Icon name="menu" /></button>
        </header>
      ) : (
        <header style={styles.topBarStyle}>
          <div style={styles.headerLeft}>
            <div style={styles.testTitle}>
              <span title={shortTitle(data.title)} style={styles.testTitleText}>{shortTitle(data.title)}</span>
              {hasSections && question && <span title={question.sectionName} style={styles.sectionChip}>{question.sectionName}</span>}
            </div>
          </div>
          <div style={styles.headerRight}>
            {/* With sectional timing only the section's own time matters: time left from
                a section that was submitted early cannot be used any more. */}
            {isSectionalTimed ? (
              <div style={{...styles.timerBox, borderColor: '#ef4444', color: '#dc2626'}}>
                <span style={{...styles.timerLabel, color: '#dc2626'}}>SECTION TIME</span>
                <span>{formatTime(sectionTimeLeft)}</span>
              </div>
            ) : (
              <div style={styles.timerBox}>
                <span style={styles.timerLabel}>TIME LEFT</span>
                <span>{formatTime(globalTimeLeft)}</span>
              </div>
            )}
            <button onClick={() => setIsPaused(true)} style={styles.pauseBtn}><Icon name="pause" size={16} /> Pause</button>
            {!isSectionalTimed && <button onClick={() => setShowSummary(true)} style={styles.submitBtn}>Submit Test</button>}
          </div>
        </header>
      )}

      <div style={styles.mainLayout}>
        <div style={styles.questionSection}>
          <div style={{...styles.qInfoRow, ...(isMobile ? styles.qInfoRowMobile : {})}}>
            <span style={styles.qCount}>{isMobile ? 'Q. ' : 'Question '}<span style={{ color: '#6366f1' }}>{currentQ + 1}</span>{isMobile ? '/' : ' of '}{questions.length}</span>
            {marks && (
              <span style={styles.qMarks}>
                <span title="Marks for a right answer" style={{ color: '#16a34a' }}>{marks.plus}</span>
                {marks.minus && <span title="Marks lost for a wrong answer" style={{ color: '#dc2626' }}>{marks.minus}</span>}
              </span>
            )}
            <span title="Time spent on this question" style={styles.qTime}><Icon name="clock" size={16} />{formatTime(qStopwatch)}</span>
            <span style={{ flex: 1 }} />
            {renderReportButton()}
          </div>

          {/* Phones: the question follows the finger, the next one comes in beside it.
              In a paper with sectional timing only inside the section. */}
          {!question ? (
            <div style={{padding: '50px', textAlign: 'center', color: '#64748b', fontSize: '1.1rem', fontWeight: '600'}}>
              Loading the question...
            </div>
          ) : isMobile ? (
            <SwipePager index={currentQ} count={questions.length} renderPage={renderQuestion} onChange={setCurrentQ}
              canOpen={i => !isSectionalTimed || questions[i].sectionIndex === currentSectionIdx} pageStyle={{ paddingBottom: '80px' }} />
          ) : (
            <div style={styles.qContentScroll}>{renderQuestion(currentQ, true)}</div>
          )}

          {!isMobile && (
            <div style={styles.actionBar}>
              <button style={{...styles.actionBtn, ...(currentQ === 0 ? { opacity: 0.4, cursor: 'not-allowed' } : {})}} disabled={currentQ === 0} onClick={handlePrevNavigation}><Icon name="back" size={16} /> Previous</button>
              <button style={{...styles.actionBtn, ...styles.reviewBtn, ...(isMarked ? styles.mobileReviewBtnActive : {})}} onClick={toggleMarkReview}><Icon name="bookmark" size={15} /> {isMarked ? 'Unmark Review' : 'Mark for Review'}</button>
              <span style={{ flex: 1 }} />
              <button style={{...styles.actionBtn, ...styles.nextBtn}} onClick={handleNextNavigation}>{isLastQuestion ? 'Finish Test' : 'Save & Next'} <Icon name="next" size={16} /></button>
            </div>
          )}
        </div>

        {!isMobile && (
          <aside style={styles.paletteSection}>
            <div style={styles.palHeader}>Questions</div>
            <QuestionPalette groups={paletteGroups} currentIndex={currentQ} columns={5} background="#f8fafc" onPick={setCurrentQ} onPickSection={handleSectionSwitch} />
            {isSectionalTimed && (
              <div style={styles.drawerSubmitBar}>
                <button onClick={handleSubmitSection} style={styles.drawerSubmitBtn}>{submitSectionLabel}</button>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* --- 📱 MOBILE BOTTOM ACTION BAR --- */}
      {isMobile && (
        <div style={styles.mobileBottomBar}>
          <button
            style={{...styles.mobilePrevBtn, ...(currentQ === 0 ? {opacity: 0.4, cursor: 'not-allowed'} : {})}}
            disabled={currentQ === 0}
            onClick={handlePrevNavigation}
            aria-label="Previous question"
          >
            <Icon name="back" />
          </button>
          <button
            style={{...styles.mobileReviewBtn, ...(isMarked ? styles.mobileReviewBtnActive : {})}}
            onClick={toggleMarkReview}
          >
            {isMarked ? 'Unmark Review' : 'Mark for Review'}
          </button>
          <button style={styles.mobileNextBtn} onClick={handleNextNavigation}>
            {isLastQuestion ? 'Finish Test' : 'Save & Next'}
          </button>
        </div>
      )}

      {/* --- 📱 MOBILE TOAST --- */}
      {isMobile && toastMsg && (
        <div style={styles.toastBox}>{toastMsg}</div>
      )}

      {/* --- 📱 MOBILE DRAWER: section tabs + answered stats + palette grid + submit --- */}
      {isMobile && showDrawer && (
        <>
          <div style={styles.drawerOverlay} onClick={() => setShowDrawer(false)}></div>
          <div style={styles.drawerPanel}>
            <div style={styles.drawerHeader}>
              <strong>Question Palette</strong>
              <button onClick={() => setShowDrawer(false)} aria-label="Close" style={{background:'none', border:'none', padding:'4px', cursor:'pointer', color:'#64748b'}}><Icon name="close" size={20} /></button>
            </div>

            <div style={styles.drawerStatsBox}>
              <div style={styles.drawerStatRow}>
                <span>Answered Qs</span>
                <span style={{color:'#22c55e'}}>{attemptedCount}</span>
              </div>
              <div style={{...styles.drawerStatRow, borderBottom:'none'}}>
                <span>Unanswered Qs</span>
                <span style={{color:'#6366f1'}}>{unattemptedCount}</span>
              </div>
            </div>

            <QuestionPalette groups={paletteGroups} currentIndex={currentQ} columns={6} background="#fff"
              onPick={(i) => { setCurrentQ(i); setShowDrawer(false); }} onPickSection={handleSectionSwitch} />

            <div style={styles.drawerSubmitBar}>
              {isSectionalTimed
                ? <button onClick={handleSubmitSection} style={styles.drawerSubmitBtn}>{submitSectionLabel}</button>
                : <button onClick={() => { setShowDrawer(false); setShowSummary(true); }} style={styles.drawerSubmitBtn}>Submit Test</button>}
            </div>
          </div>
        </>
      )}

      {showSummary && (
        <div style={styles.overlay}>
          <div style={{...styles.modalSummary, ...(isMobile ? {width:'90vw', padding:'24px 20px'} : {})}}>
            <div style={styles.summaryTimerHeader}>Time left: <strong style={{color:'#ef4444'}}>{formatTime(isSectionalTimed ? sectionTimeLeft : globalTimeLeft)}</strong></div>
            <h2 style={{margin:'20px 0'}}>Submit your test?</h2>
            <div style={styles.summaryGrid}>
              <div style={styles.sumCard}><span>Total questions</span><strong>{questions.length}</strong></div>
              <div style={styles.sumCard}><span>Answered</span><strong style={{color:'#22c55e'}}>{attemptedCount}</strong></div>
              <div style={styles.sumCard}><span>Not answered</span><strong style={{color:'#64748b'}}>{unattemptedCount}</strong></div>
              <div style={styles.sumCard}><span>Marked for review</span><strong style={{color:'#f59e0b'}}>{reviewCount}</strong></div>
            </div>
            {Object.values(uploads).some(files => files?.length) && (
              <p style={{ margin: '18px 0 0', fontSize: '0.82rem', lineHeight: 1.5, color: '#64748b', fontWeight: 500 }}>
                The photos you uploaded may not be found in the analysis of this test later, but your analysis will remain intact.
              </p>
            )}
            <div style={{marginTop:'35px', display:'flex', gap:'12px'}}>
              <button onClick={() => setShowSummary(false)} style={{...styles.secBtnSmall, flex:1, height:'48px'}}>Review Questions</button>
              <button onClick={handleFinalSubmit} disabled={isSubmitting} style={{...styles.priBtn, flex:1.5, fontSize:'1rem', ...(isSubmitting ? {opacity:0.6, cursor:'not-allowed'} : {})}}>Submit Test</button>
            </div>
          </div>
        </div>
      )}

      {isPaused && (
        <TestBox
          title={pauseLimit ? 'This test cannot be paused' : 'Test paused'}
          text={pauseLimit || 'Do you want to save this test and finish it later?'}
          note={!pauseLimit && questions.some(isWritten) ? "Photos you uploaded are not saved. You will have to upload them again when you continue." : null}
          actions={[
            { label: isSavingForLater ? 'Saving...' : 'Save for later', onClick: handleSaveForLater, disabled: isSavingForLater || !!pauseLimit, primary: !pauseLimit },
            { label: 'Continue test', onClick: () => setIsPaused(false), primary: !!pauseLimit }
          ]}
        />
      )}

      {askSubmitSection && !isPaused && sectionNow && (
        <TestBox
          title={isLastSection ? 'Submit section and test?' : 'Submit this section?'}
          text={isLastSection
            ? 'This is the last section. Your whole test will be submitted.'
            : `You cannot come back to "${sectionNow.name}". The next section, "${data.sections[currentSectionIdx + 1].name}", starts right away.`}
          actions={[
            { label: isLastSection ? 'Submit Section and Test' : 'Submit Section', onClick: () => handleSectionTimeout(), primary: true },
            { label: 'Go back', onClick: closeAskSubmitSection }
          ]}
        />
      )}

      {sectionOver && (
        <TestBox
          title="Section time is over"
          text={`The time for "${sectionOver.name}" is over. Next section: "${sectionOver.next}".`}
          actions={[{ label: 'Start next section', onClick: () => setSectionOver(null), primary: true }]}
        />
      )}

      {selectedPreview && (
        <div style={styles.fullPreview} onClick={() => setSelectedPreview(null)}>
           <div style={styles.prevContent} onClick={e=>e.stopPropagation()}>
             {selectedPreview.type.includes('image') ? <img src={selectedPreview.url} style={styles.fullImg} /> : <iframe src={selectedPreview.url} style={styles.pdfFrame} />}
             <button style={styles.closeBtn} onClick={() => setSelectedPreview(null)}>Close Window</button>
           </div>
        </div>
      )}

      {/* 📱 QR upload window — open for a few minutes at a time, per question */}
      {qrOpen && (
        <div style={styles.qrOverlay}>
          <div style={styles.qrModal}>
            <h3 style={styles.qrModalTitle}>Upload from your phone</h3>
            <p style={styles.qrModalSub}>
              Scan this code, then photograph your answer for Question {currentQ + 1}.
            </p>

            <div style={styles.qrCodeFrame}>
              <QRCodeCanvas
                value={`${window.location.origin}/m-upload?t=${qrToken}`}
                size={190}
                level="M"
                includeMargin
              />
            </div>

            <div style={styles.qrTimerRow}>
              <span style={styles.qrTimerLabel}>Closes in</span>
              <span style={{ ...styles.qrTimerValue, color: qrSecondsLeft <= 30 ? '#dc2626' : '#7065BA' }}>
                {Math.floor(qrSecondsLeft / 60)}:{String(qrSecondsLeft % 60).padStart(2, '0')}
              </span>
            </div>

            <div style={styles.qrStatusBox}>
              {qrReceivedCount === 0
                ? 'Waiting for photos...'
                : `${qrReceivedCount} photo${qrReceivedCount === 1 ? '' : 's'} received`}
            </div>

            <button style={styles.qrFinishBtn} onClick={() => closeQrWindow(true)}>Finish Uploading</button>

            <p style={styles.qrFootNote}>
              Photos appear here within a few seconds. You can reopen the code any time if you need to send more.
            </p>
          </div>
        </div>
      )}

      {qrError && !qrOpen && (
        <div style={styles.qrErrorToast}>{qrError}</div>
      )}

      {reports.target && <ReportDialog target={reports.target} onClose={reports.close} onReported={reports.markReported} />}
    </div>
  );
};

const styles = { 
  // fixed: the app's own margins around a page must not push the buttons off the screen
  portalContainer: { position: 'fixed', inset: 0, zIndex: 40, display: 'flex', flexDirection: 'column', background: '#fff', overflow: 'hidden' }, 
  topBarStyle: { height:'56px', borderBottom:'1px solid #e2e8f0', display:'flex', alignItems:'center', justifyContent:'space-between', gap:'20px', padding:'0 24px', flexShrink:0 },
  headerLeft: { flex:1, minWidth:0 },
  testTitle: { display:'flex', alignItems:'center', gap:'10px', minWidth:0, whiteSpace:'nowrap', fontWeight:'800', fontSize:'1.05rem', color:'#1e293b' },
  testTitleText: { minWidth:0, overflow:'hidden', textOverflow:'ellipsis' },
  sectionChip: { flexShrink:0, maxWidth:'45%', overflow:'hidden', textOverflow:'ellipsis', fontSize:'0.82rem', background:'#e0e7ff', color:'#4338ca', padding:'3px 9px', borderRadius:'6px' },
  headerRight: { display:'flex', alignItems:'center', gap:'12px', flexShrink:0, whiteSpace:'nowrap' },
  timerBox: { background:'#f8fafc', border:'1px solid #e2e8f0', padding:'5px 14px', borderRadius:'8px', textAlign:'center', minWidth:'100px', lineHeight:1.25, fontWeight:'800', fontVariantNumeric:'tabular-nums', color:'#1e293b' },
  timerLabel: { fontSize:'0.6rem', color:'#64748b', display:'block', fontWeight:'800' },
  pauseBtn: { display:'flex', alignItems:'center', gap:'6px', padding:'8px 15px', borderRadius:'8px', border:'1px solid #e2e8f0', background:'#fff', color:'#1e293b', cursor:'pointer', fontWeight:'700' },
  submitBtn: { padding:'10px 20px', borderRadius:'8px', background:'#22c55e', color:'#fff', border:'none', cursor: 'pointer', fontWeight:'800' }, 
  secBtnSmall: { background: '#fff', border: '1px solid #e2e8f0', padding: '8px 15px', borderRadius: '8px', color: '#64748b', fontWeight: '700', cursor: 'pointer', fontSize: '0.8rem' }, 
  priBtn: { background: '#6366f1', color: '#fff', border: 'none', padding: '10px 25px', borderRadius: '10px', fontWeight: '800', cursor: 'pointer' }, 
  mainLayout: { display:'flex', flex:1, overflow:'hidden' }, 
  questionSection: { flex:1, display:'flex', flexDirection:'column', overflow:'hidden' }, 
  qContentScroll: { flex: 1, overflowY: 'auto' }, 
  qInnerFrame: { padding:'22px 32px', maxWidth:'900px', width:'100%' },
  qText: { fontSize:'1.125rem', lineHeight:'1.5', color:'#1e293b', marginBottom:'20px', fontWeight:'500' },
  optionsGrid: { display:'grid', gap:'9px' },
  optCard: { padding:'10px 14px', borderRadius:'12px', cursor:'pointer', display:'flex', alignItems:'center', gap:'15px', transition:'0.2s' },
  optLabel: { flexShrink:0, width:'32px', height:'32px', borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'800', fontSize:'0.85rem' }, 
  subjectiveFrame: { background:'#f8fafc', padding:'25px', borderRadius:'15px', border:'1px solid #e2e8f0', display:'flex', flexDirection:'column', gap:'20px' }, 
  uploadSectionTop: { paddingBottom:'20px', borderBottom:'1px solid #e2e8f0' }, 
  textArea: { width:'100%', height:'250px', border:'none', background:'transparent', outline:'none', fontFamily:'inherit', color:'#1e293b', fontSize:'1.05rem', resize:'none', padding:'10px' }, 
  uploadActions: { display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'15px' }, 
  sectionTitle: { margin:'0 0 10px 0', fontWeight:'700', color:'#475569', fontSize:'0.9rem' }, 
  uploadBtn: { background:'#1e293b', color:'#fff', border:'none', padding:'8px 15px', borderRadius:'8px', cursor:'pointer', fontWeight:'700', fontSize:'0.8rem' }, 
  qrContainer: { display:'flex', alignItems:'center', gap:'10px', borderLeft:'2px solid #e2e8f0', paddingLeft:'15px' }, 
  qrBox: { width:'40px', height:'40px', background:'#fff', border:'1px solid #ccc', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'bold', fontSize:'0.7rem' }, 
  qrText: { fontSize:'0.6rem', color:'#64748b', fontWeight:'700' }, 
  qrOverlay: { position:'fixed', inset:0, background:'rgba(15,23,42,0.55)', backdropFilter:'blur(3px)', zIndex:999999, display:'flex', alignItems:'center', justifyContent:'center' },
  qrModal: { background:'#fff', borderRadius:'20px', padding:'28px', width:'92%', maxWidth:'380px', textAlign:'center', boxShadow:'0 24px 60px rgba(0,0,0,0.18)' },
  qrModalTitle: { color:'#0f172a', fontSize:'1.15rem', fontWeight:'900', margin:'0 0 6px 0' },
  qrModalSub: { color:'#64748b', fontSize:'0.84rem', fontWeight:'500', margin:'0 0 18px 0', lineHeight:'1.5' },
  qrCodeFrame: { display:'inline-flex', padding:'10px', background:'#fff', border:'1px solid #e2e8f0', borderRadius:'14px', marginBottom:'16px' },
  qrTimerRow: { display:'flex', alignItems:'center', justifyContent:'space-between', background:'#f1f5f9', borderRadius:'10px', padding:'9px 14px', marginBottom:'12px' },
  qrTimerLabel: { color:'#64748b', fontSize:'0.8rem', fontWeight:'600' },
  qrTimerValue: { fontSize:'1rem', fontWeight:'800', fontVariantNumeric:'tabular-nums' },
  qrStatusBox: { background:'#eef2ff', border:'1px solid #c7d2fe', borderRadius:'10px', padding:'10px', color:'#4338ca', fontSize:'0.84rem', fontWeight:'700', marginBottom:'14px' },
  qrFinishBtn: { width:'100%', background:'#0f172a', color:'#fff', border:'none', borderRadius:'11px', padding:'13px', fontSize:'0.9rem', fontWeight:'700', cursor:'pointer' },
  qrFootNote: { color:'#94a3b8', fontSize:'0.74rem', fontWeight:'500', lineHeight:'1.5', margin:'12px 0 0 0' },
  qrErrorToast: { position:'fixed', bottom:'24px', left:'50%', transform:'translateX(-50%)', background:'#fef2f2', border:'1px solid #fecaca', color:'#b91c1c', padding:'12px 18px', borderRadius:'10px', fontSize:'0.84rem', fontWeight:'700', zIndex:999999 },
  previewStrip: { display:'flex', gap:'10px', overflowX:'auto', padding:'5px 0' }, 
  thumbWindow: { width:'80px', height:'100px', background:'#fff', border:'1px solid #ddd', borderRadius:'6px', position:'relative', overflow:'hidden', flexShrink:0 }, 
  thumbImg: { width:'100%', height:'100%', objectFit:'cover' }, 
  pdfIcon: { height:'100%', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'bold', fontSize:'0.7rem', color:'#64748b' }, 
  delBtn: { position:'absolute', top:0, right:0, background:'#dc2626', color:'#fff', border:'none', width:'22px', height:'22px', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' },
  paletteSection: { width:'280px', background:'#f8fafc', borderLeft:'1px solid #e2e8f0', display:'flex', flexDirection:'column' }, 
  palHeader: { padding:'12px 16px', fontWeight:'800', color:'#1e293b', borderBottom:'1px solid #e2e8f0', flexShrink:0 },

  // --- LINE ABOVE THE QUESTION (number, marks, time, report) ---
  qInfoRow: { display:'flex', alignItems:'center', gap:'18px', padding:'7px 32px', borderBottom:'1px solid #e2e8f0', flexShrink:0, whiteSpace:'nowrap', fontSize:'0.85rem', fontWeight:'700', color:'#64748b' },
  qInfoRowMobile: { gap:'12px', padding:'7px 16px', fontSize:'0.8rem' },
  qCount: { color:'#1e293b', fontWeight:'800' },
  qMarks: { display:'flex', gap:'8px' },
  qTime: { display:'flex', alignItems:'center', gap:'5px', fontVariantNumeric:'tabular-nums' },

  // --- LAPTOP: BUTTONS BELOW THE QUESTION ---
  actionBar: { display:'flex', alignItems:'center', gap:'clamp(6px, 0.9vw, 12px)', padding:'10px clamp(14px, 2.4vw, 32px)', borderTop:'1px solid #e2e8f0', flexShrink:0 },
  actionBtn: { height:'42px', padding:'0 clamp(10px, 1.5vw, 20px)', display:'flex', alignItems:'center', gap:'6px', whiteSpace:'nowrap', borderRadius:'10px', border:'1px solid #6366f1', background:'#fff', color:'#6366f1', fontWeight:'800', fontSize:'0.88rem', cursor:'pointer' },
  reviewBtn: { borderColor:'#f59e0b', color:'#b45309' },
  nextBtn: { background:'#6366f1', color:'#fff', padding:'0 clamp(12px, 1.9vw, 26px)' },
  overlay: { position:'fixed', inset:0, background:'rgba(15, 23, 42, 0.9)', zIndex:100, display:'flex', alignItems:'center', justifyContent:'center' }, 
  modalSummary: { background:'#fff', padding:'35px', borderRadius:'24px', width:'520px', textAlign:'center' }, 
  summaryTimerHeader: { background:'#fef2f2', padding:'10px', borderRadius:'10px', fontSize:'1.1rem', fontWeight:'800', marginBottom:'10px', border:'1px solid #fee2e2' }, 
  summaryGrid: { display:'grid', gridTemplateColumns:'1fr 1fr', gap:'15px', marginTop:'20px', textAlign:'left' }, 
  sumCard: { padding:'15px', background:'#f8fafc', borderRadius:'12px', display:'flex', flexDirection:'column', gap:'5px', border:'1px solid #e2e8f0' }, 
  fullPreview: { position:'fixed', inset:0, background:'rgba(0,0,0,0.95)', zIndex:200, display:'flex', alignItems:'center', justifyContent:'center' }, 
  prevContent: { position:'relative', maxWidth:'90vw', maxHeight:'90vh' }, 
  fullImg: { maxWidth:'100%', maxHeight:'85vh', borderRadius:'12px', border:'4px solid #fff' }, 
  pdfFrame: { width:'80vw', height:'80vh', background:'#fff' }, 
  closeBtn: { position:'absolute', top:'-50px', right:0, background:'#fff', padding:'8px 20px', borderRadius:'8px', fontWeight:'800', cursor:'pointer', border:'none' },
  submittingOverlay: { position: 'fixed', inset: 0, background: 'rgba(255, 255, 255, 0.75)', backdropFilter: 'blur(10px)', zIndex: 99999, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  spinnerCard: { background: '#ffffff', padding: '40px', borderRadius: '24px', border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(0,0,0,0.06)', width: '90%', maxWidth: '460px', textAlign: 'center' },
  spinner: { width: '50px', height: '50px', border: '5px solid #f1f5f9', borderTop: '5px solid #6366f1', borderRadius: '50%', margin: '0 auto', animation: 'spin 1s linear infinite' },

  // --- 📱 MOBILE HEADER ---
  mobileHeaderBar: { height: '54px', padding: '0 15px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', borderBottom: '1px solid #e2e8f0', flexShrink: 0 },
  mobilePauseIcon: { width: '38px', height: '38px', borderRadius: '50%', border: '1px solid #e2e8f0', background: '#fff', color: '#1e293b', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: 'pointer' },
  mobileTitleBlock: { flex: 1, textAlign: 'center', overflow: 'hidden' },
  mobileTimerText: { fontWeight: '800', fontSize: '1rem', color: '#1e293b' },
  mobileTestName: { fontSize: '0.7rem', color: '#64748b', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  mobileHamburger: { width: '38px', height: '38px', borderRadius: '8px', border: '1px solid #e2e8f0', background: '#fff', color: '#1e293b', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: 'pointer' },

  // --- 📱 MOBILE PER-QUESTION INFO ROW ---

  // --- 📱 MOBILE QUESTION CONTENT OVERRIDES ---
  qInnerFrameMobile: { padding: '14px 16px', maxWidth: '100%' },
  qTextMobile: { fontSize: '1.05rem', marginBottom: '16px' },
  optCardMobile: { padding: '10px 12px' },

  // --- 📱 MOBILE BOTTOM ACTION BAR ---
  mobileBottomBar: { position: 'fixed', bottom: 0, left: 0, right: 0, background: '#fff', borderTop: '1px solid #e2e8f0', padding: '10px 12px', display: 'flex', gap: '8px', alignItems: 'center', zIndex: 60 },
  mobilePrevBtn: { width: '44px', height: '46px', borderRadius: '12px', border: '1px solid #e2e8f0', background: '#fff', color: '#475569', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, cursor: 'pointer' },
  mobileReviewBtn: { flex: '1 1 0', minWidth: 0, height: '46px', borderRadius: '12px', border: '2px solid #f59e0b', background: '#fff', color: '#b45309', fontWeight: '800', fontSize: '0.78rem', padding: '0 4px', cursor: 'pointer' },
  mobileReviewBtnActive: { background: '#f59e0b', color: '#fff' },
  mobileNextBtn: { flex: '1.3 1 0', minWidth: 0, height: '46px', borderRadius: '12px', background: '#6366f1', color: '#fff', border: 'none', fontWeight: '800', fontSize: '0.85rem', cursor: 'pointer' },

  // --- 📱 TOAST ---
  toastBox: { position: 'fixed', bottom: '78px', left: '50%', transform: 'translateX(-50%)', background: 'rgba(15,23,42,0.92)', color: '#fff', padding: '8px 18px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: '600', zIndex: 70, whiteSpace: 'nowrap' },

  // --- 📱 MOBILE DRAWER ---
  drawerOverlay: { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 150 },
  drawerPanel: { position: 'fixed', top: 0, right: 0, bottom: 0, width: '82vw', maxWidth: '340px', background: '#fff', zIndex: 151, display: 'flex', flexDirection: 'column', boxShadow: '-10px 0 30px rgba(0,0,0,0.15)' },
  drawerHeader: { padding: '18px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 },
  drawerStatsBox: { margin: '8px 16px', border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden', flexShrink: 0 },
  drawerStatRow: { display: 'flex', justifyContent: 'space-between', padding: '10px 14px', fontSize: '0.85rem', fontWeight: '700', borderBottom: '1px solid #f1f5f9' },
  drawerSubmitBar: { padding: '14px 16px', borderTop: '1px solid #e2e8f0', flexShrink: 0 },
  drawerSubmitBtn: { width: '100%', padding: '14px', borderRadius: '10px', background: '#6366f1', color: '#fff', border: 'none', fontWeight: '800', fontSize: '0.95rem', cursor: 'pointer' }
};

export default TestPortal;