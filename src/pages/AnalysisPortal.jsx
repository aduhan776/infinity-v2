import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../supabaseClient'; 
import { authFetch } from '../utils/apiClient';
import { OptionContent, QuestionFigure } from '../components/QuestionFigure';
import { hasOnlyFigures } from '../utils/figures';
import LatexText from '../components/LatexText'; 
import { isPreviewTest, loadAttempt } from '../utils/attempts';
import useBackClose from '../hooks/useBackClose';
import TestSummary from '../components/TestSummary';
import { resultStats, sectionKeyOf, shortTitle } from '../utils/resultStats';

const NO_QUESTIONS = [];
const NOTHING = {};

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


  const [activeFilter, setActiveFilter] = useState('all');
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

  const closeDetailedReview = () => {
    setSelectedQIdx(null);
    setShowExplanation(false);
  };
  const [showExplanation, setShowExplanation] = useState(false); 

  // 🔙 Back closes the Detailed Review popup (one marker for the whole time it is open;
  // next/prev inside the popup does not add history entries).
  useBackClose(selectedQIdx !== null, () => { setSelectedQIdx(null); setShowExplanation(false); });
  const [savedStatus, setSavedStatus] = useState({}); 
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [activeTab, setActiveTab] = useState('analysis'); // mobile only: 'analysis' | 'solutions'

  // Refs for swipe detection (mobile touch only) and section scroll targets
  const touchStartXRef = useRef(null);
  const touchStartYRef = useRef(null);
  const tabTouchStartXRef = useRef(null);
  const tabTouchStartYRef = useRef(null);
  const sectionRefs = useRef({});
  const detailScrollRef = useRef(null);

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
    timeTracker = {}, 
    title = "Test Results", 
    id 
  } = resolvedResults || {};

  // The score and accuracy are the saved ones, the same numbers as in the
  // Library and the ranking. They are not calculated again on this page.
  const totalScore = parseFloat(resolvedResults?.score) || 0;
  const accuracy = parseFloat(resolvedResults?.accuracy) || 0;

  // A question whose answer key is missing (null) counts neither as right nor as wrong.
  const hasKey = (q) => (q?.correct ?? q?.correctOptionIndex ?? null) !== null;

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

  const handleSaveQuestion = async (e, q) => {
    if (e) e.stopPropagation(); 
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
        alert("Question saved to your library! 🔖");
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

  const getQStatus = (idx) => {
    if (!questions || !questions[idx]) return 'unattempted';
    const hasAns = answers[idx] !== undefined && answers[idx] !== null && answers[idx] !== "";
    const hasUp = uploads[idx] && uploads[idx].length > 0;
    if (!hasAns && !hasUp) return 'unattempted';
    if (questions[idx].type === 'Objective' && hasKey(questions[idx])) {
      const correctAns = questions[idx].correct !== undefined ? questions[idx].correct : questions[idx].correctOptionIndex;
      return parseInt(answers[idx]) === parseInt(correctAns) ? 'correct' : 'incorrect';
    }
    return 'attempted';
  };

  const filteredIndices = questions ? questions.map((_, i) => i).filter(idx => {
    const status = getQStatus(idx);
    if (activeFilter === 'attempted') return status !== 'unattempted';
    if (activeFilter === 'unattempted') return status === 'unattempted';
    if (activeFilter === 'incorrect') return status === 'incorrect';
    return true;
  }) : [];

  const hasSections = stats.sections.length > 1;

  // From a circle of the Test Analysis tab: the solutions of that section. The
  // list may be hidden or filtered at that moment, so it is scrolled to after
  // the next drawing.
  const [sectionToShow, setSectionToShow] = useState(null);
  const openSection = (key) => {
    setActiveTab('solutions');
    setActiveFilter('all');
    setSectionToShow({ key });
  };
  useEffect(() => {
    if (sectionToShow) sectionRefs.current[sectionToShow.key]?.scrollIntoView({ block: 'start', behavior: isMobile ? 'auto' : 'smooth' });
  }, [sectionToShow]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another tab starts at its top, not where the last one was scrolled to.
  const pageRef = useRef(null);
  const openTab = (tab) => {
    setActiveTab(tab);
    if (tab !== activeTab) pageRef.current?.scrollIntoView({ block: 'start' });
  };

  // --- 👉👈 SWIPE NAVIGATION (mobile touch only) ---
  // Navigates within filteredIndices so it respects whichever filter
  // (all / attempted / unattempted / incorrect) is currently active —
  // same navigable set used by the Previous/Next buttons.
  const goToAdjacentQuestion = (direction) => {
    if (selectedQIdx === null) return;
    const posInFiltered = filteredIndices.indexOf(selectedQIdx);
    if (posInFiltered === -1) return;
    const nextPos = posInFiltered + direction;
    if (nextPos < 0 || nextPos >= filteredIndices.length) return;
    setSelectedQIdx(filteredIndices[nextPos]);
    setShowExplanation(false);
    if (detailScrollRef.current) detailScrollRef.current.scrollTop = 0;
  };

  const handleTouchStart = (e) => {
    if (!isMobile) return;
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e) => {
    if (!isMobile || touchStartXRef.current === null) return;
    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    const deltaX = touchEndX - touchStartXRef.current;
    const deltaY = touchEndY - touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;

    // Ignore mostly-vertical swipes (user is scrolling, not navigating)
    if (Math.abs(deltaY) > Math.abs(deltaX)) return;
    const SWIPE_THRESHOLD = 50;
    if (deltaX > SWIPE_THRESHOLD) {
      goToAdjacentQuestion(-1); // swipe right → previous
    } else if (deltaX < -SWIPE_THRESHOLD) {
      goToAdjacentQuestion(1); // swipe left → next
    }
  };

  const currentPosInFiltered = selectedQIdx !== null ? filteredIndices.indexOf(selectedQIdx) : -1;
  const isFirstInFiltered = currentPosInFiltered <= 0;
  const isLastInFiltered = currentPosInFiltered === filteredIndices.length - 1;

  // --- 👉👈 SWIPE BETWEEN TABS (mobile only, top-level Analysis/Solutions) ---
  const handleTabTouchStart = (e) => {
    if (!isMobile) return;
    tabTouchStartXRef.current = e.touches[0].clientX;
    tabTouchStartYRef.current = e.touches[0].clientY;
  };

  const handleTabTouchEnd = (e) => {
    if (!isMobile || tabTouchStartXRef.current === null) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const deltaX = endX - tabTouchStartXRef.current;
    const deltaY = endY - tabTouchStartYRef.current;
    tabTouchStartXRef.current = null;
    tabTouchStartYRef.current = null;

    if (Math.abs(deltaY) > Math.abs(deltaX)) return; // vertical scroll, ignore
    const SWIPE_THRESHOLD = 50;
    // Mirrors the tab bar's own order. Rankings joins the sequence only when
    // it is actually rendered (Test Series only) — on an AI Labs test this
    // stays the exact two-tab analysis <-> solutions swipe it has always been.
    const tabOrder = isTestSeriesTest ? ['analysis', 'solutions', 'rankings'] : ['analysis', 'solutions'];
    const currentIdx = tabOrder.indexOf(activeTab);
    if (currentIdx === -1) return;
    if (deltaX < -SWIPE_THRESHOLD && currentIdx < tabOrder.length - 1) {
      openTab(tabOrder[currentIdx + 1]); // swipe left → next tab
    } else if (deltaX > SWIPE_THRESHOLD && currentIdx > 0) {
      openTab(tabOrder[currentIdx - 1]); // swipe right → previous tab
    }
  };

  // 🏆 Rankings body — rendered identically by the mobile Rankings tab and
  // the desktop side panel, so the two can never drift apart and neither
  // needs its own loading/error treatment. Each host supplies its own
  // container and heading; this is only the contents.
  const renderRankingsBody = () => (
    <>
      {rankingsLoading && (
        <p style={{ fontSize: '0.9rem', color: '#64748b', fontWeight: '600', margin: 0 }}>Loading rankings...</p>
      )}

      {!rankingsLoading && rankingsError && (
        <p style={{ fontSize: '0.85rem', color: '#dc2626', fontWeight: '700', margin: 0 }}>{rankingsError}</p>
      )}

      {!rankingsLoading && !rankingsError && rankings && (
        <>
          {/* After the first attempt a student has seen the answers, so only that one counts. */}
          <p style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: '600', margin: '0 0 12px 0', lineHeight: '1.45' }}>Only the 1st attempt counts for the rank.</p>
          <div style={{ ...styles.topicSection, ...(isMobile ? styles.topicSectionMobile : {}) }}>
            {rankings.yourRank ? (
              <>
                <div style={{ ...styles.topicBadge, ...(isMobile ? styles.topicBadgeMobile : {}) }}>Your Rank: {rankings.yourRank.rank}/{rankings.yourRank.total_students}</div>
                <div style={{ ...styles.topicBadge, ...(isMobile ? styles.topicBadgeMobile : {}) }}>Your 1st attempt: {Number(rankings.yourRank.score).toFixed(2)}</div>
              </>
            ) : (
              <div style={{ ...styles.topicBadge, ...(isMobile ? styles.topicBadgeMobile : {}) }}>You haven't attempted this test yet.</div>
            )}
          </div>

          <div style={{ ...styles.listGrid, ...(isMobile ? styles.listGridMobile : { gridTemplateColumns: '1fr', gap: '10px' }), marginTop: '12px' }}>
            {rankings.top10.length === 0 ? (
              <p style={{ fontSize: '0.85rem', color: '#64748b', fontStyle: 'italic', margin: 0 }}>No one has attempted this test yet.</p>
            ) : rankings.top10.map((entry, rIdx) => (
              <div key={rIdx} style={{ ...styles.qCardSmall, ...(isMobile ? styles.qCardSmallMobile : {}), background: '#fff', borderColor: '#e2e8f0' }}>
                <div style={styles.cardHeader}>
                  <span style={styles.qNum}>#{entry.rank} {entry.full_name || 'Student'}</span>
                  <span style={{ fontWeight: '800', color: '#6366f1' }}>{Number(entry.score).toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );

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

  return (
    <div ref={pageRef} style={{ ...styles.container, ...(isMobile ? styles.containerMobile : {}) }}>

      {/* ================= TOP LINE: back arrow + name of the test; on phones the tabs too ================= */}
      <div style={{ ...styles.topBar, ...(isMobile ? styles.topBarMobile : {}) }}>
        <div style={{ ...styles.titleRow, ...(isMobile ? styles.titleRowMobile : {}) }}>
          <button type="button" onClick={onBack} aria-label="Back" style={styles.backArrow}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12H4M10.5 5.5 4 12l6.5 6.5" /></svg>
          </button>
          <h1 title={shortTitle(title)} style={{ ...styles.testName, fontSize: isMobile ? '1.1rem' : '1.5rem' }}>{shortTitle(title)}</h1>
        </div>
        {isMobile && (
          <div style={styles.tabBarMobile}>
            {[['analysis', 'Test Analysis'], ['solutions', 'Solutions'], ...(isTestSeriesTest ? [['rankings', 'Rankings']] : [])].map(([tab, name]) => (
              <button key={tab} type="button" onClick={() => openTab(tab)} aria-pressed={activeTab === tab}
                style={{ ...styles.tabBtnMobile, ...(activeTab === tab ? styles.tabBtnActiveMobile : {}) }}>
                {name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div
        style={isMobile ? { width: '100%', minHeight: 'calc(100vh - 110px)', padding: '12px', boxSizing: 'border-box' } : { display: 'contents' }}
        onTouchStart={isMobile ? handleTabTouchStart : undefined}
        onTouchEnd={isMobile ? handleTabTouchEnd : undefined}
      >

      {/* ================= SECTION 1: TEST ANALYSIS =================
          Stays mounted on the other tabs, so the liquid fills only once. */}
      <div style={{ display: isMobile && activeTab !== 'analysis' ? 'none' : 'block', marginBottom: isMobile ? 0 : '30px' }}>
        <TestSummary
          stats={stats}
          score={totalScore}
          accuracy={accuracy}
          timeLeft={formatTime(timeLeft)}
          rankings={isTestSeriesTest ? rankings : null}
          isMobile={isMobile}
          onOpenSection={openSection}
        />
      </div>

      {/* 🖥️ On desktop, Solutions and Rankings sit side by side in a flex row.
          Everywhere else (mobile, or an AI Labs test with no leaderboard) this
          wrapper is display:contents, so the layout is exactly what it was
          before — Solutions simply stays a direct child of the container. */}
      <div style={!isMobile && isTestSeriesTest ? styles.splitRowDesktop : { display: 'contents' }}>

      {/* ================= SECTION 2: SOLUTIONS / QUESTIONS LIST ================= */}
      {(!isMobile || activeTab === 'solutions') && (
      <div style={{ ...styles.solutionsSection, ...(isMobile ? styles.solutionsSectionMobile : {}), ...(!isMobile && isTestSeriesTest ? { flex: 1, minWidth: 0 } : {}) }}>
        <h2 style={{ ...styles.solutionsSectionTitle, ...(isMobile ? styles.solutionsSectionTitleMobile : {}) }}>Solutions</h2>

        {/* Section nav — only shown for multi-section papers */}
        {hasSections && (
          <div style={{ ...styles.sectionNavBar, ...(isMobile ? styles.horizontalScrollMobile : {}) }}>
            {stats.sections.map(sec => (
              <button
                key={sec.key}
                onClick={() => openSection(sec.key)}
                style={{ ...styles.sectionNavBtn, ...(isMobile ? styles.noWrapMobile : {}) }}
              >
                {sec.name}
              </button>
            ))}
          </div>
        )}

        <div style={{ ...styles.filterBar, ...(isMobile ? styles.horizontalScrollMobile : {}) }}>
          {['all', 'attempted', 'unattempted', 'incorrect'].map(f => (
            <button key={f} 
               style={{
                 ...(activeFilter === f ? styles.activeFilter : styles.filterBtn),
                 ...(isMobile ? styles.noWrapMobile : {})
               }}
               onClick={() => setActiveFilter(f)}>
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>

        <div style={{ ...styles.listGrid, ...(isMobile ? styles.listGridMobile : {}) }}>
          {filteredIndices.map((idx, place) => {
            if (!questions[idx]) return null;
            const status = getQStatus(idx);
            const isIncorrect = status === 'incorrect';
            const bgColor = status === 'correct' ? '#f0fdf4' : isIncorrect ? '#fef2f2' : '#fff';
            const borderColor = status === 'correct' ? '#22c55e' : isIncorrect ? '#ef4444' : '#e2e8f0';
            const isQuestionSaved = !!savedStatus[questions[idx].question];
            const secKey = sectionKeyOf(questions[idx]);

            // Attach a ref to the first card of each new section, so the
            // section nav bar can scroll to it.
            const isFirstOfSection = hasSections && secKey !== null && (place === 0 || sectionKeyOf(questions[filteredIndices[place - 1]]) !== secKey);

            return (
              <div
                key={idx}
                ref={isFirstOfSection ? (node) => { sectionRefs.current[secKey] = node; } : null}
                style={{ ...styles.qCardSmall, background: bgColor, borderColor: borderColor, scrollMarginTop: isMobile ? '110px' : '20px', ...(isMobile ? styles.qCardSmallMobile : {}) }}
                onClick={() => { setSelectedQIdx(idx); setShowExplanation(false); }}
              >
                <div style={styles.cardHeader}>
                  <span style={styles.qNum}>Question {idx + 1} ({questions[idx].type})</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button 
                      onClick={(e) => handleSaveQuestion(e, questions[idx])}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.05rem', padding: '2px', opacity: isQuestionSaved ? 1 : 0.35, transition: '0.15s ease' }}
                      title="Bookmark Question"
                    >
                      🔖
                    </button>
                    <span style={{ fontWeight: '800', color: isIncorrect ? '#ef4444' : '#22c55e' }}>
                       {/* 🚨 FIXED TARGET MAPPING KEY FROM selectedQIdx TO NATIVE LOOP INDEX */}
                       {questions[idx]?.type === 'Subjective' 
                         ? `${(questions[idx].score_given || 0).toFixed(1)} / ${parseFloat(String(questions[idx].marks || '10')).toFixed(1)}`
                         : (isIncorrect ? questions[idx].neg : (status === 'unattempted' ? '0.0' : questions[idx].marks))}
                    </span>
                  </div>
                </div>
                <p style={styles.qTruncated}><LatexText text={questions[idx].question} compactSpacing /></p>
                <div style={styles.smallTime}>⏱️ Time Taken: {formatTime(timeTracker[idx])}</div>
              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* ================= SECTION 3a: RANKINGS — DESKTOP SIDE PANEL ================= */}
      {/* Its own scroll container (sticky + capped height + overflowY), so
          paging through Solutions never moves this list, and vice versa. */}
      {!isMobile && isTestSeriesTest && (
        <aside style={styles.rankingsPanelDesktop}>
          <h2 style={styles.solutionsSectionTitle}>Rankings</h2>
          {renderRankingsBody()}
        </aside>
      )}

      </div>

      {/* ================= SECTION 3b: RANKINGS — MOBILE TAB (Test Series only) ================= */}
      {isMobile && activeTab === 'rankings' && isTestSeriesTest && (
      <div style={{ ...styles.solutionsSection, ...styles.solutionsSectionMobile }}>
        <h2 style={{ ...styles.solutionsSectionTitle, ...styles.solutionsSectionTitleMobile }}>Rankings</h2>
        {renderRankingsBody()}
      </div>
      )}

      </div>

      {selectedQIdx !== null && questions[selectedQIdx] && (
        <div style={{ ...styles.overlay, ...(isMobile ? styles.overlayMobile : {}) }}>
          <div
            style={{ ...styles.detailContainer, ...(isMobile ? styles.detailContainerMobile : {}) }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div style={{ ...styles.detailHeader, ...(isMobile ? styles.detailHeaderMobile : {}) }}>
              <div style={{display:'flex', gap:'15px', alignItems:'center'}}>
                <h3 style={{margin:0, fontSize: isMobile ? '1rem' : '1.17rem'}}>Q. {selectedQIdx + 1} Detailed Review</h3>
                {!isMobile && <span style={styles.topicTag}>#EXAM_ANALYSIS</span>}
              </div>
              <button onClick={closeDetailedReview} style={styles.closeBtn}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                Close
              </button>
            </div>

            {isMobile && (
              <div style={styles.swipeHint}>← Swipe to navigate questions →</div>
            )}

            <div style={{ ...styles.detailBody, ...(isMobile ? styles.detailBodyMobile : {}) }}>
               
              <div style={{ ...styles.detailLeft, ...(isMobile ? styles.detailLeftMobile : {}) }}>
                <div ref={detailScrollRef} style={{ ...styles.detailLeftScrollArea, ...(isMobile ? styles.detailLeftScrollAreaMobile : {}) }}>
                  <div style={styles.metaRow}>
                    <span style={styles.metaItem}>⏱️ <strong>Your Time:</strong> {formatTime(timeTracker[selectedQIdx])}</span>
                    <span style={styles.metaItem}>📈 <strong>Score Given:</strong> {questions[selectedQIdx].type === 'Subjective' ? `${questions[selectedQIdx].score_given || 0} Marks` : ''}</span>
                  </div>
                  <p style={{...styles.detailText, fontSize: isMobile ? '0.95rem' : '1.05rem'}}><LatexText text={questions[selectedQIdx].question} compactSpacing /> </p>
                  <QuestionFigure image={questions[selectedQIdx].image} />
                   
                  {questions[selectedQIdx].type === 'Objective' ? (
                    <div style={{ ...styles.detailOptions, ...(hasOnlyFigures(questions[selectedQIdx].options) ? { gridTemplateColumns: '1fr 1fr', maxWidth: '560px', margin: '0 auto' } : {}) }}>
                      {(questions[selectedQIdx].options || []).map((opt, oIdx) => {
                        const correctAns = questions[selectedQIdx].correct !== undefined ? questions[selectedQIdx].correct : questions[selectedQIdx].correctOptionIndex;
                        const isCorrect = oIdx === parseInt(correctAns);
                        const isUserChoice = answers[selectedQIdx] !== undefined && oIdx === parseInt(answers[selectedQIdx]);
                        
                        let borderStyle = '1px solid #e2e8f0';
                        let bgStyle = '#fff';
                        if (isCorrect) {
                          borderStyle = '2px solid #22c55e';
                          bgStyle = '#f0fdf4';
                        } else if (isUserChoice) {
                          borderStyle = '2px solid #ef4444';
                          bgStyle = '#fef2f2';
                        }
                        return (
                          <div key={oIdx} style={{
                            ...styles.detailOpt,
                            ...(isMobile ? styles.detailOptMobile : {}),
                            border: borderStyle,
                            background: bgStyle
                          }}>
                            <span>{String.fromCharCode(64 + oIdx + 1)}. <OptionContent value={opt} label={String.fromCharCode(65 + oIdx)} compactSpacing /> </span>
                            {isCorrect && isUserChoice && <span style={{ color: '#22c55e', fontWeight: 'bold' }}>✨ Correct Answer & Your Choice</span>}
                            {isCorrect && !isUserChoice && <span style={{ color: '#16a34a', fontWeight: 'bold' }}>🎯 Correct Answer</span>}
                            {isUserChoice && !isCorrect && <span style={{ color: '#ef4444', fontWeight: 'bold' }}>❌ Your Wrong Choice</span>}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                      <div style={styles.subAnalysis}>
                        <div style={styles.subPreview}>
                          <strong>Your Uploaded Answer Copy:</strong>
                          {uploads[selectedQIdx] && uploads[selectedQIdx].length > 0 ? (
                            <div style={styles.thumbGrid}>
                              {uploads[selectedQIdx].map((file, fi) => (
                                <div key={fi} style={{textAlign:'center', background:'#f8fafc', padding:'5px', borderRadius:'6px', border:'1px solid #e2e8f0'}}>
                                  <span style={{fontSize:'0.7rem', fontWeight:'bold', display:'block', color:'#64748b', marginBottom:'4px'}}>{file.name || "Handwritten Sheet"}</span>
                                  {file.path ? (
                                    <button
                                      onClick={() => handleViewUploadedImage(file.path)}
                                      disabled={viewingImageFor === file.path}
                                      style={{fontSize:'0.72rem', background:'#e0e7ff', color:'#4338ca', padding:'4px 8px', borderRadius:'4px', fontWeight:'bold', border:'none', cursor: viewingImageFor === file.path ? 'wait' : 'pointer'}}
                                    >
                                      {viewingImageFor === file.path ? "Loading..." : "🖼️ View Image"}
                                    </button>
                                  ) : (
                                    <span style={{fontSize:'0.72rem', background:'#fee2e2', color:'#991b1b', padding:'4px 8px', borderRadius:'4px', fontWeight:'bold'}}>Upload unavailable</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : <p style={{color:'#64748b', fontSize:'0.9rem', fontStyle:'italic'}}>{answers[selectedQIdx] || "No digital handwritten sheet snapshot uploaded."}</p>}
                        </div>
                      </div>

                      <div style={{ background: '#f8fafc', padding: '20px', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
                        <strong style={{ color: '#4f46e5', fontSize: '0.9rem', display: 'block', marginBottom: '12px' }}>
                          📝 What You Covered (AI Point Summary):
                        </strong>
                        <ul style={{ paddingLeft: '20px', margin: 0, display: 'flex', flexDirection: 'column', gap: '8px', listStyleType: 'square' }}>
                          {questions[selectedQIdx].ai_evaluation?.student_points ? (
                            questions[selectedQIdx].ai_evaluation.student_points.map((point, pIdx) => (
                              <li key={pIdx} style={{ fontSize: '0.92rem', color: '#334155', fontWeight: '600', lineHeight: '1.4' }}>
                                {point}
                              </li>
                            ))
                          ) : (
                            <li style={{ fontSize: '0.92rem', color: '#64748b', fontStyle: 'italic' }}>
                              You did not answer this question.
                            </li>
                          )}
                        </ul>
                      </div>
                    </div>
                  )}

                  {/* On mobile, AI explanation is stacked inline below the question
                      instead of living in a separate side panel (see detailRight). */}
                  {(showExplanation || isMobile) && (
                    <div style={styles.inlineExplanationCard}>
                      <strong style={{ color: '#6366f1', display: 'block', marginBottom: '6px', fontSize: '0.95rem' }}>
                         {questions[selectedQIdx].type === 'Subjective' ? '🎯 How to improve:' : '💡 Explanation:'}
                      </strong>
                      <p style={{ margin: 0, fontSize: '0.92rem', color: '#334155', lineHeight: '1.5' }}>
                        {questions[selectedQIdx].type === 'Subjective'
                          ? <LatexText text={questions[selectedQIdx].ai_evaluation?.scope_of_improvement || "No recommendations generated."} />
                          : <LatexText text={questions[selectedQIdx].explanation || "No explanation available."} />
                        }
                      </p>
                    </div>
                  )}
                </div>

                <div style={{ ...styles.detailFixedNavRow, ...(isMobile ? styles.detailFixedNavRowMobile : {}) }}>
                  <button onClick={() => goToAdjacentQuestion(-1)} disabled={isFirstInFiltered} style={styles.navBtn}>
                    {isMobile ? '◀' : 'Previous'}
                  </button>
                  {!isMobile && (
                    <button onClick={() => setShowExplanation(!showExplanation)} style={{ ...styles.doubtBtn, background: showExplanation ? '#ef4444' : '#1e293b' }}>
                      {showExplanation ? "📖 Hide Explanation" : "💡 Show Explanation"}
                    </button>
                  )}
                  <button 
                    onClick={(e) => handleSaveQuestion(e, questions[selectedQIdx])}
                    disabled={!!savedStatus[questions[selectedQIdx].question]}
                    style={{ ...styles.doubtBtn, background: savedStatus[questions[selectedQIdx].question] ? '#10b981' : '#6366f1', color: '#fff', border: 'none' }}
                  >
                    {savedStatus[questions[selectedQIdx].question] ? (isMobile ? "📁 Saved" : "📁 Question Saved") : (isMobile ? "🔖 Save" : "🔖 Save to Library")}
                  </button>
                  <button onClick={() => goToAdjacentQuestion(1)} disabled={isLastInFiltered} style={styles.navBtn}>
                    {isMobile ? '▶' : 'Next'}
                  </button>
                </div>
              </div>

              {!isMobile && (
                <div style={styles.detailRight}>
                  <h4 style={styles.explanationTitle}>
                    {questions[selectedQIdx].type === 'Subjective' ? '🎯 AI Feedback:' : '🧠 Explanation:'}
                  </h4>
                  <div style={styles.explanationText}>
                   {questions[selectedQIdx].type === 'Subjective'
                      ? <LatexText text={questions[selectedQIdx].ai_evaluation?.scope_of_improvement || "This answer was not checked."} />
                      : <LatexText text={questions[selectedQIdx].explanation || "No explanation available."} />
                    }
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const styles = {
  container: { padding: '30px', background: '#f8fafc', minHeight: '100vh', width: '100%', boxSizing: 'border-box' },
  containerMobile: { padding: 0, overflowX: 'clip' }, // not 'hidden': that would stop the top line from sticking

  // ---------- TOP LINE ----------
  topBar: { marginBottom: '24px' },
  topBarMobile: { position: 'sticky', top: 0, zIndex: 20, background: '#fff', marginBottom: 0 },
  titleRow: { display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 },
  titleRowMobile: { padding: '12px 14px 8px', gap: '8px' },
  backArrow: { display: 'flex', flexShrink: 0, padding: '8px', margin: '-4px 0 -4px -6px', background: 'none', border: 'none', color: '#1E293B', cursor: 'pointer' },
  testName: { margin: 0, color: '#1E293B', fontWeight: 800, lineHeight: 1.4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 },
  tabBarMobile: { display: 'flex', borderBottom: '1px solid #E2E8F0' },
  tabBtnMobile: { flex: 1, padding: '11px 4px 9px', fontFamily: 'inherit', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottom: '3px solid transparent', background: 'none', color: '#64748B', fontWeight: 600, fontSize: '0.88rem', cursor: 'pointer' },
  tabBtnActiveMobile: { color: '#4F46E5', borderBottom: '3px solid #4F46E5', fontWeight: 700 },

  // ---------- RANKINGS ----------
  topicSection: { display: 'flex', gap: '10px', marginTop: '20px' },
  topicSectionMobile: { flexDirection: 'column', gap: '6px', marginTop: '10px' },

  topicBadge: { background: '#f1f5f9', padding: '6px 15px', borderRadius: '8px', fontSize: '0.8rem', fontWeight: '700', color: '#475569', boxSizing: 'border-box' },
  topicBadgeMobile: { width: '100%', textAlign: 'center', fontSize: '0.72rem', padding: '7px 10px' },

  // ---------- SECTION 2: SOLUTIONS ----------
  solutionsSection: { background: '#fff', padding: '30px', borderRadius: '20px', boxShadow: '0 4px 20px rgba(0,0,0,0.05)', width: '100%', boxSizing: 'border-box' },
  splitRowDesktop: { display: 'flex', gap: '30px', alignItems: 'flex-start', width: '100%', boxSizing: 'border-box' },
  rankingsPanelDesktop: { background: '#fff', padding: '24px', borderRadius: '20px', boxShadow: '0 4px 20px rgba(0,0,0,0.05)', width: '340px', flexShrink: 0, boxSizing: 'border-box', position: 'sticky', top: '30px', maxHeight: 'calc(100vh - 60px)', overflowY: 'auto' },
  solutionsSectionMobile: { padding: '12px', borderRadius: '12px' },

  solutionsSectionTitle: { margin: '0 0 20px 0', fontSize: '1.3rem', fontWeight: '900', color: '#1e293b' },
  solutionsSectionTitleMobile: { fontSize: '0.95rem', marginBottom: '10px' },

  sectionNavBar: { display: 'flex', gap: '8px', marginBottom: '18px', width: '100%', boxSizing: 'border-box' },
  sectionNavBtn: { background: '#eef2ff', color: '#4338ca', border: '1px solid #c7d2fe', padding: '8px 16px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: '800', cursor: 'pointer' },

  filterBar: { display: 'flex', gap: '10px', marginBottom: '25px', width: '100%', boxSizing: 'border-box' },
  filterBtn: { padding: '8px 18px', borderRadius: '20px', border: '1px solid #e2e8f0', background: '#fff', cursor: 'pointer', fontSize: '0.85rem' },
  activeFilter: { padding: '8px 18px', borderRadius: '20px', border: 'none', background: '#6366f1', color: '#fff', fontWeight: 'bold', fontSize: '0.85rem' },

  // Shared pattern for horizontally-scrolling rows on mobile (section nav, filter bar)
  horizontalScrollMobile: { overflowX: 'auto', flexWrap: 'nowrap', WebkitOverflowScrolling: 'touch', paddingBottom: '4px', marginBottom: '12px' },
  noWrapMobile: { flexShrink: 0, whiteSpace: 'nowrap', padding: '6px 12px', fontSize: '0.72rem' },

  listGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '15px', width: '100%', boxSizing: 'border-box' },
  listGridMobile: { gridTemplateColumns: '1fr', gap: '8px' },

  qCardSmall: { padding: '15px', borderRadius: '12px', border: '2px solid', cursor: 'pointer', transition: '0.3s', width: '100%', maxWidth: '520px', margin: '0 auto', boxSizing: 'border-box' },
  qCardSmallMobile: { padding: '12px', borderRadius: '10px', maxWidth: '100%' },

  cardHeader: { display: 'flex', justifyContent: 'space-between', marginBottom: '8px', gap: '8px' },
  qNum: { fontWeight: '800', color: '#64748b', fontSize: '0.75rem' },
  qTruncated: { fontSize: '0.8rem', fontWeight: '600', margin: '0 0 10px 0', height: '2.3em', lineHeight: '1.15em', overflow: 'hidden' },
  smallTime: { fontSize: '0.7rem', color: '#94a3b8', fontWeight: '700' },

  overlay: { position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.9)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', boxSizing: 'border-box' },
  overlayMobile: { padding: 0 },

  detailContainer: { background: '#fff', width: '100%', maxWidth: '1100px', height: '85vh', borderRadius: '20px', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box' },
  detailContainerMobile: { height: '100vh', maxHeight: '100vh', width: '100vw', maxWidth: '100vw', borderRadius: 0 },

  detailHeader: { padding: '20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fcfdfe' },
  detailHeaderMobile: { padding: '14px 16px' },

  swipeHint: { textAlign: 'center', fontSize: '0.7rem', color: '#94a3b8', padding: '4px 0', background: '#fcfdfe', borderBottom: '1px solid #f1f5f9' },

  topicTag: { fontSize: '0.7rem', background: '#e0e7ff', color: '#4338ca', padding: '4px 12px', borderRadius: '15px', fontWeight: 'bold' },
  closeBtn: { background: '#F1EFFA', border: 'none', color: '#7065BA', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '20px' },

  detailBody: { display: 'flex', flex: 1, overflow: 'hidden' },
  detailBodyMobile: { flexDirection: 'column' },

  detailLeft: { flex: 1.2, display: 'flex', flexDirection: 'column', background: '#fff', borderRight: '1px solid #e2e8f0', overflow: 'hidden' },
  detailLeftMobile: { flex: 1, borderRight: 'none', width: '100%' },

  detailLeftScrollArea: { flex: 1, overflowY: 'auto', padding: '30px', boxSizing: 'border-box' },
  detailLeftScrollAreaMobile: { padding: '16px' },

  detailFixedNavRow: { padding: '20px 30px', background: '#fff', borderTop: '1px solid #e2e8f0', display: 'flex', gap: '10px', flexShrink: 0, boxSizing: 'border-box' },
  detailFixedNavRowMobile: { padding: '12px 14px', gap: '8px' },

  detailRight: { flex: 0.8, padding: '30px', background: '#f8fafc', overflowY: 'auto' },
  explanationTitle: { margin: '0 0 15px 0', color: '#1e293b', fontSize: '1.05rem', fontWeight: '800' },
  explanationText: { color: '#475569', fontSize: '0.95rem', lineHeight: '1.6', fontWeight: '500' },

  metaRow: { display: 'flex', gap: '20px', marginBottom: '20px', borderBottom: '1px solid #f1f5f9', paddingBottom: '15px', flexWrap: 'wrap' },
  metaItem: { fontSize: '0.8rem', color: '#475569' },
  detailText: { fontSize: '1.05rem', fontWeight: '600', marginBottom: '20px', lineHeight: '1.35' },

  detailOptions: { display: 'grid', gap: '10px', boxSizing: 'border-box' },
  detailOpt: { padding: '12px 14px', borderRadius: '10px', fontSize: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', boxSizing: 'border-box', maxWidth: '560px', margin: '0 auto', width: '100%' },
  detailOptMobile: { padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start', gap: '5px', fontSize: '0.8rem', maxWidth: '100%' },

  navBtn: { flex: 1, padding: '12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#fff', fontWeight: 'bold', cursor: 'pointer' },
  doubtBtn: { flex: 1.5, background: '#1e293b', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 'bold', cursor: 'pointer', transition: 'all 0.2s ease' },

  subAnalysis: { background: '#fff', border: '1px solid #e2e8f0', padding: '20px', borderRadius: '12px', boxSizing: 'border-box' },
  subPreview: { display: 'flex', flexDirection: 'column', gap: '10px' },
  thumbGrid: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '10px' },
  prevImg: { width: '80px', height: '100px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #cbd5e1' },
  inlineExplanationCard: {
    marginTop: '25px',
    padding: '16px 20px',
    background: '#f0f9ff',
    borderRadius: '14px',
    borderLeft: '5px solid #0284c7',
    boxShadow: '0 4px 12px rgba(0,0,0,0.02)',
    textAlign: 'left',
    animation: 'fadeIn 0.2s ease',
    boxSizing: 'border-box'
  }
};

export default AnalysisPortal;
