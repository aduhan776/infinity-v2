import React, { useRef, useState } from 'react';
import { authFetch } from '../utils/apiClient';

// Topic box backed by POST /api/pool/match-topic.
// The API is rate limited, so it is only called on blur, Enter or "Check" —
// never on every keystroke.
//
// Props:
//   subjects         optional string[]: only match inside these subjects
//   value            the selected option, or null
//   onChange         (option | null) => void
//                    option = a match-topic option ({ label, detail, subject, kind, subtopicIds,
//                    focusTag?, crossTopic? }; utils/practiceTarget.js turns it into a request)
//                    plus `query` (the text the student typed), or
//                    { kind: 'offSyllabus', subject, text, label } when allowOffSyllabus
//   allowOffSyllabus show "Practise it anyway" when nothing matched
//   subjectList      subjects for the off-syllabus dropdown (strings or { subject })
//   placeholder
//
// To clear the box from outside (e.g. after saving a form), remount it with a new key.

const errorFor = (status, data) => {
  if (status === 429) return 'Too many checks in a short time. Please wait a minute and try again.';
  return (data && data.error) || 'Could not check this topic. Please try again.';
};

const TopicMatcher = ({ subjects, value, onChange, allowOffSyllabus = false, subjectList = [], placeholder = 'e.g. Fundamental Rights, Percentage, Tenses' }) => {
  const [text, setText] = useState(() => (value ? (value.query || value.text || value.label || '') : ''));
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null); // { key, match, options }
  const [offSubject, setOffSubject] = useState('');
  const reqIdRef = useRef(0);

  const scopeKey = Array.isArray(subjects) && subjects.length ? subjects.join('|') : '';
  const resultFresh = Boolean(result) && result.key === `${text.trim().toLowerCase()}::${scopeKey}`;

  const subjectNames = (subjectList || [])
    .map(s => (typeof s === 'string' ? s : s && s.subject))
    .filter(Boolean);
  const defaultOffSubject = Array.isArray(subjects) && subjects.length === 1 ? subjects[0] : '';
  const chosenOffSubject = offSubject || defaultOffSubject;

  const select = (opt) => onChange({ ...opt, query: text.trim() });

  const runCheck = async (force = false) => {
    const q = text.trim();
    if (q.length < 2) {
      if (q.length) setError('Type at least 2 letters.');
      return;
    }
    const key = `${q.toLowerCase()}::${scopeKey}`;
    if (!force && result && result.key === key) return; // same text and scope: nothing new to ask
    const reqId = ++reqIdRef.current;
    setChecking(true);
    setError('');
    try {
      const body = { text: q.slice(0, 120) };
      if (Array.isArray(subjects) && subjects.length) body.subjects = subjects;
      const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/match-topic`, {
        method: 'POST',
        body: JSON.stringify(body)
      });
      let data = null;
      try { data = await res.json(); } catch { /* non-JSON error page: handled below */ }
      if (reqId !== reqIdRef.current) return;
      if (!res.ok || !data || !data.success) {
        setResult(null);
        setError(errorFor(res.status, data));
        return;
      }
      const options = Array.isArray(data.options) ? data.options : [];
      const match = options.length ? data.match : 'none';
      setResult({ key, match, options });
      if (match === 'exact' && options.length === 1) onChange({ ...options[0], query: q });
    } catch {
      if (reqId !== reqIdRef.current) return;
      setResult(null);
      setError('Could not check this topic. Please check your connection and try again.');
    } finally {
      if (reqId === reqIdRef.current) setChecking(false);
    }
  };

  const handleType = (raw) => {
    setText(raw);
    setError('');
    setResult(null);
    reqIdRef.current += 1; // a check still in flight is now stale
    setChecking(false);
    if (value) onChange(null);
  };

  const handleChange = () => {
    onChange(null);
    if (!resultFresh) runCheck(true);
  };

  const practiseAnyway = () => {
    if (!chosenOffSubject) { setError('Please pick a subject for this topic.'); return; }
    const t = text.trim();
    onChange({ kind: 'offSyllabus', subject: chosenOffSubject, text: t, label: t });
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
        <input
          style={{ ...inputStyle, ...(value ? pickedInput : {}) }}
          placeholder={placeholder}
          value={text}
          onChange={e => handleType(e.target.value)}
          onBlur={() => { if (!value) runCheck(); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (!value) runCheck(); } }}
          autoComplete="off"
        />
        <button
          type="button"
          style={{ ...checkBtn, opacity: checking || !text.trim() ? 0.6 : 1 }}
          // mousedown keeps the input focused, so blur doesn't fire a second check
          onMouseDown={e => e.preventDefault()}
          onClick={() => runCheck(true)}
          disabled={checking || !text.trim()}
        >
          {checking ? 'Checking…' : 'Check'}
        </button>
      </div>

      {value && (
        <p style={selectedLine}>
          <span>
            ✓ {value.label}
            {value.kind === 'offSyllabus'
              ? ` — ${value.subject} (not in our syllabus list)`
              : value.detail ? ` — ${value.detail}` : ''}
          </span>
          <button type="button" style={linkBtn} onClick={handleChange}>Change</button>
        </p>
      )}

      {!value && checking && <p style={mutedText}>Checking…</p>}
      {!value && !checking && error && <p style={errorText}>{error}</p>}
      {!value && !checking && !error && result && !resultFresh && text.trim() && (
        <p style={mutedText}>The subject changed. Press Check to find this topic again.</p>
      )}

      {!value && !checking && resultFresh && result.options.length > 0 && (
        <div style={{ marginBottom: '10px' }}>
          <p style={{ ...mutedText, fontWeight: '700', color: '#334155', marginBottom: '6px' }}>
            {result.match === 'suggest' ? 'Did you mean?' : 'Which one do you mean?'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {result.options.map((opt, i) => (
              <button key={`${opt.label}-${opt.subject}-${i}`} type="button" style={chipStyle} onClick={() => select(opt)}>
                {opt.label}
                {opt.detail && <span style={chipDetail}>{opt.detail}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {!value && !checking && resultFresh && result.options.length === 0 && (
        <div style={{ marginBottom: '10px' }}>
          <p style={{ ...mutedText, color: '#92400e', fontWeight: '600' }}>This topic is not in our syllabus list.</p>
          {allowOffSyllabus && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <select
                style={{ ...inputStyle, padding: '9px', flex: '1 1 160px', marginBottom: 0 }}
                value={chosenOffSubject}
                onChange={e => setOffSubject(e.target.value)}
              >
                <option value="">Pick a subject…</option>
                {subjectNames.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <button type="button" style={{ ...checkBtn, background: '#92400e' }} onClick={practiseAnyway}>Practise it anyway</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const ACCENT = '#7065BA';
const inputStyle = { width: '100%', padding: '11px', borderRadius: '10px', border: '1px solid #E4E1F5', fontSize: '1rem', outline: 'none', marginBottom: '12px', background: '#F8F7FC', fontWeight: '600', color: '#1e293b', boxSizing: 'border-box' };
const pickedInput = { border: '1px solid #6ee7b7', background: '#f0fdf4' };
const checkBtn = { padding: '11px 14px', borderRadius: '10px', border: 'none', background: ACCENT, color: '#fff', fontWeight: '700', fontSize: '0.85rem', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 };
const mutedText = { fontSize: '0.78rem', color: '#64748b', fontWeight: '500', margin: '-4px 0 10px 0', lineHeight: '1.4' };
const errorText = { fontSize: '0.78rem', color: '#b91c1c', fontWeight: '600', margin: '-4px 0 10px 0', lineHeight: '1.4' };
const selectedLine = { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', fontSize: '0.8rem', color: '#047857', fontWeight: '700', margin: '-4px 0 10px 0', lineHeight: '1.4', overflowWrap: 'anywhere' };
const linkBtn = { background: 'none', border: 'none', padding: 0, color: ACCENT, fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer', textDecoration: 'underline', flexShrink: 0 };
const chipStyle = { display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', padding: '7px 12px', borderRadius: '14px', border: `1px solid ${ACCENT}`, background: '#F1EFFA', color: ACCENT, fontSize: '0.8rem', fontWeight: '700', cursor: 'pointer', maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'left' };
const chipDetail = { fontSize: '0.68rem', color: '#64748b', fontWeight: '600', marginTop: '1px' };

export default TopicMatcher;
