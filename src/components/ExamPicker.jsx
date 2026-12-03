import React, { useEffect, useMemo, useState } from 'react';
import { authFetch } from '../utils/apiClient';

// Exam search box backed by GET /api/exam-patterns.
// Value: { id, displayName } when an exam was picked from the list,
//        { id: null, displayName: <typed text> } when the typed exam is not in the list,
//        null when the box is empty.
// Only a picked exam carries an id (send it as examPatternId); typed text is
// still usable for titles.

// One list for every picker on the page (and across remounts).
let examListCache = null;
let examListPromise = null;

const loadExamPatterns = () => {
  if (examListCache) return Promise.resolve(examListCache);
  if (!examListPromise) {
    examListPromise = authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/exam-patterns`)
      .then(res => res.json())
      .then(data => {
        if (!data || !data.success || !Array.isArray(data.patterns)) {
          throw new Error((data && data.error) || 'Could not load the exam list.');
        }
        examListCache = data.patterns;
        return examListCache;
      })
      .catch(err => {
        examListPromise = null; // the next picker that mounts tries again
        throw err;
      });
  }
  return examListPromise;
};

const MAX_RESULTS = 8;

const ExamPicker = ({ value, onChange, required = false, label = 'Target Exam', placeholder = 'Search your exam, e.g. SSC CGL' }) => {
  const [list, setList] = useState(examListCache || []);
  const [loading, setLoading] = useState(!examListCache);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (examListCache) return;
    let alive = true;
    loadExamPatterns()
      .then(patterns => { if (alive) { setList(patterns); setLoading(false); } })
      .catch(err => { if (alive) { setError(err.message || 'Could not load the exam list.'); setLoading(false); } });
    return () => { alive = false; };
  }, []);

  const text = value ? value.displayName : '';
  const query = text.trim().toLowerCase();
  const picked = Boolean(value && value.id);

  const matches = useMemo(() => {
    if (!query) return list.slice(0, MAX_RESULTS);
    return list
      .filter(p => String(p.displayName || '').toLowerCase().includes(query) || String(p.examName || '').toLowerCase().includes(query))
      .slice(0, MAX_RESULTS);
  }, [list, query]);

  const pick = (p) => {
    onChange({ id: p.id, displayName: p.displayName });
    setOpen(false);
  };

  const handleType = (raw) => {
    // Editing after a pick drops the picked exam: the text is now free text.
    onChange(raw === '' ? null : { id: null, displayName: raw });
    setOpen(true);
  };

  // Typed text that is exactly one exam's name counts as picking it.
  const handleBlur = () => {
    setOpen(false);
    if (!value || value.id || !query) return;
    const exact = list.filter(p => String(p.displayName || '').trim().toLowerCase() === query || String(p.examName || '').trim().toLowerCase() === query);
    if (exact.length === 1) onChange({ id: exact[0].id, displayName: exact[0].displayName });
  };

  const showNotListed = Boolean(value) && !picked && query.length >= 2 && !loading && !error && !open;

  return (
    <div style={{ position: 'relative' }}>
      <label style={labelStyle}>
        {label} {required && <span style={{ color: '#ef4444', fontWeight: '900' }}>*</span>}
      </label>
      <input
        style={{ ...inputStyle, ...(picked ? pickedInput : {}) }}
        placeholder={placeholder}
        value={text}
        onChange={e => handleType(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={handleBlur}
        onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
        autoComplete="off"
      />
      {open && !picked && matches.length > 0 && (
        <div style={dropdownStyle} role="listbox">
          {matches.map(p => (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected={false}
              style={itemStyle}
              // mousedown keeps the input from blurring (and closing the list) before the pick lands
              onMouseDown={e => { e.preventDefault(); pick(p); }}
            >
              <span style={{ fontWeight: '700', color: '#0f172a' }}>{p.displayName}</span>
              {(p.totalQuestions || p.totalDurationMin) ? (
                <span style={itemMeta}>
                  {[p.totalQuestions ? `${p.totalQuestions} Qs` : '', p.totalDurationMin ? `${p.totalDurationMin} min` : ''].filter(Boolean).join(' · ')}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
      {loading && <p style={mutedText}>Loading exam list…</p>}
      {error && <p style={errorText}>{error} You can still type your exam.</p>}
      {picked && <p style={{ ...mutedText, color: '#047857' }}>✓ Questions will follow this exam's syllabus level.</p>}
      {showNotListed && <p style={mutedText}>Not in our exam list yet — questions will be at the standard level.</p>}
    </div>
  );
};

const labelStyle = { display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#475569', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' };
const inputStyle = { width: '100%', padding: '11px', borderRadius: '10px', border: '1px solid #E4E1F5', fontSize: '1rem', outline: 'none', marginBottom: '12px', background: '#F8F7FC', fontWeight: '600', color: '#1e293b', boxSizing: 'border-box' };
const pickedInput = { border: '1px solid #6ee7b7', background: '#f0fdf4' };
const dropdownStyle = { position: 'absolute', left: 0, right: 0, top: '100%', marginTop: '-10px', zIndex: 50, background: '#fff', border: '1px solid #E4E1F5', borderRadius: '10px', boxShadow: '0 10px 24px rgba(15, 23, 42, 0.10)', maxHeight: '260px', overflowY: 'auto' };
const itemStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', width: '100%', padding: '10px 12px', border: 'none', borderBottom: '1px solid #f1f5f9', background: '#fff', cursor: 'pointer', textAlign: 'left', fontSize: '0.88rem' };
const itemMeta = { fontSize: '0.72rem', color: '#64748b', fontWeight: '600', whiteSpace: 'nowrap', flexShrink: 0 };
const mutedText = { fontSize: '0.75rem', color: '#64748b', fontWeight: '500', margin: '-6px 0 10px 0', lineHeight: '1.4' };
const errorText = { fontSize: '0.75rem', color: '#b91c1c', fontWeight: '600', margin: '-6px 0 10px 0', lineHeight: '1.4' };

export default ExamPicker;
