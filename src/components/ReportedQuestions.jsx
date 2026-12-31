import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../utils/apiClient';
import { readJson } from '../utils/poolImportApi';
import PoolQuestionCard from './PoolQuestionCard';
import ReportedPaper from './ReportedPaper';
import ReportSummary from './ReportSummary';
import { ACCENT, ghostBtn, muted, notice, off, panel, pill, primaryBtn, sectionTitle } from './poolImportStyles';

// --- 🚩 POOL IMPORT → "REPORTED" (admins only) ---
// Nothing is switched off by itself; the admin decides. Two lists:
//   Question Pool  one card per question (BrainFeed, AI Labs), most reported
//                  first: Edit (saved for everyone) · Remove · Ignore
//   Test Series    one group per paper with all its reported questions
//                  (ReportedPaper.jsx): edits are saved together
// Handled questions leave the list; the reports stay stored.

const API = import.meta.env.VITE_API_BASE_URL;
const LISTS = {
  pool: { label: 'Question Pool', page: 20, max: 200, hint: 'Questions from BrainFeed and AI Labs. The most reported ones come first.' },
  test: { label: 'Test Series', page: 5, max: 50, hint: 'All reported questions of a paper are together. The paper with the most reported question comes first.' }
};

const RESULT_TEXT = {
  edit: 'Saved. New sessions and tests get the corrected question.',
  remove: 'Removed. New sessions and tests will not get this question; it stays in the history of students who had it.',
  ignore: 'Report closed, the question was not changed.',
  done: 'Report closed.'
};

export default function ReportedQuestions({ counts, onCounts, reloadCounts }) {
  const [kind, setKind] = useState('pool');
  const tab = (id) => (
    <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}
      style={{ ...ghostBtn, ...(kind === id ? { background: ACCENT, border: `1px solid ${ACCENT}`, color: '#fff' } : null) }}>
      {LISTS[id].label}{counts ? ` (${counts[id]})` : ''}
    </button>
  );

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div style={panel}>
        <b style={sectionTitle}>Questions students reported</b>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>{Object.keys(LISTS).map(tab)}</div>
        <p style={muted}>{LISTS[kind].hint} A question stays in use until you decide here.</p>
      </div>
      <ReportedList key={kind} kind={kind} onCounts={onCounts} reloadCounts={reloadCounts} />
    </div>
  );
}

function ReportedList({ kind, onCounts, reloadCounts }) {
  const { page, max } = LISTS[kind];
  const [list, setList] = useState([]); // questions, or papers with questions
  const [total, setTotal] = useState(0); // waiting questions, or papers
  const [limit, setLimit] = useState(page);
  const [reloadTick, setReloadTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState(null); // { ok, text }
  const [confirmKey, setConfirmKey] = useState(null); // question waiting for "Yes, remove"
  const [actingKey, setActingKey] = useState(null);

  const applyCounts = useCallback((counts) => {
    setTotal(kind === 'test' ? counts.papers : counts.pool);
    onCounts(counts);
  }, [kind, onCounts]);

  useEffect(() => {
    let cancelled = false;
    authFetch(`${API}/api/admin/question-reports?kind=${kind}&limit=${limit}`)
      .then(readJson)
      .then(body => {
        if (cancelled) return;
        setList(body.papers || body.questions || []); setFailed(false);
        applyCounts(body.counts);
      })
      .catch(e => { if (!cancelled) { setFailed(true); setMessage({ ok: false, text: e.message }); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [kind, limit, reloadTick, applyCounts]);

  // The message floats over the list, so a good one goes away by itself.
  useEffect(() => {
    if (!message?.ok) return;
    const timer = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [message]);

  const refresh = () => { setLoading(true); setReloadTick(t => t + 1); };
  const reload = () => { setMessage(null); refresh(); };
  const showMore = () => { setLoading(true); setLimit(l => Math.min(max, l + page)); };

  const dropFromPapers = (isHandled) => setList(prev => prev
    .map(p => ({ ...p, questions: p.questions.filter(q => !isHandled(q, p.testId)) }))
    .filter(p => p.questions.length));

  // Returns false when it did not work, so an open edit form stays open.
  const act = async (item, action, question) => {
    setMessage(null);
    setActingKey(item.key);
    try {
      const body = await readJson(await authFetch(`${API}/api/admin/question-reports/resolve`, {
        method: 'POST', body: JSON.stringify({ key: item.key, action, lastReportId: item.lastReportId, question })
      }));
      if (kind === 'test') dropFromPapers(x => x.key === item.key);
      else setList(prev => prev.filter(x => x.key !== item.key));
      applyCounts(body.counts);
      setConfirmKey(null);
      setMessage({ ok: true, text: RESULT_TEXT[action] });
      if (action === 'remove') reloadCounts().catch(() => {});
      return true;
    } catch (e) {
      setMessage({ ok: false, text: e.message });
      return false;
    } finally {
      setActingKey(null);
    }
  };

  // → { saved } | { problems } | { confirm } | null when it did not work
  const savePaper = async (testId, edits, confirmed) => {
    setMessage(null);
    try {
      const body = await readJson(await authFetch(`${API}/api/admin/question-reports/save-paper`, {
        method: 'POST', body: JSON.stringify({ testId, edits, confirmed })
      }));
      if (body.saved) {
        const done = new Set(edits.map(e => e.questionNo));
        dropFromPapers((q, id) => id === testId && done.has(q.questionNo));
        applyCounts(body.counts);
        setMessage({ ok: true, text: `${body.questions} ${body.questions === 1 ? 'question' : 'questions'} saved.${body.attempts ? ` Marks of ${body.attempts} ${body.attempts === 1 ? 'attempt' : 'attempts'} corrected.` : ''}` });
        refresh(); // a report that came in after the list was loaded shows up again
      }
      return body;
    } catch (e) {
      setMessage({ ok: false, text: e.message });
      return null;
    }
  };

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <span style={muted}>{loading ? 'Loading…' : `${total} ${kind === 'test' ? (total === 1 ? 'paper' : 'papers') : (total === 1 ? 'question' : 'questions')} waiting${total > list.length ? ` · showing ${list.length}` : ''}`}</span>
        <button type="button" style={{ ...ghostBtn, ...off(loading) }} disabled={loading} onClick={reload}>Reload</button>
      </div>

      {message && <div style={{ ...notice(message.ok), position: 'sticky', top: '8px', zIndex: 5 }} role="status">{message.text}</div>}

      {kind === 'test'
        ? list.map(paper => (
          <ReportedPaper key={paper.testId} paper={paper} actingKey={actingKey} onAct={act} onSave={savePaper} />
        ))
        : list.map((item, i) => (
          <PoolCard key={item.key} item={item} index={i} acting={actingKey === item.key}
            confirming={confirmKey === item.key} onConfirm={setConfirmKey} onAct={act} />
        ))}

      {!loading && total > list.length && list.length < max && (
        <button type="button" style={ghostBtn} onClick={list.length ? showMore : reload}>{list.length ? 'Show more' : 'Load next'}</button>
      )}
      {!loading && !failed && total === 0 && <div style={notice(true)}>No open reports.</div>}
    </>
  );
}

function PoolCard({ item, index, acting, confirming, onConfirm, onAct }) {
  const button = (label, style, onClick) => (
    <button type="button" style={{ ...style, ...off(acting) }} disabled={acting} onClick={onClick}>{label}</button>
  );

  return (
    <div style={{ ...panel, display: 'grid', gap: '10px' }}>
      <ReportSummary item={item}>
        {!item.active && <span style={pill('grey')}>Not in use any more</span>}
      </ReportSummary>
      <PoolQuestionCard index={index} q={item} focusTags={item.focusTags}
        badge={`${item.subject} › ${item.chapter}${item.level ? ` · L${item.level}` : ''}`}
        footer={item.attemptedBy ? `${item.attemptedBy} attempted · ${item.correctBy} correct (${Math.round(100 * item.correctBy / item.attemptedBy)}%)` : 'Not attempted yet'}
        waitForSave saveLabel="Save & close report"
        onSave={item.type === 'Objective' ? (q) => onAct(item, 'edit', q) : undefined}
        actions={confirming ? (
          <>
            <span style={{ ...muted, alignSelf: 'center' }}>Remove this question?</span>
            {button('Yes, remove', { ...primaryBtn, background: '#dc2626' }, () => onAct(item, 'remove'))}
            {button('No', ghostBtn, () => onConfirm(null))}
          </>
        ) : (
          <>
            {button('Remove', ghostBtn, () => onConfirm(item.key))}
            {button('Ignore', ghostBtn, () => onAct(item, 'ignore'))}
          </>
        )} />
    </div>
  );
}
