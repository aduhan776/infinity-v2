import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../supabaseClient'; 
import { authFetch } from '../utils/apiClient';
import LatexText from '../components/LatexText';
import { QRCodeCanvas } from 'qrcode.react';
import { saveToLocalStore, deleteFromLocalStore, getFromLocalStore } from '../utils/localDb';
import { registerOverlay, unregisterOverlay } from '../utils/backStack';
import { ReportButton, ReportDialog } from '../components/ReportQuestion';
import useQuestionReports from '../hooks/useQuestionReports';
import { reportKey } from '../utils/questionReports';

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

// 🧭 STEP C: LOCAL-ONLY AUTOSAVE (crash/reload recovery)
// Separate from "Save for Later" — this is invisible plumbing, not a
// user-facing draft. Own storage key per test, self-clears on clean submit
// or deliberate Save-for-Later/exit, never appears in Library.
const AUTOSAVE_KEY_PREFIX = 'infinity_autosave_';

const readAutosave = (testId) => {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY_PREFIX + testId);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    console.error("Failed to parse autosave snapshot:", e);
    return null;
  }
};

const writeAutosave = (testId, snapshot) => {
  try {
    localStorage.setItem(AUTOSAVE_KEY_PREFIX + testId, JSON.stringify(snapshot));
  } catch (e) {
    // Text-only payload, should essentially never hit quota — fail silently,
    // autosave is a convenience layer, not a critical path.
    console.error("Autosave write failed:", e);
  }
};

const clearAutosave = (testId) => {
  try {
    localStorage.removeItem(AUTOSAVE_KEY_PREFIX + testId);
  } catch (e) {
    console.error("Failed to clear autosave snapshot:", e);
  }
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
  // 🧭 STEP B: FETCH-BY-ID RESOLUTION
  // Normal in-app flow: testData arrives as a prop (from App.jsx's
  // currentTestData), nothing changes for that path.
  // Reload / direct URL hit: testData prop is null (App.jsx lost its
  // in-memory state on remount), but the URL still has :testId — so we
  // resolve it ourselves from the same sources the rest of the app already
  // uses (IndexedDB for AI Labs tests, /api/tests/load for Test Series /
  // mock_tests). Only runs when testData wasn't already provided.
  const { testId: urlTestId } = useParams();
  const propHasQuestions = hasPlayableQuestions(testData);
  const [resolvedTestData, setResolvedTestData] = useState(propHasQuestions ? testData : null);
  const [resolveError, setResolveError] = useState(null);
  const [isResolving, setIsResolving] = useState(!propHasQuestions);

  useEffect(() => {
    // If App.jsx already handed us the full test (normal navigation), just use it.
    // A prop without questions (summary/attempt row) falls through and is
    // resolved by id below, exactly like a reload / direct URL.
    if (propHasQuestions) {
      setResolvedTestData(testData);
      setIsResolving(false);
      setResolveError(null);
      return;
    }
    // No prop data — this is a reload/direct-URL case. Resolve from urlTestId.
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
        // 🧭 DRAFT-FIRST RESOLUTION — before treating urlTestId as a fresh
        // test to load, check whether a paused draft exists for it. Same
        // device (IndexedDB has it, from this test's own 800ms/12s local
        // autosave) resolves instantly, no network needed. A different
        // device (or IndexedDB cleared) falls back to Supabase, which the
        // 60s background sync / immediate Pause-sync keep current. Only
        // once neither has a draft do we fall through to loading a FRESH
        // test below (AI Labs blueprint or mock_tests/Test Series row).
        const localDraft = await getFromLocalStore("test_sessions", urlTestId).catch(() => null);
        if (cancelled) return;
        if (localDraft && localDraft.status === 'draft' && !hasPlayableQuestions(localDraft)) {
          // A draft saved from an empty paper (the old reattempt bug) can't be
          // resumed — drop it so it stops shadowing the real test.
          await deleteFromLocalStore("test_sessions", urlTestId).catch(() => {});
        } else if (localDraft && localDraft.status === 'draft') {
          setResolvedTestData({
            id: localDraft.test_id,
            title: localDraft.title,
            status: 'draft',
            time: localDraft.time,
            questions: localDraft.questions,
            questions_list: localDraft.questions_list,
            sections: localDraft.sections,
            hasSectionalTiming: localDraft.hasSectionalTiming || false,
            mode: localDraft.mode,
            // Resume-specific fields — picked up by the existing
            // hasRestoredRef effect below via its `data.status === 'draft'`
            // branch, the same path Library's "Resume Session" already uses.
            answers: localDraft.answers || {},
            uploads: localDraft.uploads || {},
            timeTracker: localDraft.time_tracker || {},
            lastIndex: localDraft.lastIndex || 0,
            currentSectionIdx: localDraft.currentSectionIdx || 0,
            markedForReview: localDraft.markedForReview || [],
            rawSeconds: localDraft.raw_seconds,
            sectionTimeLeft: localDraft.sectionTimeLeft
          });
          setIsResolving(false);
          return;
        }

        try {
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
              sectionTimeLeft: meta.sectionTimeLeft
            });
            setIsResolving(false);
            return;
          }
          // 404 / no draft found — fall through to loading a fresh test below.
        } catch (draftErr) {
          // Network hiccup checking for a cloud draft — don't block the
          // student from at least getting a fresh copy of the test below.
          console.warn("Cloud draft check failed (non-blocking):", draftErr);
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
        const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/load?testId=${encodeURIComponent(urlTestId)}&reveal=false`);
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
  }, [urlTestId, testData]);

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
  // Set true only by a genuine submit or Save-for-Later — used by the
  // unmount cleanup below to know autosave was already handled, so it
  // doesn't need to (and shouldn't) also try to clear it again.
  const intentionalExitRef = useRef(false);

  // True once the real test is loaded (never for the placeholder data used while resolving).
  const draftSaveReadyRef = useRef(false);
  // Latest draft writers, so the unmount cleanup (which only re-runs on data.id) never uses stale closures.
  const latestDraftWritersRef = useRef({ writeLibraryVisibleDraft: null, syncDraftToCloud: null });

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
  // behind. The modal's "No, Resume Active Session" CLICK re-arms the guard,
  // and a click is user activation, so that re-push is safe: Chromium marks
  // the entry a no-activation push came from as skippable, which is why a
  // marker must never be pushed in response to a Back press.
  //
  // Guards registered at mount must stay single: StrictMode's dev
  // double-mount leaves a dead marker under any nested pair, which swallows
  // the next Back press.
  useEffect(() => {
    if (isPaused || isResolving || resolveError) return; // only guard the real, interactive test screen
    const innerId = registerOverlay(() => setIsPaused(true));
    return () => unregisterOverlay(innerId);
  }, [isPaused, isResolving, resolveError]);

  // 🚩 Report window for the current question + which ones are already reported.
  // It shuts itself when the test is being submitted (time over).
  const reports = useQuestionReports(!isResolving && !resolveError, isSubmitting);

  // --- 📱 MOBILE UI STATES ---
  const isMobile = useIsMobile();
  const [showDrawer, setShowDrawer] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);
  const toastTimerRef = useRef(null);
  const touchStartXRef = useRef(null);
  const touchStartYRef = useRef(null);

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
  const [sectionTimeLeft, setSectionTimeLeft] = useState(() => {
    if (data.sectionTimeLeft !== undefined && data.sectionTimeLeft !== null) return data.sectionTimeLeft;
    if (hasSections && isSectionalTimed && data.sections[0]) {
      return data.sections[0].time * 60;
    }
    return (data.time || 180) * 60;
  });

  // --- STOPWATCH STATES ---
  const [timeTracker, setTimeTracker] = useState({}); 
  const [qStopwatch, setQStopwatch] = useState(0);    

  const stateRef = useRef({ answers, uploads, globalTimeLeft, sectionTimeLeft, currentSectionIdx, timeTracker, questions, isSubmitting });
  useEffect(() => {
    stateRef.current = { answers, uploads, globalTimeLeft, sectionTimeLeft, currentSectionIdx, timeTracker, questions, isSubmitting };
  }, [answers, uploads, globalTimeLeft, sectionTimeLeft, currentSectionIdx, timeTracker, questions, isSubmitting]);

  // --- 3. PERSISTENCE RESUME SNAPSHOTS ---
  // 🧭 REQUIREMENT: autosave should ONLY ever resume a genuine reload — not
  // a fresh open of the same test (e.g. leaving without submitting/saving,
  // then starting the same test again from Test Series should start clean,
  // not silently continue the old attempt). Same technique as BrainFeed:
  // sessionStorage is unique per browser tab and survives a same-tab
  // reload, but disappears when the tab actually closes/navigates fresh —
  // so its presence is what tells "reload" apart from "fresh open."
  const TEST_TAB_MARKER_KEY = 'infinity_testportal_active_tab_' ;
  const hasRestoredRef = useRef(false);
  useEffect(() => {
    if (isResolving || hasRestoredRef.current) return;
    hasRestoredRef.current = true;
    try {
      const isSameTabReload = sessionStorage.getItem(TEST_TAB_MARKER_KEY + data.id) === '1';

      // 🧭 STEP C: autosave (silent, per-reload recovery) takes priority —
      // it's the most recent snapshot of exactly where the student was,
      // written automatically without them having to do anything. Only
      // trusted on a genuine same-tab reload — see note above.
      const autosaved = isSameTabReload ? readAutosave(data.id) : null;
      if (autosaved) {
        setAnswers(autosaved.answers || {});
        setUploads(autosaved.uploads || {});
        setGlobalTimeLeft(autosaved.rawSeconds !== undefined && autosaved.rawSeconds !== null ? autosaved.rawSeconds : globalTimeLeft);
        setSectionTimeLeft(autosaved.sectionTimeLeft !== undefined ? autosaved.sectionTimeLeft : sectionTimeLeft);
        setCurrentSectionIdx(autosaved.currentSectionIdx || 0);
        setCurrentQ(autosaved.lastIndex || 0);
        setTimeTracker(autosaved.timeTracker || {});
        setMarkedForReview(autosaved.markedForReview || []);
        return;
      }

      // Not a reload (or no autosave existed) — any leftover autosave from a
      // previous, abandoned attempt at this same test is now stale. Clear it
      // so it can never accidentally resurface on some later reload.
      clearAutosave(data.id);

      const savedDrafts = JSON.parse(localStorage.getItem('infinity_saved_for_later')) || [];
      const currentDraft = savedDrafts.find(d => d.id === data.id);
      // Fallback: if this device's localStorage doesn't have a matching cached
      // draft (e.g. it was auto-cleaned, evicted by the browser, or the
      // original save hit a storage quota limit), fall back to whatever was
      // passed in directly via testData — this is what Library's "Resume
      // Session" button now provides straight from IndexedDB.
      const sourceDraft = currentDraft || (data.status === 'draft' ? data : null);
      if (sourceDraft) {
        setAnswers(sourceDraft.answers || {});
        setUploads(sourceDraft.uploads || {});
        setGlobalTimeLeft(sourceDraft.rawSeconds !== undefined && sourceDraft.rawSeconds !== null ? sourceDraft.rawSeconds : globalTimeLeft);
        setSectionTimeLeft(sourceDraft.sectionTimeLeft !== undefined ? sourceDraft.sectionTimeLeft : sectionTimeLeft);
        setCurrentSectionIdx(sourceDraft.currentSectionIdx || 0);
        setCurrentQ(sourceDraft.lastIndex || 0);
        setTimeTracker(sourceDraft.timeTracker || {});
        setMarkedForReview(sourceDraft.markedForReview || []);
      } else {
        // 🐛 FIX: no autosave, no draft — a genuinely fresh start. globalTimeLeft
        // was initialized off the fallback placeholder data on first render
        // (before fetch-by-id resolved), so it needs to be corrected to the
        // real test's duration now that data.id/data.time are the real values.
        setGlobalTimeLeft(data.rawSeconds !== undefined && data.rawSeconds !== null ? data.rawSeconds : (data.time || 180) * 60);
      }
    } catch (e) {
      console.error("Failed to parse local draft backup:", e);
    }
  }, [isResolving, data.id]);

  // Mark this tab as "actively running this specific test" for as long as
  // it's in progress — this is what lets a same-tab reload be told apart
  // from a fresh open of the same test later. Set as soon as we know the
  // real test id (not the placeholder), matching the same isResolving gate
  // as everything else here.
  useEffect(() => {
    if (isResolving) return;
    sessionStorage.setItem(TEST_TAB_MARKER_KEY + data.id, '1');
  }, [isResolving, data.id]);

  // 🧭 REQUIREMENT: if the student leaves this screen any way OTHER than a
  // real submit or explicit Save-for-Later (browser back navigating all the
  // way away, closing the tab, etc.), nothing should be left resumable —
  // the marker AND the autosave both need to disappear so a later fresh
  // open of the same test starts clean, not mid-way through the old
  // attempt. Both intentional exits (handleFinalSubmit, handleSaveForLater)
  // already clear the autosave themselves before calling onExit — this
  // cleanup only fires on unmount, and only removes the *tab marker*, not
  // the autosave content itself. That ordering matters: if a genuine exit
  // already cleared the autosave, there's nothing left to accidentally
  // resurrect; if the student instead just navigated away without
  // submitting/saving, the marker disappearing means a future fresh open
  // won't trust whatever (now-stale) autosave might still be sitting there
  // — the same-tab-reload check above only trusts the marker, not the
  // autosave's mere presence, so removing the marker is sufficient and the
  // autosave content is left to be naturally overwritten or ignored later.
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
      if (isRealPageUnloadRef.current) return; // genuine reload/close — keep marker + autosave + background draft intact (tab-close should leave a resumable Library draft, by design)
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
        clearAutosave(data.id);
        // Leaving without submitting keeps progress resumable: if the student answered anything,
        // write a final draft (IndexedDB + cloud). Never delete here. In-app navigation does not
        // cancel these requests. Nothing answered = nothing saved (no empty drafts).
        const hasProgress = Object.values(stateRef.current.answers || {}).some(v => v !== undefined && v !== null && v !== '');
        if (draftSaveReadyRef.current && hasProgress) {
          const { writeLibraryVisibleDraft: writeLocal, syncDraftToCloud: writeCloud } = latestDraftWritersRef.current;
          if (writeLocal) writeLocal();
          if (writeCloud) writeCloud();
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
    };
  }, [data.id, currentQ, markedForReview]);

  // 🧭 REQUIREMENT: if the student closes the tab/window mid-test, it should
  // show up as a paused draft in Library — same as pressing "Save for
  // Later" manually. Library reads drafts from IndexedDB (test_sessions,
  // status: 'draft'), and that write is async — beforeunload can't reliably
  // wait for async work to finish before the tab actually closes. So instead
  // of trying to catch the close event itself, we keep an IndexedDB draft
  // record continuously up to date throughout the test (same cadence as the
  // existing autosave). By the time a tab-close happens, the draft sitting
  // in IndexedDB is already current — nothing needs to race the unload.
  // A real submit is the ONLY thing that removes this record (see
  // handleFinalSubmit); every other way of leaving — tab close, browser Back,
  // switching routes in-app — deliberately leaves it behind as a resumable
  // paused draft, as long as at least one question was answered.
  const writeLibraryVisibleDraft = useCallback(async () => {
    if (stateRef.current.isSubmitting) return;
    const snapshot = stateRef.current;
    try {
      await saveToLocalStore("test_sessions", {
        id: data.id,
        test_id: data.id,
        title: data.title,
        status: 'draft',
        lastIndex: currentQ,
        currentSectionIdx: snapshot.currentSectionIdx,
        answers: snapshot.answers,
        timeTracker: snapshot.timeTracker,
        time_tracker: snapshot.timeTracker,
        markedForReview: markedForReview,
        score: 'Drafted',
        accuracy: 0,
        time_left: Math.floor(snapshot.globalTimeLeft / 60),
        raw_seconds: snapshot.globalTimeLeft,
        sectionTimeLeft: snapshot.sectionTimeLeft,
        date: new Date().toLocaleDateString(),
        created_at: new Date().getTime(),
        time: data.time || 180,
        questions: data.questions,
        questions_list: data.questions_list,
        sections: data.sections,
        hasSectionalTiming: data.hasSectionalTiming,
        mode: data.mode
      });
    } catch (e) {
      console.error("Background draft write failed:", e);
    }
  }, [data, currentQ, markedForReview]);

  // 🧭 CLOUD DRAFT SYNC — separate cadence from the IndexedDB draft above on
  // purpose. IndexedDB stays on the fast 800ms/12s cadence (same-device
  // crash/reload recovery, effectively free — it's local disk). This one
  // pushes the same draft to Supabase (test_sessions, status:'draft') every
  // 60s in the background, so a silent tab-close (no explicit Pause) still
  // leaves a resumable draft reachable from a different device — at most 60s
  // stale, which is an acceptable trade-off against writing to the network
  // on every keystroke. A student's own manual Pause/Save-for-Later still
  // syncs immediately (see handleSaveForLater) rather than waiting on this
  // timer, since that's a deliberate exit, not a background safety net.
  // Best-effort and silent on failure: the IndexedDB copy is still there for
  // same-device resume even if this call fails (offline, server hiccup).
  const syncDraftToCloud = useCallback(async () => {
    if (stateRef.current.isSubmitting) return;
    const snapshot = stateRef.current;
    try {
      await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/save-draft`, {
        method: 'POST',
        body: JSON.stringify({
          id: data.id,
          testId: data.id,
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
    } catch (e) {
      console.warn("Cloud draft sync failed (non-blocking, IndexedDB copy still current):", e);
    }
  }, [data, currentQ, markedForReview]);

  const flushAutosave = useCallback(() => {
    if (stateRef.current.isSubmitting) return; // don't resurrect a test that's mid-submit
    writeAutosave(data.id, buildAutosaveSnapshot());
    writeLibraryVisibleDraft();
  }, [data.id, buildAutosaveSnapshot, writeLibraryVisibleDraft]);

  useEffect(() => { draftSaveReadyRef.current = !isResolving && !resolveError; }, [isResolving, resolveError]);
  useEffect(() => { latestDraftWritersRef.current = { writeLibraryVisibleDraft, syncDraftToCloud }; }, [writeLibraryVisibleDraft, syncDraftToCloud]);

  // Pause modal open (in-app Pause button or Back #1): push the draft now, while the student
  // is reading the modal, so it already exists whichever way they leave.
  useEffect(() => {
    if (!isPaused || !draftSaveReadyRef.current) return;
    const hasProgress = Object.values(stateRef.current.answers || {}).some(v => v !== undefined && v !== null && v !== '');
    if (!hasProgress) return;
    flushAutosave();
    syncDraftToCloud();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPaused]);

  // Debounced write whenever the things worth saving change.
  useEffect(() => {
    if (autosaveDebounceRef.current) clearTimeout(autosaveDebounceRef.current);
    autosaveDebounceRef.current = setTimeout(flushAutosave, 800);
    return () => clearTimeout(autosaveDebounceRef.current);
  }, [answers, uploads, markedForReview, currentQ, currentSectionIdx, flushAutosave]);


  // Safety-net interval, mainly for the ticking timer (which changes every
  // second and shouldn't debounce-write that often).
  useEffect(() => {
    const interval = setInterval(flushAutosave, 12000);
    return () => clearInterval(interval);
  }, [flushAutosave]);

  // Cloud draft sync — its own slower 60s interval, decoupled from the
  // IndexedDB cadence above (see syncDraftToCloud for why).
  useEffect(() => {
    const cloudInterval = setInterval(syncDraftToCloud, 60000);
    return () => clearInterval(cloudInterval);
  }, [syncDraftToCloud]);

  // Last-chance flush if the tab is hidden/closed or the app is backgrounded.
  useEffect(() => {
    const handleVisibility = () => { if (document.visibilityState === 'hidden') flushAutosave(); };
    window.addEventListener('beforeunload', flushAutosave);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushAutosave);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [flushAutosave]);

  useEffect(() => {
    if (questions[currentQ]) {
      setCurrentSectionIdx(questions[currentQ].sectionIndex);
    }
  }, [currentQ, questions]);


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

  const handleSaveForLater = async () => {
    const snapshot = stateRef.current;
    const nowTimestamp = new Date().getTime();
    const draftData = {
      id: data.id,
      title: data.title,
      status: 'draft',
      lastIndex: currentQ,
      currentSectionIdx: snapshot.currentSectionIdx,
      answers: snapshot.answers,
      // 📎 Uploaded photos are deliberately NOT saved into paused drafts —
      // they're the one heavy thing here, and text answers are what actually
      // matter for resuming. If a subjective upload was pending, the user
      // just re-uploads it on resume (they'll still have the same paper).
      timeTracker: snapshot.timeTracker,
      markedForReview: markedForReview,
      timeLeft: Math.floor(snapshot.globalTimeLeft / 60),
      rawSeconds: snapshot.globalTimeLeft,
      sectionTimeLeft: snapshot.sectionTimeLeft,
      date: new Date().toLocaleDateString(),
      created_at: nowTimestamp, // 🕒 raw timestamp used for 7-day auto-cleanup
      time: data.time || 180,
      questions: data.questions,
      questions_list: data.questions_list,
      sections: data.sections,
      hasSectionalTiming: data.hasSectionalTiming,
      mode: data.mode
    };

    let localStorageSaveFailed = false;

    // Text-only now, so this is tiny and essentially never hits a quota —
    // kept as its own try/catch anyway so it can never block the IndexedDB save.
    try {
      const savedDrafts = JSON.parse(localStorage.getItem('infinity_saved_for_later')) || [];
      const index = savedDrafts.findIndex(d => d.id === draftData.id);
      if (index !== -1) {
        savedDrafts[index] = draftData;
      } else {
        savedDrafts.unshift(draftData);
      }
      localStorage.setItem('infinity_saved_for_later', JSON.stringify(savedDrafts));
    } catch (lsErr) {
      console.error("Local resume-cache save failed:", lsErr);
      localStorageSaveFailed = true;
    }

    try {
      await saveToLocalStore("test_sessions", {
        ...draftData,
        test_id: data.id,
        score: 'Drafted',
        accuracy: 0,
        time_left: draftData.timeLeft,
        raw_seconds: draftData.rawSeconds,
        time_tracker: snapshot.timeTracker
      });

      // 🧭 Immediate cloud sync — a deliberate Pause/Save-for-Later shouldn't
      // wait on the 60s background timer (syncDraftToCloud) to make this
      // draft reachable from another device. Best-effort: if it fails, the
      // IndexedDB copy just written above still makes it resumable on this
      // device, and the next background tick would have retried anyway had
      // the student not been exiting.
      syncDraftToCloud();

      if (localStorageSaveFailed) {
        alert("Your progress was saved, but there wasn't enough free browser storage to also cache a fast-resume copy. You can still resume it from your Library.");
      } else {
        alert("Active test cached securely inside Drafts! 📂");
      }
      // 🧭 STEP C: deliberate Save-for-Later now covers this test's saved
      // state — the silent autosave copy is no longer needed.
      intentionalExitRef.current = true;
      clearAutosave(data.id);
      onExit(null);
    } catch (err) {
      console.error("Draft save failed entirely:", err);
      alert("Could not save your progress. Please try again before exiting.");
    }
  };

  const handleSectionTimeout = useCallback(() => {
    if (!hasSections) return;
    const nextSectionIdx = stateRef.current.currentSectionIdx + 1;
    if (nextSectionIdx < data.sections.length) {
      alert(`Section threshold limit reached. Transferring to section: "${data.sections[nextSectionIdx].name}".`);
      const firstQOfNextSec = stateRef.current.questions.findIndex(q => q.sectionIndex === nextSectionIdx);
      setCurrentSectionIdx(nextSectionIdx);
      setSectionTimeLeft(data.sections[nextSectionIdx].time * 60);
      if (firstQOfNextSec >= 0) setCurrentQ(firstQOfNextSec);
    } else {
      handleFinalSubmit();
    }
  }, [data, hasSections]);

  const handleFinalSubmit = useCallback(async () => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;

    // 🐛 FIX: this used to only block the screen (setIsSubmitting(true)) when
    // the test had subjective questions to evaluate — a purely objective
    // test never got the overlay, so the Submit button visually did
    // nothing while grading was actually happening in the background. That
    // looked like "submit isn't working," and made it easy to press it
    // multiple times in a row (isSubmittingRef guards against that, but the
    // user had no visual feedback that anything was happening at all).
    // The overlay should show immediately for every submit, objective or not.
    setIsSubmitting(true);
    setShowSummary(false);

    const snapshot = stateRef.current;
    const evaluatedQuestions = [...snapshot.questions];

    // 🎯 Needed to log attempts back to the shared question pool ledger.
    // Non-blocking by design elsewhere below — if this comes back null
    // (session hiccup), ledger logging is simply skipped, test submission
    // itself is never blocked by this.
    let studentId = null;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      studentId = user ? user.id : null;
    } catch (authErr) {
      console.warn("Could not resolve student id for ledger logging (non-blocking):", authErr);
    }

    let objectiveCalculatedScore = 0;
    let correctCount = 0;
    let incorrectCount = 0;

    // Generated early — used both as the idempotency key for batch
    // subjective evaluation below, AND as the storage-path prefix for
    // uploaded images, AND as the final attemptId for the cloud row.
    const uniqueAttemptTimestampId = new Date().getTime();
    const attemptIdForUpload = data.id + "_" + uniqueAttemptTimestampId;

    // 📤 Upload subjective answer images to Supabase Storage (private bucket)
    // FIRST — before evaluation — so the batch evaluation call below can
    // reference each image by its storage PATH (the backend turns that
    // into a short-lived signed URL for Gemini) instead of sending raw
    // base64 inline, which bloats the request for no benefit.
    const optimizedLocalUploads = {};
    for (const qKey of Object.keys(snapshot.uploads)) {
      const filesForQ = snapshot.uploads[qKey] || [];
      const uploadedMeta = [];
      for (let fi = 0; fi < filesForQ.length; fi++) {
        const file = filesForQ[fi];

        // 📱 Photos sent from the phone via QR are already sitting in the
        // bucket — they carry their storage path, so reuse it rather than
        // pushing the same bytes up a second time.
        if (file.path) {
          uploadedMeta.push({ name: file.name, type: file.type, path: file.path });
          continue;
        }

        try {
          // file.url is a base64 data URL (e.g. "data:image/png;base64,...").
          const matches = /^data:(.+);base64,(.*)$/.exec(file.url || '');
          if (!matches) {
            uploadedMeta.push({ name: file.name, type: file.type, path: null });
            continue;
          }
          const mimeType = matches[1];
          const base64Data = matches[2];
          const byteChars = atob(base64Data);
          const byteNumbers = new Array(byteChars.length);
          for (let bi = 0; bi < byteChars.length; bi++) byteNumbers[bi] = byteChars.charCodeAt(bi);
          const byteArray = new Uint8Array(byteNumbers);
          const blob = new Blob([byteArray], { type: mimeType });

          const safeName = (file.name || `upload_${fi}`).replace(/[^a-zA-Z0-9._-]/g, '_');
          const storagePath = `${studentId}/${attemptIdForUpload}/${qKey}_${fi}_${safeName}`;

          const { error: uploadErr } = await supabase.storage
            .from('subjective-uploads')
            .upload(storagePath, blob, { contentType: mimeType, upsert: true });

          if (uploadErr) {
            console.error("Image upload failed for", storagePath, uploadErr);
            uploadedMeta.push({ name: file.name, type: file.type, path: null });
          } else {
            uploadedMeta.push({ name: file.name, type: file.type, path: storagePath });
          }
        } catch (uploadEx) {
          console.error("Image upload exception:", uploadEx);
          uploadedMeta.push({ name: file.name, type: file.type, path: null });
        }
      }
      optimizedLocalUploads[qKey] = uploadedMeta;
    }

    // 📝 Batch subjective evaluation — collect every attempted Subjective
    // question first, then send them to the backend in chunks of at most
    // BATCH_SIZE_LIMIT (10, matching the backend's cap) instead of firing
    // one Gemini call per question. A test with, say, 25 Subjective
    // questions becomes 3 batch calls (10+10+5) instead of 25 individual
    // ones — much friendlier to both cost and rate-limiting.
    const BATCH_SIZE_LIMIT = 10;
    const subjectiveIndices = [];
    evaluatedQuestions.forEach((q, i) => {
      if (q.type === 'Subjective' && (snapshot.answers[i] || (snapshot.uploads[i] && snapshot.uploads[i].length > 0))) {
        subjectiveIndices.push(i);
      }
    });

    for (let chunkStart = 0; chunkStart < subjectiveIndices.length; chunkStart += BATCH_SIZE_LIMIT) {
      const chunkIndices = subjectiveIndices.slice(chunkStart, chunkStart + BATCH_SIZE_LIMIT);

      const questionsPayload = chunkIndices.map(i => {
        const q = evaluatedQuestions[i];
        // Reference the already-uploaded Storage paths (from optimizedLocalUploads)
        // instead of raw base64 — the backend will turn each path into a
        // short-lived signed URL for Gemini to fetch directly.
        const uploadedFiles = (optimizedLocalUploads[i] || [])
          .filter(f => f.path)
          .map(f => ({ path: f.path, type: f.type }));
        return {
          questionId: q.id,
          question: q.question,
          userAnswer: snapshot.answers[i] || "",
          uploadedFiles,
          maxMarks: parseFloat(String(q.marks || '10').replace('+', '')) || 10
        };
      });

      try {
        const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/evaluate-subjective`, {
          method: 'POST',
          body: JSON.stringify({
            attemptId: attemptIdForUpload,
            testTitle: data.title,
            questions: questionsPayload
          })
        });

        const resData = await res.json();
        if (resData.success && Array.isArray(resData.evaluations)) {
          const evalById = new Map(resData.evaluations.map(e => [String(e.questionId), e]));
          chunkIndices.forEach(i => {
            const q = evaluatedQuestions[i];
            const evalEntry = evalById.get(String(q.id));
            if (evalEntry) {
              evaluatedQuestions[i] = {
                ...q,
                score_given: parseFloat(evalEntry.score_given) || 0,
                ai_evaluation: evalEntry.ai_evaluation
              };
            }
          });
        } else {
          throw new Error(resData.error || "Evaluation layer breakdown.");
        }
      } catch (err) {
        setIsSubmitting(false);
        isSubmittingRef.current = false;
        alert("Busy server, failed to submit test responses. Please try again.");
        return;
      }
    }


    // 🔒 Secure Test Delivery: this question set never received answers
    // from the server, so grading MUST happen server-side. We send back
    // EVERY Objective question (including skipped ones, with a null
    // selectedOptionIndex) so the analysis screen can still reveal the
    // right answer even for questions the student didn't attempt — the
    // backend only counts actually-attempted ones toward score/stats.
    const objectiveAnswersPayload = [];
    evaluatedQuestions.forEach((q, i) => {
      if (q.type === 'Objective') {
        const userAnswer = snapshot.answers[i];
        const wasAttempted = userAnswer !== undefined && userAnswer !== null && userAnswer !== "";
        objectiveAnswersPayload.push({
          questionId: q.id,
          selectedOptionIndex: wasAttempted ? parseInt(userAnswer) : null,
          marks: q.marks,
          neg: q.neg
        });
      }
    });

    let gradingResultsById = {};
    if (objectiveAnswersPayload.length > 0) {
      try {
        const gradeRes = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/grade-test`, {
          method: 'POST',
          body: JSON.stringify({
            testId: data.id,
            answers: objectiveAnswersPayload
          })
        });
        const gradeData = await gradeRes.json();
        if (!gradeData.success) throw new Error(gradeData.error || "Grading failed.");

        gradeData.results.forEach(r => {
          gradingResultsById[String(r.questionId)] = r;
        });
        objectiveCalculatedScore += gradeData.totalScore;
        correctCount += gradeData.correctCount;
        incorrectCount += gradeData.incorrectCount;
      } catch (err) {
        setIsSubmitting(false);
        isSubmittingRef.current = false;
        alert("Busy server, failed to grade your test. Please try submitting again.");
        return;
      }
    }

    // Merge server-verified correctness/explanation back into each question
    // object — this keeps evaluatedQuestions/finalReport's SHAPE identical
    // to before, so AnalysisPortal and everything downstream needs no changes.
    evaluatedQuestions.forEach((q, i) => {
      if (q.type === 'Objective') {
        const result = gradingResultsById[String(q.id)];
        if (result) {
          evaluatedQuestions[i] = {
            ...q,
            correct: result.correctOptionIndex,
            explanation: result.explanation || q.explanation
          };
        }
      }
    });

    let finalAggregateScore = objectiveCalculatedScore;
    evaluatedQuestions.forEach(q => {
      if (q.type === 'Subjective' && q.score_given !== undefined) {
        finalAggregateScore += q.score_given;
      }
    });

    const totalObjectiveAttempted = correctCount + incorrectCount;
    const finalAccuracyRate = totalObjectiveAttempted > 0 ? Math.round((correctCount / totalObjectiveAttempted) * 100) : 0;
    const finalScoreString = finalAggregateScore.toFixed(2);

    // 🌐 Cross-device reconstruction support (AI Labs tests only — Test
    // Series tests reconstruct via the mock_tests join instead and don't
    // need this). question_ids is order-matched to evaluatedQuestions, which
    // is order-matched to snapshot.answers (both indexed by question position
    // in the paper), so AnalysisPortal can pair answers[i] with
    // question_ids[i] without needing to change the answers format itself.
    const questionIdsForCloud = evaluatedQuestions.map(q => q.id || null);

    // subjective_results: marks + AI remark only, no images (images stay
    // local-only by design to save cloud storage).
    const subjectiveResultsForCloud = evaluatedQuestions
      .filter(q => q.type === 'Subjective' && q.score_given !== undefined)
      .map(q => ({
        question_id: q.id,
        marks_awarded: q.score_given,
        ai_remark: q.ai_evaluation || null
      }));

    const finalReport = {
      id: data.id,
      attemptId: attemptIdForUpload,
      title: data.title,
      date: new Date().toLocaleDateString('en-GB'),
      score: finalScoreString, 
      accuracy: finalAccuracyRate, 
      timeLeft: snapshot.globalTimeLeft,
      timeTracker: snapshot.timeTracker,
      answers: snapshot.answers,
      uploads: optimizedLocalUploads, 
      questions: evaluatedQuestions,
      status: 'submitted',
      time: data.time || 180 
    };

    // 🧹 Draft cleanup — the in-progress draft (saved under the ORIGINAL
    // test id, status:'draft') is no longer needed once submitted. We do
    // NOT write a new permanent IndexedDB record here anymore — the cloud
    // insert below is now the single source of truth for a submitted
    // attempt, matching AnalysisPortal's fully cloud-based resolution path.
    // IndexedDB is only used as a last-resort fallback if the cloud insert
    // itself fails (e.g. no network at the moment of submit) — otherwise
    // the attempt would be lost entirely.
    try {
      await deleteFromLocalStore("test_sessions", data.id);
    } catch (err) {
      console.error("Local draft cleanup fault (non-blocking):", err);
    }

    // 🧹 Same cleanup, cloud side — the draft row (id: data.id, status:
    // 'draft') is a DIFFERENT row from the submitted attempt about to be
    // inserted below (that uses finalReport.attemptId as its id), so it
    // won't be overwritten automatically and must be deleted explicitly, or
    // it would keep showing up as a paused draft in Library forever.
    // Best-effort/non-blocking: a leftover draft row is a cosmetic issue,
    // never worth failing the submission over.
    try {
      await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/drafts/${encodeURIComponent(data.id)}`, {
        method: 'DELETE'
      });
    } catch (err) {
      console.warn("Cloud draft cleanup failed (non-blocking):", err);
    }

    // 🌐 Cloud sync — this is now the ONLY permanent record of a submitted
    // attempt. Images are uploaded to Supabase Storage separately (see
    // uploadPendingImages), so `uploads` here holds public URLs, not raw
    // file data — safe and lightweight to store in the row itself.
    // Best-effort with a fallback: if this fails, we keep the local copy
    // as a safety net so the student's attempt isn't silently lost.
    let cloudSyncSucceeded = false;
    if (studentId) {
      try {
        await supabase.from('test_sessions').insert({
          id: finalReport.attemptId,
          test_id: data.id,
          user_id: studentId,
          title: data.title,
          status: 'submitted',
          score: finalScoreString,
          accuracy: finalAccuracyRate,
          time_left: Math.floor(snapshot.globalTimeLeft / 60),
          raw_seconds: snapshot.globalTimeLeft,
          answers: snapshot.answers,
          uploads: optimizedLocalUploads,
          time_tracker: snapshot.timeTracker,
          question_ids: questionIdsForCloud,
          subjective_results: subjectiveResultsForCloud
        });
        cloudSyncSucceeded = true;

        // 🆕 AI Labs tests are also stored server-side as an unattempted
        // placeholder row keyed by the generated testId, so the student can
        // see which generated tests they still haven't taken. Now that this
        // attempt has been recorded, flip that placeholder. Only applies to
        // AI Labs tests (their ids carry the AI- prefix); curated Test Series
        // tests have no such placeholder. Best-effort — a failure here only
        // affects that "not yet attempted" list, never the attempt itself.
        if (typeof data.id === 'string' && data.id.startsWith('AI-')) {
          try {
            await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/ailabs/mark-attempted`, {
              method: 'POST',
              body: JSON.stringify({ testId: data.id })
            });
          } catch (markErr) {
            console.warn("Could not mark generated test as attempted:", markErr);
          }
        }
      } catch (cloudErr) {
        console.warn("Cloud test session sync failed:", cloudErr);
      }
    }

    // 🛟 Fallback safety net: ONLY if the cloud insert above did not
    // succeed (no network, transient error, etc.) do we fall back to
    // saving the full record locally — so the student's attempt is never
    // silently lost. In the normal/expected case (cloud succeeds), nothing
    // is written to IndexedDB here at all.
    if (!cloudSyncSucceeded) {
      try {
        await saveToLocalStore("test_sessions", {
          id: finalReport.attemptId,
          test_id: data.id,
          title: data.title,
          status: 'submitted',
          score: finalScoreString,
          accuracy: finalAccuracyRate,
          time_left: Math.floor(snapshot.globalTimeLeft / 60),
          raw_seconds: snapshot.globalTimeLeft,
          answers: snapshot.answers,
          uploads: optimizedLocalUploads,
          time_tracker: snapshot.timeTracker,
          created_at: uniqueAttemptTimestampId
        });
      } catch (err) {
        console.error("Local fallback save also failed:", err);
      }
    }

    try {
      const history = JSON.parse(localStorage.getItem('infinity_test_history')) || [];
      history.unshift(finalReport);
      localStorage.setItem('infinity_test_history', JSON.stringify(history));
      
      const drafts = JSON.parse(localStorage.getItem('infinity_saved_for_later')) || [];
      localStorage.setItem('infinity_saved_for_later', JSON.stringify(drafts.filter(d => d.id !== data.id)));

      // 🧭 STEP C: clean submit — autosave has served its purpose, clear it.
      intentionalExitRef.current = true;
      clearAutosave(data.id);
    } catch (e) {
      console.error(e);
    }

    setIsSubmitting(false);
    onExit(finalReport);
  }, [data, onExit]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (isPaused || stateRef.current.isSubmitting) return;
      
      setGlobalTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          handleFinalSubmit();
          return 0;
        }
        return prev - 1;
      });

      if (isSectionalTimed) {
        setSectionTimeLeft(prevSec => {
          if (prevSec <= 1) {
            handleSectionTimeout();
            return 0;
          }
          return prevSec - 1;
        });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [isPaused, isSectionalTimed, handleFinalSubmit, handleSectionTimeout]);

  useEffect(() => {
    if (isPaused || isSubmitting) return;
    setQStopwatch(timeTracker[currentQ] || 0);
    const qTimer = setInterval(() => {
      setQStopwatch(prev => prev + 1);
    }, 1000);
    return () => clearInterval(qTimer);
  }, [currentQ, isPaused, isSubmitting]);

  useEffect(() => {
    if (isSubmitting) return;
    setTimeTracker(prev => ({ ...prev, [currentQ]: qStopwatch }));
  }, [qStopwatch, currentQ, isSubmitting]);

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

  // --- 👉 SWIPE NAVIGATION (mobile) — swipe left for next, right for previous ---
  const SWIPE_THRESHOLD = 55;
  const handleTouchStart = (e) => {
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };
  const handleTouchEnd = (e) => {
    if (touchStartXRef.current === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;
    touchStartXRef.current = null;
    // Ignore mostly-vertical swipes (those are just scrolling the question content)
    if (Math.abs(deltaX) < SWIPE_THRESHOLD || Math.abs(deltaX) < Math.abs(deltaY)) return;
    if (deltaX < 0) {
      handleNextNavigation();
    } else {
      handlePrevNavigation();
    }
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
  const handleSubmitSection = () => {
    if (!isSectionalTimed || !hasSections) return;
    const isLastSection = currentSectionIdx >= data.sections.length - 1;
    const confirmMsg = isLastSection
      ? "This is the final section. Submitting now will finish and submit your entire test. Continue?"
      : `Submit "${data.sections[currentSectionIdx].name}" now? You won't be able to return to this section afterwards.`;
    if (window.confirm(confirmMsg)) {
      handleSectionTimeout();
    }
  };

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

  // Single source of truth for a palette pellet's colors, used by both the
  // desktop sidebar and the mobile drawer grid.
  const getPelletColors = (i, isLocked) => {
    const attempted = isAttempted(i);
    const reviewed = markedForReview.includes(i);
    if (currentQ === i) return { bg: '#1e293b', color: '#fff' };
    if (isLocked) return { bg: '#e2e8f0', color: '#94a3b8' };
    if (attempted && reviewed) return { bg: '#8b5cf6', color: '#fff' }; // purple: attempted + marked
    if (attempted) return { bg: '#22c55e', color: '#fff' }; // green: attempted only
    if (reviewed) return { bg: '#f59e0b', color: '#fff' }; // yellow: marked only
    return { bg: '#fff', color: '#64748b' };
  };
  const unattemptedCount = questions.length - attemptedCount;
  const reviewCount = markedForReview.length;

  // 🧭 STEP B: while resolving test data after a reload (or if it failed to
  // resolve), show a minimal loading/error screen instead of falling through
  // to render the full portal against fallback/dummy data.
  if (isResolving) {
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

  return (
    <div className="portalContainer" style={styles.portalContainer}>
      <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      
      {isSubmitting && (
        <div style={styles.submittingOverlay}>
          <div style={styles.spinnerCard}>
            <div style={styles.spinner}></div>
            <h3 style={{ color: '#000000', fontWeight: '900', marginTop: '22px', marginBottom: '8px', fontSize: '1.25rem' }}>Submitting your test...</h3>
            <p style={{ color: '#64748b', fontSize: '0.86rem', fontWeight: '500', margin: 0, lineHeight: '1.5' }}>
              Please wait while we grade your responses. This will only take a moment — don't close this window.
            </p>
          </div>
        </div>
      )}

      {isMobile ? (
        <header style={styles.mobileHeaderBar}>
          <button onClick={() => setIsPaused(true)} style={styles.mobilePauseIcon} title="Pause">⏸️</button>
          <div style={styles.mobileTitleBlock}>
            <div style={styles.mobileTimerText}>
              {isSectionalTimed ? formatTime(sectionTimeLeft) : formatTime(globalTimeLeft)}
            </div>
            <div style={styles.mobileTestName}>{data.title}</div>
          </div>
          <button onClick={() => setShowDrawer(true)} style={styles.mobileHamburger} title="Question palette">☰</button>
        </header>
      ) : (
        <header style={styles.topBarStyle}>
          <div style={styles.headerLeft}>
            <div style={styles.testTitle}>
              {data.title} {hasSections && questions[currentQ] && <span style={{fontSize:'0.85rem', background:'#e0e7ff', color:'#4338ca', padding:'3px 8px', borderRadius:'6px', marginLeft:'10px'}}>{questions[currentQ].sectionName}</span>}
            </div>
          </div>
          <div style={styles.headerRight}>
            {isSectionalTimed && (
              <div style={{...styles.timerBox, borderColor: '#ef4444', marginRight: '5px'}}>
                 <span style={{...styles.timerLabel, color: '#ef4444'}}>SECTION TIME</span>
                 <span style={{fontWeight:'bold', color: '#ef4444'}}>{formatTime(sectionTimeLeft)}</span>
              </div>
            )}
            <div style={styles.timerBox}>
               <span style={styles.timerLabel}>TOTAL REMAINING</span>
               <span>{formatTime(globalTimeLeft)}</span>
            </div>
            <button onClick={() => setIsPaused(true)} style={styles.pauseBtn}>⏸️ Pause</button>
            <button onClick={() => setShowSummary(true)} style={styles.submitBtn}>Submit Test</button>
          </div>
        </header>
      )}

      {!isMobile && hasSections && (
        <div style={styles.sectionTabsBar}>
          <div style={styles.sectionTabsScroll}>
            {data.sections.map((sec, secIdx) => {
              const isActive = secIdx === activeSectionForDisplay;
              const isLockedTab = isSectionalTimed && secIdx !== currentSectionIdx;
              return (
                <button
                  key={secIdx}
                  onClick={() => handleSectionSwitch(secIdx)}
                  disabled={isSectionalTimed}
                  title={isSectionalTimed ? "Section switching is locked for this timed test" : `Go to ${sec.name}`}
                  style={{
                    ...styles.sectionTab,
                    ...(isActive ? styles.sectionTabActive : {}),
                    ...(isLockedTab ? styles.sectionTabDisabled : {}),
                    cursor: isSectionalTimed ? 'not-allowed' : 'pointer'
                  }}
                >
                  {sec.name}
                </button>
              );
            })}
          </div>
          {isSectionalTimed && (
            <button onClick={handleSubmitSection} style={styles.submitSectionBtn}>
              {currentSectionIdx >= data.sections.length - 1 ? "Finish Test 🏁" : "Submit Section ✅"}
            </button>
          )}
        </div>
      )}
       
      <div style={styles.mainLayout}>
        <div style={styles.questionSection}>
          {isMobile ? (
            <div style={styles.mobileQInfoRow}>
              <div style={styles.mobileQNumBadge}>{currentQ + 1}</div>
              <div style={styles.mobileDivider}></div>
              <div style={styles.mobileStopwatch}>🕒 {formatTime(qStopwatch)}</div>
              <div style={{flex:1}}></div>
              <div style={{fontSize:'0.75rem', color:'#94a3b8', fontWeight:'700'}}>{currentQ + 1} / {questions.length}</div>
              {renderReportButton()}
            </div>
          ) : (
            <div style={styles.controlCenterFrame}>
              <div style={styles.qInfoLine}>
                <div style={styles.qBadge}>Question {currentQ + 1} of {questions.length}</div>
                {questions[currentQ] && (
                  <div style={styles.marksGroup}>
                    <span style={{color:'#22c55e'}}>Weight: {questions[currentQ].marks}</span>
                    <span style={{color:'#ef4444'}}>Penalty: {questions[currentQ].neg}</span>
                    <span style={{color:'#64748b', background:'#f1f5f9', padding:'2px 8px', borderRadius:'4px'}}>{questions[currentQ].type}</span>
                    {renderReportButton()}
                  </div>
                )}
              </div>
              <div style={styles.buttonActionLine}>
                <div style={styles.leftActions}>
                  <button style={{...styles.secBtnSmall, color: markedForReview.includes(currentQ) ? '#fff' : '#f59e0b', background: markedForReview.includes(currentQ) ? '#f59e0b' : '#fff'}} 
                     onClick={toggleMarkReview}>
                    {markedForReview.includes(currentQ) ? 'Unmark Review' : 'Mark for Review'}
                  </button>
                  <div style={styles.stopwatchBadge}>⏱️ {formatTime(qStopwatch)}</div>
                </div>
                <div style={styles.rightActions}>
                  <button style={styles.navBtn} disabled={currentQ === 0} onClick={handlePrevNavigation}>Previous</button>
                  <button style={styles.priBtn} onClick={handleNextNavigation}>
                    {currentQ === questions.length - 1 ? "Finish Test 🏁" : "Save & Next"}
                  </button>
                </div>
              </div>
            </div>
          )}
           
          <div style={{...styles.qContentScroll, ...(isMobile ? {paddingBottom:'80px'} : {})}} onTouchStart={isMobile ? handleTouchStart : undefined} onTouchEnd={isMobile ? handleTouchEnd : undefined}>
            {questions[currentQ] ? (
              <div style={{...styles.qInnerFrame, ...(isMobile ? styles.qInnerFrameMobile : {})}}>
                <p style={{...styles.qText, ...(isMobile ? styles.qTextMobile : {})}}><LatexText text={questions[currentQ].question} compactSpacing /></p>
                {questions[currentQ].type === 'Objective' ? (
                  <div style={styles.optionsGrid}>
                    {(questions[currentQ].options || []).map((opt, idx) => (
                      <div key={idx} style={{...styles.optCard, ...(isMobile ? styles.optCardMobile : {}), border: answers[currentQ] === idx ? '2px solid #6366f1' : '1px solid #e2e8f0', background: answers[currentQ] === idx ? '#f5f7ff' : '#fff'} } onClick={() => handleOptionSelect(idx)}>
                        <span style={{...styles.optLabel, background: answers[currentQ] === idx ? '#6366f1' : '#f1f5f9', color: answers[currentQ] === idx ? '#fff' : '#1e293b'}}>{String.fromCharCode(65 + idx)}</span>
                        <LatexText text={opt} compactSpacing />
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
                          <input type="file" ref={fileInputRef} multiple accept="image/*, .pdf" style={{display:'none'}} onChange={handleFileUpload} />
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
                        {(uploads[currentQ] || []).map((file, fIdx) => (
                          <div key={fIdx} style={styles.thumbWindow} onClick={() => setSelectedPreview(file)}>
                            <button style={styles.delBtn} onClick={(e) => { e.stopPropagation(); handleFileUploadReset(fIdx); }}>❌</button>
                            {file.type.includes('image') ? <img src={file.url} style={styles.thumbImg} alt="Thumbnail"/> : <div style={styles.pdfIcon}>PDF</div>}
                          </div>
                        ))}
                      </div>
                    </div>
                    <textarea style={styles.textArea} placeholder="Type notes or supplementary response lines here..." value={answers[currentQ] || ""} onChange={(e) => setAnswers({ ...answers, [currentQ]: e.target.value })} />
                  </div>
                )}
              </div>
            ) : (
              <div style={{padding: '50px', textAlign: 'center', color: '#64748b', fontSize: '1.1rem', fontWeight: '600'}}>
                Loading active assessment framework stream matrix...
              </div>
            )}
          </div>
        </div>

        {!isMobile && (
          <aside style={styles.paletteSection}>
            <div style={styles.palHeader}>Question Matrix Palette</div>
            <div style={styles.pGridScroll}>
              {questions.map((qObj, i) => {
                const isLocked = isSectionalTimed && qObj.sectionIndex !== currentSectionIdx;
                return (
                  <div key={i} 
                     onClick={() => {
                       if (isLocked) {
                         alert("Security Restriction: Sectional configurations restrict navigation.");
                         return;
                       }
                       setCurrentQ(i);
                     }}
                     style={{
                       ...styles.pNum, 
                       background: getPelletColors(i, isLocked).bg,
                       color: getPelletColors(i, isLocked).color,
                       borderColor: currentQ === i ? '#6366f1' : '#e2e8f0',
                       cursor: isLocked ? 'not-allowed' : 'pointer',
                       opacity: isLocked ? 0.6 : 1
                     }}
                  >
                    {i + 1}
                  </div>
                );
              })}
            </div>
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
          >
            ◀
          </button>
          <button
            style={{...styles.mobileReviewBtn, ...(markedForReview.includes(currentQ) ? styles.mobileReviewBtnActive : {})}}
            onClick={toggleMarkReview}
          >
            {markedForReview.includes(currentQ) ? 'Unmark Review' : 'Mark for Review'}
          </button>
          <button style={styles.mobileNextBtn} onClick={handleNextNavigation}>
            {currentQ === questions.length - 1 ? "Finish 🏁" : "Save & Next"}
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
              <button onClick={() => setShowDrawer(false)} style={{background:'none', border:'none', fontSize:'1.3rem', cursor:'pointer', color:'#64748b'}}>✕</button>
            </div>

            {hasSections && (
              <div style={styles.drawerTabsRow}>
                {data.sections.map((sec, secIdx) => {
                  const isActive = secIdx === activeSectionForDisplay;
                  const isLockedTab = isSectionalTimed && secIdx !== currentSectionIdx;
                  return (
                    <button
                      key={secIdx}
                      onClick={() => handleSectionSwitch(secIdx)}
                      disabled={isSectionalTimed}
                      style={{
                        ...styles.sectionTab,
                        ...(isActive ? styles.sectionTabActive : {}),
                        ...(isLockedTab ? styles.sectionTabDisabled : {}),
                        cursor: isSectionalTimed ? 'not-allowed' : 'pointer'
                      }}
                    >
                      {sec.name}
                    </button>
                  );
                })}
              </div>
            )}

            {questions[currentQ] && (
              <div style={styles.drawerSectionTitle}>{questions[currentQ].sectionName || data.title}</div>
            )}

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

            <div style={styles.drawerGridScroll}>
              {questions.map((qObj, i) => {
                const isLocked = isSectionalTimed && qObj.sectionIndex !== currentSectionIdx;
                return (
                  <div key={i}
                     onClick={() => {
                       if (isLocked) {
                         alert("Security Restriction: Sectional configurations restrict navigation.");
                         return;
                       }
                       setCurrentQ(i);
                       setShowDrawer(false);
                     }}
                     style={{
                       ...styles.drawerPNum,
                       background: getPelletColors(i, isLocked).bg,
                       color: getPelletColors(i, isLocked).color,
                       borderColor: currentQ === i ? '#6366f1' : '#e2e8f0',
                       cursor: isLocked ? 'not-allowed' : 'pointer',
                       opacity: isLocked ? 0.6 : 1
                     }}
                  >
                    {i + 1}
                  </div>
                );
              })}
            </div>

            <div style={styles.drawerSubmitBar}>
              {isSectionalTimed ? (
                <button onClick={() => { setShowDrawer(false); handleSubmitSection(); }} style={styles.drawerSubmitBtn}>
                  {currentSectionIdx >= data.sections.length - 1 ? "Finish Test 🏁" : "Submit Section ✅"}
                </button>
              ) : (
                <button onClick={() => { setShowDrawer(false); setShowSummary(true); }} style={styles.drawerSubmitBtn}>
                  Submit Test
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {showSummary && (
        <div style={styles.overlay}>
          <div style={{...styles.modalSummary, ...(isMobile ? {width:'90vw', padding:'24px 20px'} : {})}}>
            <div style={styles.summaryTimerHeader}>Remaining Session Timer: <strong style={{color:'#ef4444'}}>{formatTime(globalTimeLeft)}</strong></div>
            <h2 style={{margin:'20px 0'}}>Assessment Submission Summary</h2>
            <div style={styles.summaryGrid}>
              <div style={styles.sumCard}><span>Total Evaluation Scales</span><strong>{questions.length}</strong></div>
              <div style={styles.sumCard}><span>Completed Indices</span><strong style={{color:'#22c55e'}}>{attemptedCount}</strong></div>
              <div style={styles.sumCard}><span>Unattempted Indices</span><strong style={{color:'#64748b'}}>{unattemptedCount}</strong></div>
              <div style={styles.sumCard}><span>Pending Review</span><strong style={{color:'#f59e0b'}}>{reviewCount}</strong></div>
            </div>
            <div style={{marginTop:'35px', display:'flex', gap:'12px'}}>
              <button onClick={() => setShowSummary(false)} style={{...styles.secBtnSmall, flex:1, height:'48px'}}>Review Questions</button>
              <button onClick={handleFinalSubmit} disabled={isSubmitting} style={{...styles.priBtn, flex:1.5, fontSize:'1rem', ...(isSubmitting ? {opacity:0.6, cursor:'not-allowed'} : {})}}>Confirm Final Submission</button>
            </div>
          </div>
        </div>
      )}

      {isPaused && (
        <div style={styles.overlay}>
          <div style={{...styles.modal, ...(isMobile ? {width:'88vw', padding:'28px 22px'} : {})}}>
            <h2>Assessment Suspended</h2>
            <p style={{marginBottom:'15px', fontWeight:'600'}}>Would you like to cache this execution session inside Drafts for later retrieval?</p>
            <div style={styles.pauseWarningBox}>
              <p style={styles.pauseWarningLine}>📎 Any uploaded photos won't be saved — you'll need to re-upload them for subjective questions when you resume.</p>
              <p style={styles.pauseWarningLine}>🕒 Paused drafts are automatically deleted after 7 days if not resumed.</p>
            </div>
            <div style={{display:'flex', flexDirection:'column', gap:'12px'}}>
              <button onClick={handleSaveForLater} style={styles.priBtn}>Yes, Save Snapshot Draft</button>
              <button onClick={() => setIsPaused(false)} style={styles.secBtnSmall}>No, Resume Active Session</button>
            </div>
          </div>
        </div>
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
  portalContainer: { height: '100vh', display: 'flex', flexDirection: 'column', background: '#fff', overflow: 'hidden' }, 
  topBarStyle: { height:'65px', borderBottom:'1px solid #e2e8f0', display:'flex', alignItems:'center', justifyContent:'space-between', padding:'0 25px', flexShrink:0 }, 
  headerLeft: { display:'flex', alignItems:'center', gap:'20px' }, 
  testTitle: { fontWeight:'800', fontSize:'1.1rem', display:'flex', alignItems:'center' }, 
  headerRight: { display:'flex', alignItems:'center', gap:'15px' }, 
  timerBox: { background:'#f8fafc', border:'1px solid #e2e8f0', padding:'5px 15px', borderRadius:'8px', textAlign:'center', minWidth: '120px' }, 
  timerLabel: { fontSize:'0.55rem', color:'#94a3b8', display:'block', fontWeight:'800' }, 
  pauseBtn: { padding:'8px 15px', borderRadius:'8px', border:'1px solid #e2e8f0', background:'#fff', cursor:'pointer', fontWeight:'600' }, 
  submitBtn: { padding:'10px 20px', borderRadius:'8px', background:'#22c55e', color:'#fff', border:'none', cursor: 'pointer', fontWeight:'800' }, 
  controlCenterFrame: { background: '#fcfdfe', borderBottom: '1px solid #e2e8f0', padding: '15px 40px', flexShrink: 0, position: 'sticky', top: 0, zIndex: 20 }, 
  qInfoLine: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }, 
  qBadge: { fontWeight:'800', color:'#6366f1', fontSize:'0.9rem' }, 
  marksGroup: { display:'flex', alignItems:'center', gap:'15px', fontWeight:'800', fontSize:'0.75rem' }, 
  buttonActionLine: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' }, 
  leftActions: { display: 'flex', gap: '10px', alignItems: 'center' }, 
  stopwatchBadge: { background: '#f0f9ff', color: '#0369a1', padding: '6px 12px', borderRadius: '8px', fontWeight: '800', fontSize: '0.85rem', border: '1px solid #bae6fd' }, 
  rightActions: { display: 'flex', gap: '10px' }, 
  secBtnSmall: { background: '#fff', border: '1px solid #e2e8f0', padding: '8px 15px', borderRadius: '8px', color: '#64748b', fontWeight: '700', cursor: 'pointer', fontSize: '0.8rem' }, 
  navBtn: { background: '#fff', border: '1px solid #6366f1', padding: '8px 20px', borderRadius: '8px', color: '#6366f1', fontWeight: '700', cursor: 'pointer', fontSize: '0.85rem' }, 
  priBtn: { background: '#6366f1', color: '#fff', border: 'none', padding: '10px 25px', borderRadius: '10px', fontWeight: '800', cursor: 'pointer' }, 
  mainLayout: { display:'flex', flex:1, overflow:'hidden' }, 
  sectionTabsBar: { display:'flex', alignItems:'center', justifyContent:'space-between', gap:'15px', padding:'10px 25px', borderBottom:'1px solid #e2e8f0', background:'#f8fafc', flexShrink:0 }, 
  sectionTabsScroll: { display:'flex', alignItems:'center', gap:'8px', overflowX:'auto' }, 
  sectionTab: { padding:'7px 16px', borderRadius:'8px', border:'1px solid #e2e8f0', background:'#fff', color:'#475569', fontWeight:'700', fontSize:'0.82rem', whiteSpace:'nowrap', flexShrink:0 }, 
  sectionTabActive: { background:'#000000', color:'#ffffff', border:'1px solid #000000' }, 
  sectionTabDisabled: { opacity:0.45 }, 
  submitSectionBtn: { padding:'8px 16px', borderRadius:'8px', border:'none', background:'#16a34a', color:'#fff', fontWeight:'800', fontSize:'0.82rem', whiteSpace:'nowrap', flexShrink:0, cursor:'pointer' }, 
  pauseWarningBox: { background:'#fffbeb', border:'1px solid #fde68a', borderRadius:'10px', padding:'12px 14px', marginBottom:'22px', textAlign:'left' }, 
  pauseWarningLine: { fontSize:'0.82rem', color:'#92400e', fontWeight:'600', margin:'4px 0', lineHeight:'1.4' }, 
  questionSection: { flex:1, display:'flex', flexDirection:'column', overflow:'hidden' }, 
  qContentScroll: { flex: 1, overflowY: 'auto' }, 
  qInnerFrame: { padding:'40px 60px', maxWidth:'900px', margin:'0 auto', width:'100%' }, 
  qText: { fontSize:'1.4rem', lineHeight:'1.6', color:'#1e293b', marginBottom:'35px', fontWeight:'500' }, 
  optionsGrid: { display:'grid', gap:'12px' }, 
  optCard: { padding:'18px', borderRadius:'12px', cursor:'pointer', display:'flex', alignItems:'center', gap:'15px', transition:'0.2s' }, 
  optLabel: { width:'32px', height:'32px', borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'800', fontSize:'0.85rem' }, 
  subjectiveFrame: { background:'#f8fafc', padding:'25px', borderRadius:'15px', border:'1px solid #e2e8f0', display:'flex', flexDirection:'column', gap:'20px' }, 
  uploadSectionTop: { paddingBottom:'20px', borderBottom:'1px solid #e2e8f0' }, 
  textArea: { width:'100%', height:'250px', border:'none', background:'transparent', outline:'none', fontSize:'1.1rem', resize:'none', padding:'10px' }, 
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
  delBtn: { position:'absolute', top:0, right:0, background:'red', color:'#fff', border:'none', width:'20px', height:'20px', cursor:'pointer', fontSize:'10px' }, 
  paletteSection: { width:'280px', background:'#f8fafc', borderLeft:'1px solid #e2e8f0', display:'flex', flexDirection:'column' }, 
  palHeader: { padding:'20px', fontWeight:'800', borderBottom:'1px solid #e2e8f0' }, 
  pGridScroll: { flex:1, padding:'20px', display:'grid', gridTemplateColumns:'repeat(5,1fr)', gap:'8px', overflowY:'auto' }, 
  pNum: { height:'40px', borderRadius:'8px', border:'1px solid', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'800', fontSize:'0.8rem', transition: 'all 0.2s' }, 
  overlay: { position:'fixed', inset:0, background:'rgba(15, 23, 42, 0.9)', zIndex:100, display:'flex', alignItems:'center', justifyContent:'center' }, 
  modal: { background:'#fff', padding:'40px', borderRadius:'24px', textAlign:'center', width:'380px' }, 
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
  mobileHeaderBar: { height: '60px', padding: '0 15px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', borderBottom: '1px solid #e2e8f0', flexShrink: 0 },
  mobilePauseIcon: { width: '38px', height: '38px', borderRadius: '50%', border: '1px solid #e2e8f0', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem', flexShrink: 0, cursor: 'pointer' },
  mobileTitleBlock: { flex: 1, textAlign: 'center', overflow: 'hidden' },
  mobileTimerText: { fontWeight: '800', fontSize: '1rem', color: '#1e293b' },
  mobileTestName: { fontSize: '0.7rem', color: '#64748b', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  mobileHamburger: { width: '38px', height: '38px', borderRadius: '8px', border: '1px solid #e2e8f0', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.1rem', flexShrink: 0, cursor: 'pointer' },

  // --- 📱 MOBILE PER-QUESTION INFO ROW ---
  mobileQInfoRow: { padding: '12px 16px', display: 'flex', alignItems: 'center', gap: '12px', borderBottom: '1px solid #f1f5f9', flexShrink: 0, position: 'sticky', top: 0, zIndex: 20, background: '#fff' },
  mobileQNumBadge: { width: '32px', height: '32px', borderRadius: '8px', background: '#6366f1', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '800', fontSize: '0.85rem', flexShrink: 0 },
  mobileDivider: { width: '1px', height: '22px', background: '#e2e8f0' },
  mobileStopwatch: { fontSize: '0.82rem', color: '#64748b', fontWeight: '700' },

  // --- 📱 MOBILE QUESTION CONTENT OVERRIDES ---
  qInnerFrameMobile: { padding: '20px 16px', maxWidth: '100%' },
  qTextMobile: { fontSize: '1.05rem', marginBottom: '22px' },
  optCardMobile: { padding: '14px' },

  // --- 📱 MOBILE BOTTOM ACTION BAR ---
  mobileBottomBar: { position: 'fixed', bottom: 0, left: 0, right: 0, background: '#fff', borderTop: '1px solid #e2e8f0', padding: '10px 12px', display: 'flex', gap: '8px', alignItems: 'center', zIndex: 60 },
  mobilePrevBtn: { width: '44px', height: '46px', borderRadius: '12px', border: '1px solid #e2e8f0', background: '#fff', color: '#475569', fontWeight: '800', fontSize: '1rem', flexShrink: 0, cursor: 'pointer' },
  mobileReviewBtn: { flex: '1 1 0', minWidth: 0, height: '46px', borderRadius: '12px', border: '2px solid #f59e0b', background: '#fff', color: '#f59e0b', fontWeight: '800', fontSize: '0.78rem', padding: '0 4px', cursor: 'pointer' },
  mobileReviewBtnActive: { background: '#f59e0b', color: '#fff' },
  mobileNextBtn: { flex: '1.3 1 0', minWidth: 0, height: '46px', borderRadius: '12px', background: '#6366f1', color: '#fff', border: 'none', fontWeight: '800', fontSize: '0.85rem', cursor: 'pointer' },

  // --- 📱 TOAST ---
  toastBox: { position: 'fixed', bottom: '78px', left: '50%', transform: 'translateX(-50%)', background: 'rgba(15,23,42,0.92)', color: '#fff', padding: '8px 18px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: '600', zIndex: 70, whiteSpace: 'nowrap' },

  // --- 📱 MOBILE DRAWER ---
  drawerOverlay: { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', zIndex: 150 },
  drawerPanel: { position: 'fixed', top: 0, right: 0, bottom: 0, width: '82vw', maxWidth: '340px', background: '#fff', zIndex: 151, display: 'flex', flexDirection: 'column', boxShadow: '-10px 0 30px rgba(0,0,0,0.15)' },
  drawerHeader: { padding: '18px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 },
  drawerTabsRow: { display: 'flex', gap: '8px', padding: '14px 16px', overflowX: 'auto', borderBottom: '1px solid #e2e8f0', flexShrink: 0 },
  drawerSectionTitle: { padding: '14px 16px 6px', fontWeight: '800', fontSize: '0.92rem', color: '#1e293b', flexShrink: 0 },
  drawerStatsBox: { margin: '8px 16px', border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden', flexShrink: 0 },
  drawerStatRow: { display: 'flex', justifyContent: 'space-between', padding: '10px 14px', fontSize: '0.85rem', fontWeight: '700', borderBottom: '1px solid #f1f5f9' },
  drawerGridScroll: { flex: 1, padding: '14px 16px', display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: '8px', overflowY: 'auto', alignContent: 'start' },
  drawerPNum: { aspectRatio: '1', borderRadius: '8px', border: '1px solid', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '800', fontSize: '0.78rem' },
  drawerSubmitBar: { padding: '14px 16px', borderTop: '1px solid #e2e8f0', flexShrink: 0 },
  drawerSubmitBtn: { width: '100%', padding: '14px', borderRadius: '10px', background: '#6366f1', color: '#fff', border: 'none', fontWeight: '800', fontSize: '0.95rem', cursor: 'pointer' }
};

export default TestPortal;