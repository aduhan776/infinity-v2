import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../supabaseClient'; 
import { authFetch } from '../utils/apiClient';
import { isPreviewTest, loadAttempt } from '../utils/attempts';
import useBackClose from '../hooks/useBackClose';
import TestSummary from '../components/TestSummary';
import TestRankings from '../components/TestRankings';
import SolutionList from '../components/SolutionList';
import SolutionScreen from '../components/SolutionScreen';
import SwipePager from '../components/SwipePager';
import { ReportDialog } from '../components/ReportQuestion';
import useQuestionReports from '../hooks/useQuestionReports';
import { reportKey } from '../utils/questionReports';
import { filtersWithCounts, kindsOf } from '../utils/solutionFilters';
import { resultStats, sectionKeyOf, shortTitle } from '../utils/resultStats';

const NO_QUESTIONS = [];
const NOTHING = {};
// Only questions of the shared pool (AI Labs) can be saved to the Library.
const POOL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const AnalysisPortal = ({ results, onBack }) => {
  // 🧭 WHERE THE RESULT COMES FROM
  // Right after a submit the full report arrives as a prop. In every other case
  // (Library, "Detailed Review", reload, another device) there is only the id
  // of the attempt: the server then sends the attempt together with its paper
  // and the right answers, for Test Series and AI Labs alike.
  const { attemptId: urlAttemptId } = useParams();
  const [resolvedResults, setResolvedResults] = useState(results || null);
  const [isResolving, setIsResolving] = useState(!(results?.questions?.length > 0));
  const [resolveError, setResolveError] = useState(null);

  useEffect(() => {
    if (results?.questions?.length > 0) {
      setResolvedResults(results);
      setIsResolving(false);
      setResolveError(null);
      return;
    }
    const attemptToLoad = urlAttemptId || results?.attemptId;
    if (!attemptToLoad) {
      setIsResolving(false);
      setResolveError("No attempt specified.");
      return;
    }

    let cancelled = false;
    setIsResolving(true);
    setResolveError(null);
    loadAttempt(attemptToLoad)
      .then(report => { if (!cancelled) setResolvedResults(report); })
      .catch(err => { if (!cancelled) setResolveError(err.message); })
      .finally(() => { if (!cancelled) setIsResolving(false); });
    return () => { cancelled = true; };
  }, [urlAttemptId, results]);


  const [filter, setFilter] = useState('all'); // one filter for the list and the opened question
  const [selectedQIdx, setSelectedQIdx] = useState(null);
  const [viewingImageFor, setViewingImageFor] = useState(null); // storage path currently being fetched

  // 🖼️ Fetch a short-lived signed URL for a private subjective-upload and
  // open it in a new tab. The bucket is private, so `file.path` alone can't
  // be rendered directly — the backend verifies ownership and hands back a
  // temporary link (10 min expiry) via /api/storage/signed-url.
  const handleViewUploadedImage = async (path) => {
    if (!path) {
      alert("This image could not be found — it may not have uploaded successfully at submit time.");
      return;
    }
    setViewingImageFor(path);
    try {
      const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/storage/signed-url`, {
        method: 'POST',
        body: JSON.stringify({ path })
      });
      const data = await res.json();
      if (data.success && data.signedUrl) {
        window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
      } else {
        alert(data.error || "Could not load this image right now.");
      }
    } catch (err) {
      console.error("Signed URL fetch failed:", err);
      alert("Network error — could not load this image.");
    } finally {
      setViewingImageFor(null);
    }
  };

  // 🔙 Back closes the opened question (one marker for the whole time it is open;
  // next/prev inside it does not add history entries).
  const [shouldShowInList, setShouldShowInList] = useState(null); // the question the student comes back from
  const closeSolution = () => {
    setShouldShowInList({ index: selectedQIdx });
    setSelectedQIdx(null);
  };
  useBackClose(selectedQIdx !== null, closeSolution);
  const [savedStatus, setSavedStatus] = useState({}); 
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [activeTab, setActiveTab] = useState('analysis'); // mobile only: 'analysis' | 'solutions'

  const tabLineRef = useRef(null);
  const listRef = useRef(null);

  // --- 📱 MOBILE DETECTION (JS-based, matches rest of codebase) ---
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // --- DATA EXTRACTION ---
  const { 
    questions = NO_QUESTIONS, 
    answers = NOTHING, 
    uploads = NOTHING, 
    timeLeft = 0, 
    timeTracker = NOTHING, 
    title = "Test Results", 
    id 
  } = resolvedResults || {};

  // The score and accuracy are the saved ones, the same numbers as in the
  // Library and the ranking. They are not calculated again on this page.
  const totalScore = parseFloat(resolvedResults?.score) || 0;
  const accuracy = parseFloat(resolvedResults?.accuracy) || 0;

  const stats = useMemo(() => resultStats(questions, answers, uploads), [questions, answers, uploads]);

  // --- 🏆 RANKINGS (Test Series only) ---
  // AI Labs tests are single-student generated papers — no shared leaderboard
  // exists for them. Same signal used elsewhere in the app (TestPortal.jsx):
  // AI Labs test ids carry the "AI-" prefix ("AI-FULL-..." / "AI-TOPIC-...").
  const isTestSeriesTest = typeof id === 'string' && id.length > 0 && !id.startsWith('AI-') && !isPreviewTest(id);

  const [rankings, setRankings] = useState(null);
  const [rankingsLoading, setRankingsLoading] = useState(false);
  const [rankingsError, setRankingsError] = useState(null);

  // Fetched once per test, regardless of which tab is showing — both the
  // Rankings tab and the Rank stat in the Test Summary read this same state,
  // so there is exactly one call per test view.
  useEffect(() => {
    // Nothing to reset on the way out: every render path below is gated on
    // isTestSeriesTest, so stale data from a previous test can never show.
    if (!isTestSeriesTest) return;
    let cancelled = false;
    setRankingsLoading(true);
    setRankingsError(null);
    (async () => {
      try {
        const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/rankings?testId=${encodeURIComponent(id)}`, {
          method: 'GET'
        });
        const json = await res.json();
        if (cancelled) return;
        if (json.success) {
          setRankings({ top10: json.top10 || [], yourRank: json.yourRank || null, average: json.average ?? null, highest: json.highest ?? null });
        } else {
          setRankingsError(json.error || "Could not load rankings for this test.");
        }
      } catch (err) {
        console.error("Rankings fetch failed:", err);
        if (!cancelled) setRankingsError("Network error — could not load rankings. Please check your connection.");
      } finally {
        if (!cancelled) setRankingsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id, isTestSeriesTest]);

  // ⏱️ Average time and "got it right" per question, Test Series only. Extra
  // information: without it the solutions simply show the student's own time.
  const attemptId = resolvedResults?.attemptId;
  const [questionStats, setQuestionStats] = useState(NOTHING);
  useEffect(() => {
    if (!isTestSeriesTest || !attemptId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/attempts/${encodeURIComponent(attemptId)}/question-stats`);
        const json = await res.json();
        if (!cancelled && json.success) setQuestionStats(json.stats || NOTHING);
      } catch (err) {
        console.warn('Average times could not be loaded:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [attemptId, isTestSeriesTest]);

  const handleSaveQuestion = async (q) => {
    if (!q) return;

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert("Your session expired. Please log in again to continue.");
        return;
      }

      const response = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/toggle-save`, {
        method: 'POST',
        body: JSON.stringify({
          questionId: q.id,
          saved: true
        })
      });
      const data = await response.json();

      if (data.success) {
        setSavedStatus(prev => ({ ...prev, [q.question]: true }));
        // the filled bookmark says it
      } else {
        // Most likely cause: this question isn't from the shared pool
        // (e.g. an admin-made test, or a test generated before the pool
        // system existed) — no ledger entry exists to attach a save to.
        alert("Only questions from AI Labs can be saved to the Library for now.");
      }
    } catch (err) {
      console.error("Save to library failed:", err);
      alert("Network error — could not save the question. Please check your connection.");
    }
  };

  const formatTime = (sec) => {
    if (!sec || sec < 0) return "0s";
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  };

  // --- 💡 SOLUTIONS ---
  const kinds = useMemo(() => kindsOf(questions, answers, uploads), [questions, answers, uploads]);
  const filters = useMemo(() => filtersWithCounts(kinds), [kinds]);
  const shown = useMemo(() => kinds.flatMap((kind, i) => (filter === 'all' || kind === filter ? [i] : [])), [kinds, filter]);

  // Changed while a question is open: it stays open if it belongs to the new
  // filter, otherwise the first question of the filter opens.
  const changeFilter = (next) => {
    setFilter(next);
    if (selectedQIdx !== null && next !== 'all' && kinds[selectedQIdx] !== next) setSelectedQIdx(kinds.indexOf(next));
  };

  // 🚩 "Report this question", as in the test
  const reports = useQuestionReports(questions.length > 0);
  const keyForReport = (i) => reportKey(questions[i].id, id, i + 1);
  const reportQuestion = (i, answerIsVisible) => reports.open({
    key: keyForReport(i),
    questionId: questions[i].id,
    testId: id,
    questionNo: i + 1,
    from: 'analysis',
    canReportAnswer: answerIsVisible,
    hasOptions: questions[i].type === 'Objective'
  });

  const forSolutions = {
    questions, kinds, times: timeTracker, sections: stats.sections, sectionKey: i => sectionKeyOf(questions[i]),
    shown, filters, filter, onFilter: changeFilter, isMobile,
    canSave: i => POOL_ID.test(String(questions[i].id)), isSaved: i => !!savedStatus[questions[i].question], onSave: i => handleSaveQuestion(questions[i])
  };

  // From a circle of the Test Analysis tab: the solutions of that section. The
  // list may be hidden or filtered at that moment, so it is scrolled to after
  // the next drawing. On phones the tab scrolls, on laptops the page. Coming
  // back from a question, the list shows that question.
  const scrollListTo = (selector, block) => {
    const target = listRef.current?.querySelector(selector);
    const tab = isMobile && target?.closest('[data-page]');
    if (!target) return;
    if (!tab) { target.scrollIntoView({ block, behavior: block === 'start' ? 'smooth' : 'auto' }); return; }
    const top = target.getBoundingClientRect().top - tab.getBoundingClientRect().top;
    if (block === 'start') tab.scrollBy(0, top - 12);
    else if (top < 0 || top > tab.clientHeight - 100) tab.scrollBy(0, top - tab.clientHeight / 3);
  };
  const [sectionToShow, setSectionToShow] = useState(null);
  const openSection = (key) => {
    setActiveTab('solutions');
    setFilter('all');
    setSectionToShow({ key });
  };
  useEffect(() => {
    if (sectionToShow) scrollListTo(`[data-section="${sectionToShow.key}"]`, 'start');
  }, [sectionToShow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (shouldShowInList) scrollListTo(`[data-question="${shouldShowInList.index}"]`, 'nearest');
  }, [shouldShowInList]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- 📱 TABS (phones) --- they follow the finger, and so does the line below them
  const tabs = [['analysis', 'Test Analysis'], ['solutions', 'Solutions'], ...(isTestSeriesTest ? [['rankings', 'Rankings']] : [])];
  const tabIndex = Math.max(0, tabs.findIndex(([tab]) => tab === activeTab));
  const moveTabLine = (position, ms) => {
    const line = tabLineRef.current;
    if (!line) return;
    line.style.transition = ms ? `transform ${ms}ms cubic-bezier(.22, .8, .3, 1)` : 'none';
    line.style.transform = `translateX(${Math.min(tabs.length - 1, Math.max(0, position)) * 100}%)`;
  };

  // 🏆 The same box on the phone tab and in the laptop side panel.
  const rankingsBox = <TestRankings rankings={rankings} loading={rankingsLoading} error={rankingsError} />;

  // 🧭 while resolving via URL (reload/direct hit), or if it failed, show a
  // minimal state instead of falling through to render against empty data.
  if (isResolving) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: '14px', background: '#f8fafc' }}>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        <div style={{ width: '40px', height: '40px', border: '4px solid #e2e8f0', borderTopColor: '#1e293b', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
        <p style={{ fontSize: '0.9rem', color: '#64748b', fontWeight: '600' }}>Loading your results...</p>
      </div>
    );
  }

  if (resolveError) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: '14px', background: '#f8fafc', padding: '24px', textAlign: 'center' }}>
        <p style={{ fontSize: '1rem', color: '#dc2626', fontWeight: '700' }}>Couldn't load this attempt</p>
        <p style={{ fontSize: '0.85rem', color: '#64748b', maxWidth: '360px' }}>{resolveError}</p>
        <button
          onClick={onBack}
          style={{ marginTop: '8px', padding: '10px 20px', borderRadius: '10px', border: 'none', background: '#1e293b', color: '#fff', fontWeight: '700', fontSize: '0.85rem', cursor: 'pointer' }}
        >
          Go back
        </button>
      </div>
    );
  }

  const summary = (
    <TestSummary
      stats={stats}
      score={totalScore}
      accuracy={accuracy}
      timeLeft={formatTime(timeLeft)}
      rankings={isTestSeriesTest ? rankings : null}
      isMobile={isMobile}
      onOpenSection={openSection}
    />
  );
  const solutions = <div ref={listRef}><SolutionList {...forSolutions} onOpen={setSelectedQIdx} /></div>;

  const topLine = (
    <div style={{ ...styles.titleRow, ...(isMobile ? styles.titleRowMobile : {}) }}>
      <button type="button" onClick={onBack} aria-label="Back" style={styles.backArrow}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12H4M10.5 5.5 4 12l6.5 6.5" /></svg>
      </button>
      <h1 title={shortTitle(title)} style={{ ...styles.testName, fontSize: isMobile ? '1.1rem' : '1.5rem' }}>{shortTitle(title)}</h1>
    </div>
  );

  return (
    <>
      {isMobile ? (
        // Every tab scrolls by itself and stays as it is when another one is
        // opened, so the liquid of "Test Analysis" fills only once.
        <div style={styles.phone}>
          {topLine}
          <div style={styles.tabBarMobile}>
            {tabs.map(([tab, name]) => (
              <button key={tab} type="button" onClick={() => setActiveTab(tab)} aria-pressed={activeTab === tab}
                style={{ ...styles.tabBtnMobile, ...(activeTab === tab ? styles.tabBtnActiveMobile : {}) }}>
                {name}
              </button>
            ))}
            <span ref={tabLineRef} aria-hidden="true" style={{ ...styles.tabLine, width: `${100 / tabs.length}%` }} />
          </div>
          <SwipePager index={tabIndex} count={tabs.length} keyOf={i => tabs[i][0]} keepAll resetScroll={false}
            onChange={i => setActiveTab(tabs[i][0])} onMove={moveTabLine} pageStyle={{ background: '#f8fafc' }}
            renderPage={i => <div style={{ padding: '12px' }}>{{ analysis: summary, solutions, rankings: rankingsBox }[tabs[i][0]]}</div>} />
        </div>
      ) : (
        <div style={styles.container}>
          <div style={{ marginBottom: '24px' }}>{topLine}</div>
          <div style={{ marginBottom: '30px' }}>{summary}</div>
          {/* Solutions and Rankings side by side; an AI Labs test has no ranking. */}
          <div style={styles.splitRowDesktop}>
            <div style={{ ...styles.solutionsSection, flex: 1, minWidth: 0 }}>
              <h2 style={styles.solutionsSectionTitle}>Solutions</h2>
              {solutions}
            </div>
            {/* Its own scroll container (sticky + capped height), so paging
                through Solutions never moves this list, and vice versa. */}
            {isTestSeriesTest && <aside style={styles.rankingsPanelDesktop}>{rankingsBox}</aside>}
          </div>
        </div>
      )}

      {selectedQIdx !== null && questions[selectedQIdx] && (
        <SolutionScreen {...forSolutions} title={shortTitle(title)} answers={answers} uploads={uploads} stats={questionStats}
          current={selectedQIdx} onOpen={setSelectedQIdx} onClose={closeSolution}
          isReported={i => reports.isReported(keyForReport(i))} onReport={reportQuestion}
          onViewFile={handleViewUploadedImage} fileLoading={viewingImageFor} />
      )}
      {reports.target && <ReportDialog target={reports.target} onClose={reports.close} onReported={reports.markReported} />}
    </>
  );
};

const styles = {
  container: { padding: '30px', background: '#f8fafc', minHeight: '100vh', width: '100%', boxSizing: 'border-box' },
  phone: { position: 'fixed', inset: 0, zIndex: 40, display: 'flex', flexDirection: 'column', background: '#fff', overflow: 'hidden' },

  // ---------- TOP LINE ----------
  titleRow: { display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 },
  titleRowMobile: { padding: '12px 14px 8px', gap: '8px', flexShrink: 0 },
  backArrow: { display: 'flex', flexShrink: 0, padding: '8px', margin: '-4px 0 -4px -6px', background: 'none', border: 'none', color: '#1E293B', cursor: 'pointer' },
  testName: { margin: 0, color: '#1E293B', fontWeight: 800, lineHeight: 1.4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  tabBarMobile: { position: 'relative', display: 'flex', flexShrink: 0, borderBottom: '1px solid #E2E8F0' },
  tabBtnMobile: { flex: 1, padding: '11px 4px 12px', fontFamily: 'inherit', border: 'none', background: 'none', color: '#64748B', fontWeight: 600, fontSize: '0.88rem', cursor: 'pointer' },
  tabBtnActiveMobile: { color: '#4F46E5', fontWeight: 700 },
  tabLine: { position: 'absolute', left: 0, bottom: 0, height: '3px', background: '#4F46E5' },

  // ---------- LAPTOP: SOLUTIONS AND RANKINGS ----------
  solutionsSection: { background: '#fff', padding: '26px', borderRadius: '20px', boxShadow: '0 4px 20px rgba(0,0,0,0.05)', boxSizing: 'border-box' },
  solutionsSectionTitle: { margin: '0 0 16px 0', fontSize: '1.3rem', fontWeight: '900', color: '#1e293b' },
  splitRowDesktop: { display: 'flex', gap: '30px', alignItems: 'flex-start', width: '100%', boxSizing: 'border-box' },
  rankingsPanelDesktop: { width: '340px', flexShrink: 0, boxSizing: 'border-box', position: 'sticky', top: '30px', maxHeight: 'calc(100vh - 60px)', overflowY: 'auto' }
};

export default AnalysisPortal;
