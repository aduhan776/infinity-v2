import React, { useState } from 'react';
import { authFetch } from '../utils/apiClient';
import { MAX_FOCUS_TAGS } from '../utils/poolImportApi';
import FOCUS_TAG_SUGGESTIONS from '../data/focusTagSuggestions';

// "Chapter tags" box on the Pool Import page (admins only).
// A chapter's focus tags (e.g. 3D Mensuration: cube, cylinder…) must be saved
// BEFORE importing that chapter — Gemini only adds tags to questions at import.
// Suggestions come from a drafted list; the saved list lives in
// taxonomy.focus_tags (POST /api/admin/pool/focus-tags).

const API = import.meta.env.VITE_API_BASE_URL;
const ACCENT = '#7065BA';
const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();

export default function FocusTagsEditor({ chapter, questionsInChapter, onSaved }) {
  const saved = chapter.focusTags || [];
  const [draft, setDraft] = useState(saved);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const suggestions = (FOCUS_TAG_SUGGESTIONS[chapter.id] || []).filter(t => !draft.includes(t));
  const changed = draft.length !== saved.length || draft.some((t, i) => t !== saved[i]);
  const removedSaved = saved.filter(t => !draft.includes(t));

  const add = (raw) => {
    const t = norm(raw);
    if (!t || draft.includes(t)) return;
    if (draft.length >= MAX_FOCUS_TAGS) { setMessage({ ok: false, text: `At most ${MAX_FOCUS_TAGS} tags per chapter.` }); return; }
    setDraft([...draft, t]);
  };

  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      const res = await authFetch(`${API}/api/admin/pool/focus-tags`, { method: 'POST', body: JSON.stringify({ subtopicId: chapter.id, tags: draft }) });
      let body = null; try { body = await res.json(); } catch { /* ignore */ }
      if (!res.ok || body?.success === false) throw new Error(body?.error || `Request failed (${res.status}).`);
      onSaved(body.focusTags);
      setDraft(body.focusTags);
      const extra = body.tagsRemovedFrom ? ` Removed tags were taken off ${body.tagsRemovedFrom} question(s).` : '';
      setMessage({ ok: true, text: `Tags saved.${extra}` });
    } catch (e) {
      setMessage({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={box}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <b style={{ color: '#0f172a', fontSize: '0.88rem' }}>Chapter tags</b>
        <span style={muted}>Save these before importing — Gemini tags questions only at import.</span>
      </div>

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '10px 0 8px' }}>
        {draft.length === 0 && <span style={muted}>No tags yet. Fine for a narrow chapter.</span>}
        {draft.map(t => (
          <span key={t} style={chipOn}>
            {t}
            <button type="button" aria-label={`Remove ${t}`} style={chipX} onClick={() => setDraft(draft.filter(x => x !== t))}>×</button>
          </span>
        ))}
      </div>

      {suggestions.length > 0 && (
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '8px' }}>
          <span style={muted}>Suggested:</span>
          {suggestions.map(t => <button key={t} type="button" style={chipSuggest} onClick={() => add(t)}>+ {t}</button>)}
          {suggestions.length > 1 && <button type="button" style={linkBtn} onClick={() => setDraft([...draft, ...suggestions].slice(0, MAX_FOCUS_TAGS))}>Add all</button>}
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <input style={{ ...input_, flex: '1 1 200px' }} placeholder="Type a tag and press Enter" value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(input); setInput(''); } }} />
        <button type="button" style={ghostBtn} disabled={!input.trim()} onClick={() => { add(input); setInput(''); }}>Add</button>
        <button type="button" style={primaryBtn} disabled={!changed || busy} onClick={save}>{busy ? 'Saving…' : 'Save tags'}</button>
        {changed && <button type="button" style={ghostBtn} onClick={() => { setDraft(saved); setMessage(null); }}>Undo</button>}
      </div>

      {changed && questionsInChapter > 0 && (
        <div style={{ ...warn, marginTop: '8px' }}>
          This chapter already has {questionsInChapter} question(s). New tags won't be added to them
          {removedSaved.length ? `; removed tags (${removedSaved.join(', ')}) will be taken off them` : ''}.
        </div>
      )}
      {message && <div style={{ ...(message.ok ? okBox : errBox), marginTop: '8px' }}>{message.text}</div>}
    </div>
  );
}

const box = { marginTop: '12px', border: '1px dashed #cbd5e1', borderRadius: '12px', padding: '12px', background: '#fcfcff' };
const muted = { color: '#64748b', fontSize: '0.8rem', fontWeight: 600 };
const chipOn = { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.8rem', fontWeight: 700, color: '#fff', background: ACCENT, borderRadius: '999px', padding: '3px 6px 3px 10px' };
const chipX = { border: 'none', background: 'rgba(255,255,255,0.25)', color: '#fff', borderRadius: '999px', width: '18px', height: '18px', lineHeight: '16px', padding: 0, cursor: 'pointer', fontWeight: 800 };
const chipSuggest = { fontSize: '0.78rem', fontWeight: 700, color: ACCENT, background: '#f3f2fb', border: '1px dashed #b8b2e6', borderRadius: '999px', padding: '3px 10px', cursor: 'pointer' };
const linkBtn = { border: 'none', background: 'none', color: ACCENT, fontWeight: 800, cursor: 'pointer', fontSize: '0.8rem' };
const input_ = { border: '1px solid #cbd5e1', borderRadius: '10px', padding: '8px 12px', fontSize: '0.88rem', fontFamily: 'inherit', color: '#0f172a', background: '#fff', boxSizing: 'border-box' };
const primaryBtn = { border: 'none', background: ACCENT, color: '#fff', borderRadius: '10px', padding: '8px 14px', fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer' };
const ghostBtn = { border: '1px solid #cbd5e1', background: '#fff', color: '#334155', borderRadius: '10px', padding: '8px 12px', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer' };
const warn = { fontSize: '0.8rem', fontWeight: 600, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '8px 10px' };
const okBox = { fontSize: '0.82rem', fontWeight: 600, color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px', padding: '8px 10px' };
const errBox = { fontSize: '0.82rem', fontWeight: 600, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '8px 10px' };
