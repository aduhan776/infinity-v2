import React, { useEffect, useRef, useState } from 'react';
import { MAX_NOTE_CHARS, REPORT_REASONS, sendQuestionReport } from '../utils/questionReports';

// --- 🚩 "REPORT THIS QUESTION" (students) ---
// ReportButton: the small flag next to a question.
// ReportDialog: what is wrong + an optional line, then "Thanks".
// Both are used with hooks/useQuestionReports.js.

const ACCENT = '#7065BA';

const FlagIcon = ({ filled }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" />
  </svg>
);

// compact: icon only (phones)
export function ReportButton({ reported, onClick, compact = false }) {
  const text = reported ? 'Reported' : 'Report';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={reported}
      aria-label={reported ? 'You have reported this question' : 'Report this question'}
      title={reported ? 'You have reported this question' : 'Report this question'}
      style={{
        ...flagButton,
        ...(compact ? { width: '34px', height: '34px', padding: 0, justifyContent: 'center' } : {}),
        color: reported ? '#dc2626' : '#64748b',
        borderColor: reported ? '#fecaca' : '#e2e8f0',
        background: reported ? '#fef2f2' : '#ffffff',
        cursor: reported ? 'default' : 'pointer'
      }}
    >
      <FlagIcon filled={reported} />
      {!compact && text}
    </button>
  );
}

// target: { key, questionId, from, testId?, questionNo?,
//           canReportAnswer  the student can see the answer right now,
//           hasOptions, hint? (small line under the title) }
export function ReportDialog({ target, onClose, onReported }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [thanks, setThanks] = useState('');
  const cardRef = useRef(null);

  const reasons = REPORT_REASONS.filter(r => (
    (r.id !== 'wrong_answer' || target.canReportAnswer) && (r.id !== 'options' || target.hasOptions)
  ));
  const needsNote = reason === 'other';
  const canSend = !!reason && (!needsNote || !!note.trim()) && !sending;

  // Keyboard and screen readers go into the window, and back to the flag afterwards.
  useEffect(() => {
    const before = document.activeElement;
    cardRef.current?.focus({ preventScroll: true });
    return () => { if (before instanceof HTMLElement) before.focus({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    if (!thanks) return;
    const timer = setTimeout(onClose, 2200);
    return () => clearTimeout(timer);
  }, [thanks, onClose]);

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError('');
    try {
      const { questionId, testId, questionNo, from } = target;
      const result = await sendQuestionReport({ questionId, testId, questionNo, from, reason, note: note.trim() });
      onReported(target.key);
      setThanks(result.alreadyReported ? 'You have already reported this question.' : 'Thanks, we\'ll check this question.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={overlay} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <div ref={cardRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="report-question-title" style={card}>
        {thanks ? (
          <div role="status" style={{ textAlign: 'center' }}>
            <div style={tick}>✓</div>
            <h3 id="report-question-title" style={{ ...title, margin: '0 0 18px 0' }}>{thanks}</h3>
            <button type="button" onClick={onClose} style={{ ...cancelButton, padding: '12px 24px' }}>Close</button>
          </div>
        ) : (
          <>
            <h3 id="report-question-title" style={title}>Report this question</h3>
            <p style={subtitle}>What is wrong with it?{target.hint ? ` ${target.hint}` : ''}</p>

            <div style={{ display: 'grid', gap: '8px' }}>
              {reasons.map(r => (
                <label key={r.id} style={{ ...reasonRow, ...(reason === r.id ? reasonRowOn : {}) }}>
                  <input type="radio" name="report-reason" value={r.id} checked={reason === r.id} disabled={sending}
                    onChange={() => { setReason(r.id); setError(''); }} style={{ accentColor: ACCENT, margin: 0, flexShrink: 0 }} />
                  {r.label}
                </label>
              ))}
            </div>

            <textarea
              value={note}
              onChange={e => setNote(e.target.value)}
              maxLength={MAX_NOTE_CHARS}
              disabled={sending}
              rows={2}
              aria-label={needsNote ? 'What is wrong' : 'More details (optional)'}
              placeholder={needsNote ? 'Please write what is wrong' : 'Add a line if you like (optional)'}
              style={noteBox}
            />
            {note.length >= MAX_NOTE_CHARS - 50 && <div style={counter}>{note.length}/{MAX_NOTE_CHARS}</div>}
            {error && <div role="alert" style={errorBox}>{error}</div>}

            <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
              <button type="button" onClick={onClose} style={cancelButton}>Cancel</button>
              <button type="button" onClick={send} disabled={!canSend} style={{ ...sendButton, ...(canSend ? {} : { opacity: 0.5, cursor: 'not-allowed' }) }}>
                {sending ? 'Sending...' : 'Send Report'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---- styles ----
const flagButton = { display: 'inline-flex', alignItems: 'center', gap: '6px', border: '1px solid', borderRadius: '8px', padding: '7px 12px', fontSize: '0.8rem', fontWeight: 700, fontFamily: 'inherit', flexShrink: 0, boxSizing: 'border-box' };
// The space at the bottom keeps the buttons above the phone's tab bar (60px, always on top).
const overlay = { position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.4)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px 12px calc(68px + env(safe-area-inset-bottom))', boxSizing: 'border-box', zIndex: 100000 };
const card = { background: '#fff', padding: '22px', borderRadius: '20px', width: '100%', maxWidth: '400px', maxHeight: '100%', overflowY: 'auto', boxSizing: 'border-box', textAlign: 'left', border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(0,0,0,0.1)', outline: 'none', fontFamily: 'Inter, sans-serif' };
const title = { margin: '0 0 4px 0', color: '#0f172a', fontWeight: 900, fontSize: '1.1rem' };
const subtitle = { margin: '0 0 14px 0', color: '#64748b', fontSize: '0.86rem', fontWeight: 500, lineHeight: 1.5 };
const reasonRow = { display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '11px 14px', fontSize: '0.88rem', fontWeight: 600, color: '#334155', cursor: 'pointer' };
const reasonRowOn = { border: `1px solid ${ACCENT}`, background: '#f3f2fb', color: '#0f172a' };
const noteBox = { width: '100%', boxSizing: 'border-box', marginTop: '12px', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '10px 12px', fontSize: '16px', fontFamily: 'inherit', color: '#0f172a', background: '#fff', resize: 'vertical', minHeight: '64px' };
const counter = { textAlign: 'right', fontSize: '0.72rem', color: '#94a3b8', fontWeight: 600, marginTop: '4px' };
const errorBox = { background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 12px', borderRadius: '10px', fontSize: '0.82rem', fontWeight: 600, marginTop: '10px' };
const cancelButton = { flex: 1, whiteSpace: 'nowrap', padding: '12px 10px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f1f5f9', color: '#0f172a', fontWeight: 700, fontSize: '0.88rem', fontFamily: 'inherit', cursor: 'pointer' };
const sendButton = { flex: 1, whiteSpace: 'nowrap', padding: '12px 10px', borderRadius: '10px', border: 'none', background: ACCENT, color: '#fff', fontWeight: 700, fontSize: '0.88rem', fontFamily: 'inherit', cursor: 'pointer' };
const tick = { width: '44px', height: '44px', borderRadius: '50%', background: '#f0fdf4', color: '#16a34a', fontSize: '1.3rem', fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '4px auto 12px' };
