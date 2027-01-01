import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient'; 
import { authFetch } from '../utils/apiClient';
import { clearAutosave } from '../utils/autosave';
import { useUserData } from '../context/UserDataContext';
import { OptionContent, QuestionFigure } from '../components/QuestionFigure';
import { isFigure } from '../utils/figures';
import LatexText from '../components/LatexText'; 
import useBackClose from '../hooks/useBackClose';
import useReturnState from '../hooks/useReturnState';

// --- BRAND ACCENT (same indigo used across the app — single source of truth) ---
const ACCENT = '#7065BA';

// --- 📏 DYNAMIC QUESTION FONT SIZE: longer saved questions shrink so the
// popup (max 85% viewport) never has to grow past what's comfortable to read.
const getQuestionFontSize = (text) => {
  const len = (text || '').length;
  if (len <= 60) return '1.3rem';
  if (len >= 220) return '0.92rem';
  const ratio = (len - 60) / (220 - 60);
  const size = 1.3 - ratio * (1.3 - 0.92);
  return `${size.toFixed(2)}rem`;
};

const Library = ({ onResumeTest, onViewAnalysis, onStartTest }) => {
  const { userId } = useUserData();
  const [activeSubTab, setActiveSubTab] = useState('tests'); 
  const [testFilter, setTestFilter] = useState('attempted'); 
  const [selectedItem, setSelectedItem] = useState(null); 
  const [selectedQuestionIndex, setSelectedQuestionIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  // Back from an analysis: the same attempts are open again.
  const { saved, keep } = useReturnState('library');
  const [expandedGroups, setExpandedGroups] = useState(saved?.expandedGroups || {});

  // --- CORE LIBRARY DATA STATES ---
  const [savedQuestions, setSavedQuestions] = useState([]);
  const [savedTests, setSavedTests] = useState([]); 
  const [attemptedHistory, setAttemptedHistory] = useState([]); 

  // --- LOAD DATA ENGINE FROM OFFLINE STORAGE NODES ---
  const loadLibraryData = async () => {
    try {
      // 1. Fetch Saved Questions from the shared cloud pool (attempts_ledger + question_pool)
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const savedRes = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/saved-questions`);
        const savedData = await savedRes.json();
        if (savedData.success) {
          const mappedSaved = savedData.savedQuestions.map(q => ({
            id: q.id,
            topic: q.topic || q.subject || "Saved Question",
            question: q.question,
            image: q.image || null,
            answer: (q.type === 'Objective' && Array.isArray(q.options) && q.correctOptionIndex !== null && q.correctOptionIndex !== undefined)
              ? q.options[q.correctOptionIndex]
              : "Subjective — evaluated by AI",
            explanation: q.explanation || "No explanation provided.",
            saved_at: q.savedAt
          }));
          setSavedQuestions(mappedSaved);
        } else {
          console.error("Saved questions fetch failed:", savedData.error);
          setSavedQuestions([]);
        }
      } else {
        setSavedQuestions([]);
      }

      // 2. Fetch Test Sessions — Supabase is now the single source for both
      // submitted attempts and paused drafts. Drafts used to live only in
      // IndexedDB (same-device only) and get merged in here; now the
      // periodic/immediate cloud draft sync in TestPortal keeps Supabase
      // current enough that this device-local merge is no longer needed —
      // one source, works from any device, nothing to reconcile.
      let cloudSessions = [];
      if (user) {
        const { data: cloudRows, error: cloudSessionsErr } = await supabase
          .from('test_sessions')
          .select('*')
          .eq('user_id', user.id);
        if (cloudSessionsErr) {
          console.error("Cloud test_sessions fetch failed (non-blocking):", cloudSessionsErr);
        } else {
          cloudSessions = cloudRows || [];
        }
      }
      const allSessions = cloudSessions;

      const { data: masterTests } = await supabase.from('mock_tests').select('*');

      const cloudTestsMap = {};
      if (masterTests) {
        masterTests.forEach(m => { cloudTestsMap[m.id] = m; });
      }

      // Parse and map Submitted Tests History
      const historyRows = allSessions
        .filter(row => row.status === 'submitted')
        .map(row => {
          const cloudMatch = cloudTestsMap[row.test_id] || {};
          const rawAccuracy = row.accuracy;
          const formattedAccuracy = rawAccuracy 
            ? (String(rawAccuracy).includes('%') ? rawAccuracy : `${rawAccuracy}%`)
            : "0%";

          return {
            id: row.test_id,
            attemptId: row.id,
            title: row.title,
            score: row.score || "Analyzing...",
            accuracy: formattedAccuracy,
            date: row.created_at ? new Date(row.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : "Recent",
            timeLeft: row.time_left,
            rawSeconds: row.raw_seconds,
            answers: row.answers || {},
            uploads: row.uploads || {},
            timeTracker: row.time_tracker || {},
            // No questions for "Detailed Review": the analysis page loads the
            // attempt with its paper and answers from the server by its id.
            // questions_list is only for "Reattempt Test" and only filled for
            // admins; for everybody else TestPortal loads the paper by id.
            questions_list: cloudMatch.questions_list || [],
            sections: cloudMatch.sections || null,
            hasSectionalTiming: cloudMatch.has_sectional_timing || false,
            mode: cloudMatch.category_name || row.title || "Standard",
            time: cloudMatch.time || 180,
            createdAt: row.created_at || 0 
          };
        });

      // Parse and map Paused Draft Snapshots — Supabase-only now. Everything
      // specific to an in-progress draft (lastIndex, sections, mode, the
      // paper's own questions_list, etc) lives inside draft_meta (see the
      // backend's /api/tests/save-draft), since test_sessions' regular
      // columns are shaped around a *submitted* attempt.
      const draftRows = allSessions
        .filter(row => row.status === 'draft')
        .map(row => {
          const meta = row.draft_meta || {};
          const cloudMatch = cloudTestsMap[row.test_id] || {};
          return {
            id: row.test_id, 
            title: row.title,
            lastIndex: meta.lastIndex || 0,
            currentSectionIdx: meta.currentSectionIdx || 0,
            timeLeft: row.time_left || 0,
            rawSeconds: row.raw_seconds,
            sectionTimeLeft: meta.sectionTimeLeft,
            attemptId: meta.attemptId, // the paused run goes on under its own id
            date: row.created_at ? new Date(row.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : "Recent",
            answers: row.answers || {},
            uploads: row.uploads || {},
            timeTracker: row.time_tracker || {},
            markedForReview: meta.markedForReview || [],
            // AI Labs drafts carry their own paper in draft_meta (the test
            // was never a mock_tests row to begin with); Test Series drafts
            // fall back to the mock_tests join instead.
            questions: meta.questions_list || cloudMatch.questions_list || [],
            questions_list: meta.questions_list || cloudMatch.questions_list || [],
            sections: meta.sections || cloudMatch.sections || null,
            hasSectionalTiming: meta.hasSectionalTiming || cloudMatch.has_sectional_timing || false,
            mode: meta.mode || cloudMatch.category_name || "Standard",
            time: meta.time || cloudMatch.time || 180,
            createdAt: row.created_at || 0
          };
        });

      setAttemptedHistory(historyRows.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
      setSavedTests(draftRows.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
    } catch (err) {
      console.error("Local database retrieval system failure:", err);
    }
  };

  useEffect(() => {
    loadLibraryData();
    window.addEventListener('focus', loadLibraryData);
    return () => window.removeEventListener('focus', loadLibraryData);
  }, []);

  const groupedAttempts = React.useMemo(() => {
    const groups = {};
    attemptedHistory.forEach(test => {
      const groupKey = test.id || test.title;
      if (!groups[groupKey]) {
        groups[groupKey] = {
          id: test.id,
          title: test.title,
          isAi: test.id && (String(test.id).startsWith('INF-AI') || String(test.id).startsWith('AI-') || String(test.id).startsWith('ai_')),
          isSectional: !!test.sections || (test.mode && test.mode.includes('Sectional')),
          attempts: []
        };
      }
      groups[groupKey].attempts.push(test);
    });
    return Object.values(groups);
  }, [attemptedHistory]);

  const handleShareTest = (test) => {
    try {
      if (!test?.id) return alert("This test could not be opened.");
      const shareUrl = `${window.location.origin}?testId=${test.id}`;
      navigator.clipboard.writeText(shareUrl).then(() => {
        alert("The test link is copied. You can share it now.");
      }).catch(() => {
        prompt("Copy Notification: Clipboard fallback generated string:", shareUrl);
      });
    } catch (err) {
      alert("The test link could not be copied.");
    }
  };

  const handleRemove = async (id, category, attemptId = null) => {
    if (category === 'questions') {
      if (window.confirm("Do you want to remove this question from your Library?")) {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (!user) {
            alert("Your session expired. Please log in again to continue.");
            return;
          }

          const response = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/toggle-save`, {
            method: 'POST',
            body: JSON.stringify({ questionId: id, saved: false })
          });
          const data = await response.json();

          if (data.success) {
            setSavedQuestions(savedQuestions.filter(item => item.id !== id));
            if (selectedItem && selectedItem.id === id) setSelectedItem(null);
            alert("The question was removed from your Library.");
          } else {
            alert(data.error || "Could not remove this question right now.");
          }
        } catch (err) {
          alert("Network error — could not remove the question.");
        }
      }
      return;
    }

    if (category === 'history') {
      const isRanked = attemptedHistory.some(item => item.attemptId === attemptId && !String(item.id).startsWith('AI-')); // Test Series
      if (window.confirm(`Delete this attempt from your history? This cannot be undone.${isRanked ? "\n\nYour rank in this test stays as it is." : ''}`)) {
        try {
          const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/history/${encodeURIComponent(attemptId)}`, {
            method: 'DELETE'
          });
          const resData = await res.json();
          if (!resData.success) throw new Error(resData.error || "Delete failed");
          setAttemptedHistory(attemptedHistory.filter(item => item.attemptId !== attemptId));
          if (selectedItem && selectedItem.attemptId === attemptId) setSelectedItem(null);
          alert("The attempt was deleted from your history.");
        } catch (err) {
          alert("Could not delete it. Please check your connection and try again.");
        }
      }
      return;
    }

    if (category === 'drafts') {
      if (window.confirm("Do you want to delete this paused test? Your answers in it will be lost.")) {
        try {
          const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/tests/drafts/${encodeURIComponent(id)}`, {
            method: 'DELETE'
          });
          const resData = await res.json();
          if (!resData.success) throw new Error(resData.error || "Delete failed");
          clearAutosave(userId, id);
          setSavedTests(savedTests.filter(item => item.id !== id));
          if (selectedItem && selectedItem.id === id) setSelectedItem(null);
          alert("The paused test was deleted.");
        } catch (err) {
          alert("Could not delete it. Please check your connection and try again.");
        }
      }
      return;
    }
  };

  const toggleGroupDropdown = (groupId) => {
    setExpandedGroups(prev => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  // --- 🧭 Navigation scope for the saved-question popup: the same filtered
  // list the person sees on the Questions tab, so Next/Previous/swipe/arrow
  // keys move through exactly what's visible (search included), and never
  // jump outside it.
  const visibleSavedQuestions = React.useMemo(() => {
    return savedQuestions.filter(q => q.question.toLowerCase().includes(searchQuery.toLowerCase()));
  }, [savedQuestions, searchQuery]);

  const openQuestionAt = (index) => {
    if (index < 0 || index >= visibleSavedQuestions.length) return;
    setSelectedQuestionIndex(index);
    setSelectedItem(visibleSavedQuestions[index]);
  };

  const goToNextQuestion = () => openQuestionAt(selectedQuestionIndex + 1);
  const goToPrevQuestion = () => openQuestionAt(selectedQuestionIndex - 1);

  // ⌨️ Arrow-key navigation (desktop) — only active while the question popup is open.
  useEffect(() => {
    if (!selectedItem || !selectedItem.question) return;
    const handleKeyDown = (e) => {
      if (e.key === 'ArrowRight') goToNextQuestion();
      if (e.key === 'ArrowLeft') goToPrevQuestion();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedItem, selectedQuestionIndex, visibleSavedQuestions]);

  // 👆 Swipe navigation (mobile) — left swipe = next, right swipe = previous.
  const touchStartXRef = React.useRef(null);
  const handleTouchStart = (e) => { touchStartXRef.current = e.touches[0].clientX; };
  const handleTouchEnd = (e) => {
    if (touchStartXRef.current === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const SWIPE_THRESHOLD = 50;
    if (deltaX < -SWIPE_THRESHOLD) goToNextQuestion();
    else if (deltaX > SWIPE_THRESHOLD) goToPrevQuestion();
    touchStartXRef.current = null;
  };

  useBackClose(!!(selectedItem && selectedItem.question), () => setSelectedItem(null));

  return (
    <div style={libContainer} className="lib-container">
      <style>{`
        @media (max-width: 768px) {
          .content-view { padding-left: 0 !important; padding-right: 0 !important; }
          .lib-container { padding: 10px 6px !important; }
          .lib-header h1 { font-size: 1.4rem !important; }
          .lib-tab-row { gap: 14px !important; margin-bottom: 14px !important; }
          .lib-tab-btn { padding: 8px 4px !important; font-size: 0.72rem !important; }
          .lib-item-card { flex-direction: column !important; align-items: flex-start !important; gap: 8px !important; padding: 10px 12px !important; border-radius: 12px !important; }
          .lib-item-card button { width: 100% !important; padding: 8px !important; font-size: 0.75rem !important; }
          .lib-group-card { padding: 10px 12px !important; border-radius: 14px !important; gap: 8px !important; }
          .lib-group-title { font-size: 0.9rem !important; }
          .lib-group-sub { font-size: 0.68rem !important; }
          .lib-group-actions { width: 100% !important; }
          .lib-group-actions button { flex: 1 !important; padding: 8px 4px !important; font-size: 0.68rem !important; }
          .lib-attempt-row { padding: 8px 10px !important; border-radius: 10px !important; }
          .lib-attempt-top { font-size: 0.7rem !important; }
          .lib-attempt-score { font-size: 0.75rem !important; }
          .lib-attempt-actions button { padding: 6px 4px !important; font-size: 0.62rem !important; }
          .lib-icon-box { width: 36px !important; height: 36px !important; font-size: 1rem !important; border-radius: 10px !important; }
          .lib-modal-content { padding: 18px !important; border-radius: 20px !important; max-height: 85vh !important; width: 92% !important; }
        }
      `}</style>
      {selectedItem && selectedItem.question && (
        <div style={modalOverlay} onClick={() => setSelectedItem(null)}>
          <div 
            style={{ ...modalContent, fontSize: getQuestionFontSize(selectedItem.question) }} 
            className="lib-modal-content"
            onClick={e => e.stopPropagation()}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div style={modalHeader}>
              <span style={subjectTagSmall}>{selectedItem.topic || 'Saved Question'}</span>
              <button style={closeBtn} onClick={() => setSelectedItem(null)}>✕</button>
            </div>
            <div style={modalBody}>
              <h2 style={{ ...modalQText, fontSize: '1em' }}><LatexText text={selectedItem.question} /></h2>
              <QuestionFigure image={selectedItem.image} style={{ margin: '14px 0' }} />
              <div style={correctAnswerBox}>Verified Correct Response: {isFigure(selectedItem.answer) ? <OptionContent value={selectedItem.answer} /> : selectedItem.answer}</div>
              <div style={explanationBoxModal}>
                <strong style={{display: 'block', marginBottom: '8px', color: ACCENT}}>Simple Explanation:</strong>
                <p style={{fontSize: '0.85em', color: '#334155', lineHeight: '1.6', margin: 0}}><LatexText text={selectedItem.explanation || "No explanation provided."} /></p>
              </div>
            </div>
            <div style={modalFooter}>
              <div style={modalNavRow}>
                <button 
                  onClick={goToPrevQuestion} 
                  disabled={selectedQuestionIndex === 0}
                  style={{ ...modalNavBtn, opacity: selectedQuestionIndex === 0 ? 0.35 : 1, cursor: selectedQuestionIndex === 0 ? 'default' : 'pointer' }}
                >
                  ← Previous
                </button>
                <p style={{fontSize: '0.72rem', color: '#94a3b8', margin: 0, fontWeight: '600'}}>{selectedQuestionIndex + 1} / {visibleSavedQuestions.length}</p>
                <button 
                  onClick={goToNextQuestion} 
                  disabled={selectedQuestionIndex >= visibleSavedQuestions.length - 1}
                  style={{ ...modalNavBtn, opacity: selectedQuestionIndex >= visibleSavedQuestions.length - 1 ? 0.35 : 1, cursor: selectedQuestionIndex >= visibleSavedQuestions.length - 1 ? 'default' : 'pointer' }}
                >
                  Next →
                </button>
              </div>
              <p style={{fontSize: '0.7rem', color: '#94a3b8', margin: '10px 0 0 0', textAlign: 'center'}}>Question Ref: {selectedItem.id}</p>
            </div>
          </div>
        </div>
      )}

      <header style={{ ...libHeader, marginBottom: '20px' }} className="lib-header">
        <h1 style={{color: '#1e293b', margin: 0, fontSize: '2.2rem', fontWeight: '900', letterSpacing: '-0.5px'}}>Academic Library</h1>
      </header>

      <div style={tabRow} className="lib-tab-row">
        {['tests', 'questions'].map(tab => (
           <button key={tab} className="lib-tab-btn" onClick={() => { setActiveSubTab(tab); setSearchQuery(''); }} style={{...tabStyle, color: activeSubTab === tab ? ACCENT : '#94a3b8', borderBottom: activeSubTab === tab ? `3px solid ${ACCENT}` : 'none'}}>{tab === 'tests' ? "TEST SESSIONS" : tab.toUpperCase()}</button>
        ))}
      </div>

      <div style={contentArea}>
        {activeSubTab === 'questions' && (
          <div style={verticalList}>
            {visibleSavedQuestions.map((q, idx) => (
              <div key={q.id} style={{...itemCard, borderLeft: `5px solid ${ACCENT}`, cursor: 'pointer'}} onClick={() => openQuestionAt(idx)} className="lib-item-card">
                <div style={{flex: 1}}><h4 style={{...itemTitle, fontSize: '0.95rem'}}><LatexText text={q.question} /></h4></div>
                <button onClick={(e) => { e.stopPropagation(); handleRemove(q.id, 'questions', null); }} style={{...actionBtn, color: '#ef4444', borderColor: '#fee2e2'}}>Remove</button>
              </div>
            ))}
            {savedQuestions.length === 0 && <p style={emptyStateText}>No saved questions yet.</p>}
          </div>
        )}

        {activeSubTab === 'tests' && (
          <div>
            <div style={testToggleRow}>
              <button onClick={() => setTestFilter('attempted')} style={{...testToggleBtn, background: testFilter === 'attempted' ? ACCENT : '#f1f5f9', color: testFilter === 'attempted' ? '#fff' : '#475569'}}>Completed tests</button>
              <button onClick={() => setTestFilter('saved')} style={{...testToggleBtn, background: testFilter === 'saved' ? ACCENT : '#f1f5f9', color: testFilter === 'saved' ? '#fff' : '#475569'}}>Paused tests</button>
            </div>
            
            <div style={verticalList}>
              {testFilter === 'attempted' ? (
                groupedAttempts.filter(g => g.title.toLowerCase().includes(searchQuery.toLowerCase())).map((group, i) => {
                  const isExpanded = !!expandedGroups[group.id || group.title];
                  const numericalScores = group.attempts.map(a => parseFloat(a.score) || 0);
                  const highestHistoricScore = Math.max(...numericalScores);
                  return (
                    <div key={group.id || i} className="lib-group-card" style={{ display: 'flex', flexDirection: 'column', background: 'white', padding: '20px 25px', borderRadius: '20px', border: '1px solid #e2e8f0', gap: '15px' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                          <h4 className="lib-group-title" style={{ ...itemTitle, fontSize: '1.15rem' }}>{group.title}</h4>
                          {group.isAi && <span style={aiBadge}>AI Lab</span>}
                          {group.isSectional && <span style={secBadge}>Sectional</span>}
                        </div>
                        <p className="lib-group-sub" style={{ ...itemSubText, marginTop: '5px' }}>
                          Attempts: <b>{group.attempts.length}</b> | Best score: <b style={{color: ACCENT}}>{highestHistoricScore.toFixed(2)}</b>
                        </p>
                      </div>

                      <div className="lib-group-actions" style={{ display: 'flex', gap: '8px' }}>
                        <button 
                          onClick={() => {
                            const baseTest = group.attempts[0];
                            const testPayload = {
                              id: baseTest.id,
                              title: baseTest.title,
                              time: baseTest.time || 180, 
                              sections: baseTest.sections,
                              hasSectionalTiming: baseTest.hasSectionalTiming,
                              mode: baseTest.mode,
                              questions_list: baseTest.questions_list
                            };
                            onStartTest?.(testPayload);
                          }} 
                          style={{ ...actionBtn, background: ACCENT, color: '#fff', border: 'none' }}
                        >
                          Reattempt Test
                        </button>
                        <button onClick={() => toggleGroupDropdown(group.id || group.title)} style={actionBtn}>
                          {isExpanded ? "Hide attempts" : "View attempts"}
                        </button>
                      </div>

                      {isExpanded && (
                        <div style={{ background: '#F8F7FC', padding: '15px', borderRadius: '14px', border: `1px dashed ${ACCENT}` }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {group.attempts.map((attempt, idx) => (
                              <div key={attempt.attemptId || idx} className="lib-attempt-row" style={{ display: 'flex', flexDirection: 'column', gap: '8px', background: '#fff', padding: '10px 15px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                                <div className="lib-attempt-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                  <span style={{ fontSize: '0.85rem', fontWeight: '700', color: '#475569' }}>
                                      Attempt #{group.attempts.length - idx} ({attempt.date})
                                  </span>
                                  <span className="lib-attempt-score" style={{ fontSize: '0.88rem', fontWeight: '800', color: '#1e293b' }}>
                                    {attempt.score} ({attempt.accuracy})
                                  </span>
                                </div>
                                <div className="lib-attempt-actions" style={{ display: 'flex', gap: '8px' }}>
                                  <button onClick={() => { keep({ expandedGroups }); onViewAnalysis?.(attempt); }} style={{ ...actionBtn, flex: 1, textAlign: 'center', background: ACCENT, color: '#fff', border: 'none' }}>Detailed Review</button>
                                  <button onClick={() => handleShareTest(attempt)} style={{ ...actionBtn, flex: 1, textAlign: 'center' }}>Share</button>
                                  <button onClick={() => handleRemove(null, 'history', attempt.attemptId)} style={{ ...actionBtn, flex: 1, textAlign: 'center', color: '#ef4444', borderColor: '#fee2e2' }}>Delete</button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                savedTests.filter(draft => draft.title.toLowerCase().includes(searchQuery.toLowerCase())).map(draft => (
                  <div key={draft.id} className="lib-group-card" style={{...itemCard, borderLeft: `5px solid ${ACCENT}`, flexDirection: 'column', alignItems: 'stretch', gap: '12px'}}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                      <div style={{...iconBox, background: '#f1f5f9', flexShrink: 0}} className="lib-icon-box">⏳</div>
                      <div style={{flex: 1, minWidth: 0}}><h4 style={itemTitle} className="lib-group-title">{draft.title}</h4><p style={itemSubText} className="lib-group-sub">Paused at Q{draft.lastIndex + 1} ({draft.timeLeft} mins left)</p></div>
                    </div>
                    <div className="lib-group-actions" style={{display: 'flex', gap: '10px'}}>
                       <button onClick={() => onResumeTest?.(draft)} style={{...actionBtn, flex: 1, textAlign: 'center', background: ACCENT, color: '#fff', border: 'none'}}>Continue Test</button>
                       <button onClick={() => handleRemove(draft.id, 'drafts', null)} style={{...actionBtn, flex: 1, textAlign: 'center', color: '#ef4444', borderColor: '#fee2e2'}}>Delete</button>
                    </div>
                  </div>
                ))
              )}
              {testFilter === 'attempted' && attemptedHistory.length === 0 && <p style={emptyStateText}>No completed tests yet.</p>}
              {testFilter === 'saved' && savedTests.length === 0 && <p style={emptyStateText}>No paused tests.</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const libContainer = { padding: '40px', maxWidth: '950px', margin: '0 auto' }; const libHeader = { marginBottom: '40px' }; const searchWrapper = { width: '300px' }; const searchField = { width: '100%', padding: '12px 20px', borderRadius: '12px', border: '1px solid #e2e8f0', outline: 'none', background: '#fff', fontSize: '1rem', fontWeight: '600' }; const tabRow = { display: 'flex', gap: '30px', borderBottom: '1px solid #e2e8f0', marginBottom: '30px' }; const tabStyle = { background: 'none', border: 'none', padding: '15px 10px', fontWeight: '800', cursor: 'pointer', fontSize: '0.95rem', textTransform: 'uppercase' }; const testToggleRow = { display: 'flex', gap: '15px', marginBottom: '20px' }; const testToggleBtn = { padding: '10px 20px', borderRadius: '10px', border: 'none', fontWeight: 'bold', fontSize: '0.85rem', cursor: 'pointer' }; const contentArea = { minHeight: '400px' }; const verticalList = { display: 'flex', flexDirection: 'column', gap: '15px' }; const itemCard = { background: 'white', padding: '20px 25px', borderRadius: '20px', border: '1px solid #EDEBF5', display: 'flex', alignItems: 'center', gap: '20px', boxShadow: '0 3px 12px rgba(112, 101, 186, 0.07)' }; const iconBox = { width: '50px', height: '50px', background: '#F1EFFA', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.4rem' }; const itemTitle = { margin: 0, fontSize: '1.05rem', color: '#1e293b', fontWeight: '800' }; const itemSubText = { margin: '6px 0 0 0', fontSize: '0.85rem', color: '#64748b', fontWeight: '600' }; const actionBtn = { padding: '9px 18px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#fff', cursor: 'pointer', fontWeight: '800', fontSize: '0.8rem' }; const subjectTagSmall = { background: '#F1EFFA', color: ACCENT, padding: '4px 12px', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '900', border: '1px solid #E4E1F5' }; const modalOverlay = { position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.4)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: '20px', boxSizing: 'border-box' }; const modalContent = { background: 'white', width: '90%', maxWidth: '560px', maxHeight: '85vh', overflowY: 'auto', padding: '28px', borderRadius: '26px', boxShadow: '0 20px 40px rgba(112, 101, 186, 0.18)', boxSizing: 'border-box' }; const closeBtn = { background: '#F1EFFA', border: 'none', width: '35px', height: '35px', borderRadius: '50%', cursor: 'pointer', fontSize: '1rem', fontWeight: 'bold', color: ACCENT }; const modalQText = { fontSize: '1.4rem', color: '#1e293b', padding: '15px 0 25px 0', fontWeight: '800', lineHeight: '1.4' }; const correctAnswerBox = { background: '#ECFBF3', padding: '16px', borderRadius: '15px', color: '#0f7a4f', fontWeight: '800', marginBottom: '18px', border: '1px solid #C8F0DC', fontSize: '0.92em' }; const explanationBoxModal = { padding: '20px', background: '#F8F7FC', borderRadius: '18px', borderLeft: `5px solid ${ACCENT}`, border: '1px solid #E4E1F5' }; const modalHeader = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #f1f5f9', paddingBottom: '15px' }; const modalBody = { padding: '10px 0' }; const modalFooter = { borderTop: '1px solid #f1f5f9', paddingTop: '15px', marginTop: '15px' }; const modalNavRow = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }; const modalNavBtn = { background: '#F1EFFA', color: ACCENT, border: 'none', padding: '9px 16px', borderRadius: '10px', fontWeight: '800', fontSize: '0.8rem' }; const emptyStateText = { textAlign: 'center', color: '#94a3b8', padding: '40px 0', fontSize: '0.9rem', fontWeight: '600', fontStyle: 'italic' }; const aiBadge = { fontSize: '0.72rem', background: '#F1EFFA', color: ACCENT, padding: '3px 10px', borderRadius: '6px', fontWeight: '800', border: '1px solid #E4E1F5' }; const secBadge = { fontSize: '0.72rem', background: ACCENT, color: '#ffffff', padding: '3px 10px', borderRadius: '6px', fontWeight: '800' };
const privacyNoticeBanner = { display: 'flex', gap: '15px', background: '#fafafb', border: '1px solid #e2e8f0', padding: '16px 20px', borderRadius: '16px', marginBottom: '30px', alignItems: 'center' };
const privacyIconFrame = { width: '40px', height: '40px', background: '#f1f5f9', border: '1px solid #cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '10px', fontSize: '1.2rem' };

export default Library;