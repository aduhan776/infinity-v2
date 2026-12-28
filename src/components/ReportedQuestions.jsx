import React, { useEffect, useState } from 'react';
import { authFetch } from '../utils/apiClient';
import { readJson } from '../utils/poolImportApi';
import { reasonLabel } from '../utils/questionReports';
import PoolQuestionCard from './PoolQuestionCard';
import { ghostBtn, muted, notice, off, panel, pill, primaryBtn, sectionTitle } from './poolImportStyles';

// --- 🚩 POOL IMPORT → "REPORTED" (admins only) ---
// One card per question with all its open reports, most reported first.
// Nothing is switched off by itself; the admin picks:
//   pool question         Edit (saved for everyone) · Remove · Ignore
//   Test Series question  Done · Ignore (the paper is not changed from here)
// Handled questions leave this list; the reports stay stored.

const API = import.meta.env.VITE_API_BASE_URL;
const PAGE = 20;
const MAX_SHOWN = 200; // the backend never sends more at once

const RESULT_TEXT = {
  edit: 'Saved. New sessions and tests get the corrected question.',
  remove: 'Removed. New sessions and tests will not get this question; it stays in the history of students who had it.',
  ignore: 'Report closed, the question was not changed.',
  done: 'Report closed.'
};

const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const placeName = (from, kind) => (from === 'brainfeed' ? 'BrainFeed' : from === 'analysis' ? 'Analysis' : kind === 'test' ? 'Test Series' : 'AI Labs');

export default function ReportedQuestions({ onTotal, reloadCounts }) {
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [reloadTick, setReloadTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState(null); // { ok, text }
  const [confirmKey, setConfirmKey] = useState(null); // question waiting for "Yes, remove"
  const [actingKey, setActingKey] = useState(null);

  useEffect(() => {
    let cancelled = false;
    authFetch(`${API}/api/admin/question-reports?limit=${limit}`)
      .then(readJson)
      .then(body => {
        if (cancelled) return;
        setList(body.questions || []); setTotal(body.total || 0); setFailed(false);
        onTotal(body.total || 0);
      })
      .catch(e => { if (!cancelled) { setFailed(true); setMessage({ ok: false, text: e.message }); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [limit, reloadTick, onTotal]);

  // The message floats over the list, so a good one goes away by itself.
  useEffect(() => {
    if (!message?.ok) return;
    const timer = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(timer);
  }, [message]);

  const reload = () => { setLoading(true); setMessage(null); setReloadTick(t => t + 1); };
  const showMore = () => { setLoading(true); setLimit(l => Math.min(MAX_SHOWN, l + PAGE)); };

  // Returns false when it did not work, so an open edit form stays open.
  const act = async (item, action, question) => {
    setMessage(null);
    setActingKey(item.key);
    try {
      const body = await readJson(await authFetch(`${API}/api/admin/question-reports/resolve`, {
        method: 'POST', body: JSON.stringify({ key: item.key, action, lastReportId: item.lastReportId, question })
      }));
      setList(prev => prev.filter(x => x.key !== item.key));
      setTotal(body.total);
      onTotal(body.total);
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

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div style={panel}>
        <b style={sectionTitle}>Questions students reported</b>
        <p style={{ ...muted, margin: '4px 0 10px' }}>A question stays in use until you decide here. The most reported ones come first.</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span style={muted}>{loading ? 'Loading…' : `${total} waiting${total > list.length ? ` · showing ${list.length}` : ''}`}</span>
          <button type="button" style={{ ...ghostBtn, ...off(loading) }} disabled={loading} onClick={reload}>Reload</button>
        </div>
      </div>

      {message && <div style={{ ...notice(message.ok), position: 'sticky', top: '8px', zIndex: 5 }} role="status">{message.text}</div>}

      {list.map((item, i) => (
        <ReportedCard key={item.key} item={item} index={i} acting={actingKey === item.key}
          confirming={confirmKey === item.key} onConfirm={setConfirmKey} onAct={act} />
      ))}

      {!loading && total > list.length && list.length < MAX_SHOWN && (
        <button type="button" style={ghostBtn} onClick={list.length ? showMore : reload}>{list.length ? 'Show more' : 'Load next'}</button>
      )}
      {!loading && !failed && total === 0 && <div style={notice(true)}>No open reports.</div>}
    </div>
  );
}

function ReportedCard({ item, index, acting, confirming, onConfirm, onAct }) {
  const isTest = item.kind === 'test';
  const canEdit = !isTest && item.type === 'Objective';
  const button = (label, style, onClick) => (
    <button type="button" style={{ ...style, ...off(acting) }} disabled={acting} onClick={onClick}>{label}</button>
  );

  return (
    <div style={{ ...panel, display: 'grid', gap: '10px' }}>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={pill('red')}>{item.reports} {item.reports === 1 ? 'report' : 'reports'}</span>
        {Object.entries(item.reasons).sort((a, b) => b[1] - a[1]).map(([id, n]) => (
          <span key={id} style={pill('amber')}>{reasonLabel(id)}{n > 1 ? ` × ${n}` : ''}</span>
        ))}
        {!isTest && !item.active && <span style={pill('grey')}>Not in use any more</span>}
        <span style={{ ...muted, marginLeft: 'auto' }}>Last: {when(item.lastReportedAt)}</span>
      </div>

      {item.notes.map((n, i) => (
        <div key={i} style={noteLine}>
          <span style={{ color: '#0f172a' }}>“{n.note}”</span>
          <span style={muted}> {reasonLabel(n.reason)} · {placeName(n.from, item.kind)} · {when(n.at)}</span>
        </div>
      ))}
      {item.closedBefore > 0 && <p style={muted}>{item.closedBefore} earlier {item.closedBefore === 1 ? 'report' : 'reports'} on this question already handled.</p>}

      <PoolQuestionCard index={index} q={item} focusTags={item.focusTags}
        badge={isTest
          ? `${item.testTitle}${item.sectionName ? ` › ${item.sectionName}` : ''} · Question ${item.questionNo}`
          : `${item.subject} › ${item.chapter}${item.level ? ` · L${item.level}` : ''}`}
        footer={isTest ? 'Test Series question: correct it in the paper itself. "Done" only closes the report.'
          : item.attemptedBy ? `${item.attemptedBy} attempted · ${item.correctBy} correct (${Math.round(100 * item.correctBy / item.attemptedBy)}%)` : 'Not attempted yet'}
        waitForSave saveLabel="Save & close report"
        onSave={canEdit ? (q) => onAct(item, 'edit', q) : undefined}
        actions={confirming ? (
          <>
            <span style={{ ...muted, alignSelf: 'center' }}>Remove this question?</span>
            {button('Yes, remove', { ...primaryBtn, background: '#dc2626' }, () => onAct(item, 'remove'))}
            {button('No', ghostBtn, () => onConfirm(null))}
          </>
        ) : (
          <>
            {isTest ? button('Done', primaryBtn, () => onAct(item, 'done')) : button('Remove', ghostBtn, () => onConfirm(item.key))}
            {button('Ignore', ghostBtn, () => onAct(item, 'ignore'))}
          </>
        )} />
    </div>
  );
}

const noteLine = { background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '8px 12px', fontSize: '0.88rem', fontWeight: 600, lineHeight: 1.5, overflowWrap: 'anywhere' };
