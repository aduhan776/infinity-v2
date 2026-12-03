import React, { useMemo, useState } from 'react';

// Subject search box backed by the GET /api/pool/taxonomy `subjects` array
// ({ subject, aliases: string[] }). Looks and behaves like ExamPicker.
// Value: the subject name, or '' for "Any subject".
//
// Props:
//   subjects     taxonomy subjects ([] while loading)
//   value        subject name, '' = Any subject
//   onChange     (subjectName | '') => void
//   label, placeholder
//   error        optional: the subject list could not be loaded

// Lowercase, trim, drop spaces and hyphens: "Gen-eral  Science" -> "generalscience".
const normalize = (s) => String(s || '').toLowerCase().trim().replace(/[\s-]+/g, '');

const SubjectPicker = ({ subjects = [], value, onChange, label = 'Subject', placeholder = 'Type or pick a subject, e.g. Polity', error = '' }) => {
  const [text, setText] = useState('');
  const [dirty, setDirty] = useState(false); // true while the box holds typed text that is not yet a pick
  const [open, setOpen] = useState(false);
  const [showHint, setShowHint] = useState(false);

  const list = useMemo(() => (Array.isArray(subjects) ? subjects.filter(s => s && s.subject) : []), [subjects]);
  const loading = list.length === 0 && !error;
  const shownText = dirty ? text : (value || '');
  const query = dirty ? normalize(text) : '';

  // { name, via } — via is the alias that matched when the name itself did not.
  const matches = useMemo(() => {
    if (!query) return list.map(s => ({ name: s.subject, via: null }));
    const found = [];
    for (const s of list) {
      if (normalize(s.subject).includes(query)) {
        found.push({ name: s.subject, via: null });
        continue;
      }
      const alias = (Array.isArray(s.aliases) ? s.aliases : []).find(a => normalize(a).includes(query));
      if (alias) found.push({ name: s.subject, via: alias });
    }
    return found;
  }, [list, query]);

  const pick = (name) => {
    onChange(name);
    setDirty(false);
    setText('');
    setOpen(false);
    setShowHint(false);
  };

  const handleType = (raw) => {
    setText(raw);
    setDirty(true);
    setOpen(true);
    setShowHint(false);
  };

  const handleFocus = (e) => {
    setOpen(true);
    setShowHint(false);
    e.target.select(); // typing replaces the current subject instead of appending to it
  };

  const handleBlur = () => {
    setOpen(false);
    if (!dirty) return;
    if (!query) { pick(''); return; } // empty box = Any subject
    const exact = list.filter(s => normalize(s.subject) === query);
    if (exact.length === 1) { pick(exact[0].subject); return; }
    if (matches.length === 1) { pick(matches[0].name); return; }
    // Not one clear subject: put the box back to the current value.
    setDirty(false);
    setText('');
    setShowHint(true);
  };

  const showAny = !query;
  const picked = Boolean(value) && !dirty;

  return (
    <div style={{ position: 'relative' }}>
      <label style={labelStyle}>{label}</label>
      <input
        style={{ ...inputStyle, ...(picked ? pickedInput : {}) }}
        placeholder={placeholder}
        value={shownText}
        onChange={e => handleType(e.target.value)}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
        autoComplete="off"
      />
      {open && (showAny || matches.length > 0) && (
        <div style={dropdownStyle} role="listbox">
          {showAny && (
            <button
              type="button"
              role="option"
              aria-selected={!value}
              style={itemStyle}
              // mousedown keeps the input from blurring (and closing the list) before the pick lands
              onMouseDown={e => { e.preventDefault(); pick(''); }}
            >
              <span style={{ fontWeight: '700', color: '#0f172a' }}>Any subject</span>
            </button>
          )}
          {matches.map(m => (
            <button
              key={m.name}
              type="button"
              role="option"
              aria-selected={m.name === value}
              style={itemStyle}
              onMouseDown={e => { e.preventDefault(); pick(m.name); }}
            >
              <span style={{ fontWeight: '700', color: '#0f172a' }}>
                {m.name}
                {m.via && <span style={itemMeta}> · {m.via}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      {open && query && matches.length === 0 && !loading && <p style={mutedText}>No subject matches this. Try another word.</p>}
      {loading && <p style={mutedText}>Loading subjects…</p>}
      {error && <p style={errorText}>{error}</p>}
      {showHint && !open && <p style={mutedText}>Pick a subject from the list.</p>}
    </div>
  );
};

const labelStyle = { display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#475569', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' };
const inputStyle = { width: '100%', padding: '11px', borderRadius: '10px', border: '1px solid #E4E1F5', fontSize: '1rem', outline: 'none', marginBottom: '12px', background: '#F8F7FC', fontWeight: '600', color: '#1e293b', boxSizing: 'border-box' };
const pickedInput = { border: '1px solid #6ee7b7', background: '#f0fdf4' };
const dropdownStyle = { position: 'absolute', left: 0, right: 0, top: '100%', marginTop: '-10px', zIndex: 50, background: '#fff', border: '1px solid #E4E1F5', borderRadius: '10px', boxShadow: '0 10px 24px rgba(15, 23, 42, 0.10)', maxHeight: '260px', overflowY: 'auto' };
const itemStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', width: '100%', padding: '10px 12px', border: 'none', borderBottom: '1px solid #f1f5f9', background: '#fff', cursor: 'pointer', textAlign: 'left', fontSize: '0.88rem' };
const itemMeta = { fontSize: '0.72rem', color: '#64748b', fontWeight: '600' };
const mutedText = { fontSize: '0.75rem', color: '#64748b', fontWeight: '500', margin: '-6px 0 10px 0', lineHeight: '1.4' };
const errorText = { fontSize: '0.75rem', color: '#b91c1c', fontWeight: '600', margin: '-6px 0 10px 0', lineHeight: '1.4' };

export default SubjectPicker;
