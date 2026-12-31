import React, { useId, useState } from 'react';
import { hasFigures, isFigure, readPictureFile } from '../utils/figures';
import LatexText from './LatexText';
import { OptionContent, QuestionFigure } from './QuestionFigure';

// One question in the Pool Import preview or the Gemini review list.
// View mode renders LaTeX; edit mode shows plain inputs.
// props:
//   q: { question, image?, options[] (text or picture), correctOptionIndex|null, explanation, tags[], hasFigure? }
//   focusTags: allowed tags for the chapter
//   badge: small text on the top-right (e.g. "→ main")
//   issues: [{ code, message, level: 'error'|'warning' }]
//   footer: extra line under the question (e.g. attempt stats)
//   actions: React nodes shown in the action row (view mode)
//   onSave(updated): called from edit mode; omit to hide the Edit button
//   startEditing: open in edit mode
//   waitForSave: onSave returns a promise; while it runs the edit form stays
//                open, and if it gives false nothing typed is lost
//   onEditing(open): called when the edit form opens or closes

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function makeDraft(q) {
  const options = [...(q.options || [])];
  while (options.length < 4) options.push('');
  return { ...q, options, tags: [...(q.tags || [])] };
}

export default function PoolQuestionCard({ index, q, focusTags = [], badge, issues = [], footer, actions, onSave, onRemove, startEditing = false, saveLabel = 'Done', waitForSave = false, onEditing }) {
  const answerGroup = useId(); // several edit forms can be open at once
  const [editing, setEditing] = useState(startEditing);
  const [draft, setDraft] = useState(() => (startEditing ? makeDraft(q) : null));
  const [saving, setSaving] = useState(false);
  const [pictureError, setPictureError] = useState('');

  const beginEdit = () => { setDraft(makeDraft(q)); setPictureError(''); setEditing(true); onEditing?.(true); };
  const closeEdit = () => { setEditing(false); setDraft(null); onEditing?.(false); };
  const pickPicture = async (file, place) => {
    if (!file) return;
    setPictureError('');
    try { const value = await readPictureFile(file); setDraft(d => place(d, value)); }
    catch (e) { setPictureError(e.message); }
  };
  const setOption = (i, value) => setDraft(d => ({ ...d, options: d.options.map((o, k) => (k === i ? value : o)) }));
  const finishEdit = async () => {
    // Options 5+ are kept only if filled in; the first 4 always stay.
    const options = draft.options.map(o => o.trim()).filter((o, i) => i < 4 || o !== '');
    const result = onSave?.({ ...draft, options });
    if (waitForSave) {
      setSaving(true);
      const saved = await result;
      setSaving(false);
      if (saved === false) return;
    }
    closeEdit();
  };

  const errors = issues.filter(i => i.level === 'error');
  const warnings = issues.filter(i => i.level !== 'error');
  const border = errors.length ? '#fca5a5' : warnings.length ? '#fcd34d' : '#e2e8f0';

  return (
    <div style={{ ...card, borderColor: border }}>
      <div style={headRow}>
        <span style={numberTag}>{typeof index === 'number' ? `#${index + 1}` : ''}{q.sourceNumber ? ` · Q${q.sourceNumber}` : ''}</span>
        {q.hasFigure && !hasFigures(q) && <span style={figureTag}>Has a figure: add the picture in Edit</span>}
        {badge && <span style={badgeTag(badge)}>{badge}</span>}
      </div>

      {[...errors, ...warnings].length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
          {errors.map((e, i) => <span key={'e' + i} style={errorChip}>✕ {e.message}</span>)}
          {warnings.map((w, i) => <span key={'w' + i} style={warnChip}>! {w.message}</span>)}
        </div>
      )}

      {!editing || !draft ? (
        <>
          <div style={questionText}><LatexText text={q.question} compactSpacing /></div>
          <QuestionFigure image={q.image} style={{ margin: '10px 0' }} />
          <div style={{ display: 'grid', gap: '6px', margin: '10px 0' }}>
            {(q.options || []).map((o, i) => (
              <div key={i} style={i === q.correctOptionIndex ? optionCorrect : optionRow}>
                <b style={{ minWidth: '18px' }}>{LETTERS[i] || i + 1}.</b>
                <span style={{ flex: 1 }}><OptionContent value={o} label={LETTERS[i]} /></span>
                {i === q.correctOptionIndex && <span style={{ fontWeight: 800 }}>✓</span>}
              </div>
            ))}
          </div>
          {q.type !== 'Subjective' && (q.correctOptionIndex === null || q.correctOptionIndex === undefined) ? (
            <div style={{ ...warnChip, display: 'inline-block', marginBottom: '8px' }}>No answer — pick one in Edit</div>
          ) : null}
          {q.explanation ? (
            <div style={explanationBox}><b>Explanation: </b><LatexText text={q.explanation} compactSpacing /></div>
          ) : null}
          {(q.tags || []).length > 0 && (
            <div style={{ marginTop: '8px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {q.tags.map(t => <span key={t} style={tagChip}>{t}</span>)}
            </div>
          )}
          {footer && <div style={{ marginTop: '8px', fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>{footer}</div>}
          <div style={actionRow}>
            {onSave && <button type="button" style={ghostBtn} onClick={beginEdit}>Edit</button>}
            {onRemove && <button type="button" style={ghostBtn} onClick={onRemove}>Remove</button>}
            {actions}
          </div>
        </>
      ) : (
        <div style={{ display: 'grid', gap: '8px' }}>
          <label style={label}>Question</label>
          <textarea style={{ ...input, minHeight: '90px' }} value={draft.question} onChange={e => setDraft({ ...draft, question: e.target.value })} />
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {draft.image && <OptionContent value={isFigure(draft.image) ? draft.image : `img:${draft.image}`} />}
            <PictureInput text={draft.image ? 'Change picture' : 'Add a picture'} onPick={file => pickPicture(file, (d, value) => ({ ...d, image: value }))} />
            {draft.image && <button type="button" style={ghostBtn} onClick={() => setDraft({ ...draft, image: '' })}>Remove picture</button>}
          </div>
          {pictureError && <span style={errorChip}>{pictureError}</span>}
          <label style={label}>Options (tick the correct one)</label>
          {draft.options.map((o, i) => (
            <div key={i} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input type="radio" name={answerGroup} checked={draft.correctOptionIndex === i} onChange={() => setDraft({ ...draft, correctOptionIndex: i })} />
              <b style={{ minWidth: '18px' }}>{LETTERS[i] || i + 1}.</b>
              {isFigure(o) ? <span style={{ flex: 1 }}><OptionContent value={o} label={LETTERS[i]} /></span>
                : <input style={{ ...input, flex: 1 }} value={o} onChange={e => setOption(i, e.target.value)} />}
              <PictureInput text={isFigure(o) ? 'Change' : 'Picture'} onPick={file => pickPicture(file, (d, value) => ({ ...d, options: d.options.map((x, k) => (k === i ? value : x)) }))} />
              {isFigure(o) && <button type="button" style={ghostBtn} onClick={() => setOption(i, '')}>Text</button>}
            </div>
          ))}
          <label style={label}>Explanation</label>
          <textarea style={{ ...input, minHeight: '60px' }} value={draft.explanation || ''} onChange={e => setDraft({ ...draft, explanation: e.target.value })} />
          {focusTags.length > 0 && (
            <>
              <label style={label}>Tags</label>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {focusTags.map(t => {
                  const on = draft.tags.includes(t);
                  return (
                    <button key={t} type="button" style={on ? tagToggleOn : tagToggleOff}
                      onClick={() => setDraft({ ...draft, tags: on ? draft.tags.filter(x => x !== t) : [...draft.tags, t] })}>{t}</button>
                  );
                })}
              </div>
            </>
          )}
          <div style={actionRow}>
            <button type="button" style={{ ...primaryBtn, ...(saving ? { opacity: 0.6 } : null) }} disabled={saving} onClick={finishEdit}>{saving ? 'Saving…' : saveLabel}</button>
            <button type="button" style={ghostBtn} disabled={saving} onClick={closeEdit}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function PictureInput({ text, onPick }) {
  return (
    <label style={{ ...ghostBtn, display: 'inline-block' }}>
      {text}
      <input type="file" accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp" style={{ display: 'none' }}
        onChange={e => { onPick(e.target.files?.[0]); e.target.value = ''; }} />
    </label>
  );
}

const ACCENT = '#7065BA';
const card = { background: '#fff', border: '1.5px solid #e2e8f0', borderRadius: '14px', padding: '14px 16px', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' };
const headRow = { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' };
const numberTag = { fontSize: '0.75rem', fontWeight: 800, color: '#64748b' };
const figureTag = { fontSize: '0.7rem', fontWeight: 800, color: '#9a3412', background: '#ffedd5', borderRadius: '999px', padding: '2px 8px' };
const badgeTag = (text) => ({ marginLeft: 'auto', fontSize: '0.72rem', fontWeight: 800, borderRadius: '999px', padding: '2px 10px',
  background: /reserve/i.test(text) ? '#eff6ff' : /main/i.test(text) ? '#ecfdf5' : '#f1f5f9',
  color: /reserve/i.test(text) ? '#1d4ed8' : /main/i.test(text) ? '#047857' : '#475569' });
const errorChip = { fontSize: '0.75rem', fontWeight: 700, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '3px 8px' };
const warnChip = { fontSize: '0.75rem', fontWeight: 700, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '3px 8px' };
const questionText = { fontSize: '0.95rem', color: '#0f172a', fontWeight: 600, lineHeight: 1.5 };
const optionRow = { display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '7px 10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '0.9rem', color: '#1e293b' };
const optionCorrect = { ...optionRow, background: '#ecfdf5', border: '1px solid #6ee7b7', color: '#065f46' };
const explanationBox = { fontSize: '0.85rem', color: '#334155', background: '#f8fafc', borderRadius: '8px', padding: '8px 10px', lineHeight: 1.5 };
const tagChip = { fontSize: '0.72rem', fontWeight: 700, color: ACCENT, background: '#f3f2fb', border: '1px solid #dcd9f3', borderRadius: '999px', padding: '2px 8px' };
const tagToggleOn = { ...tagChip, cursor: 'pointer', background: ACCENT, color: '#fff', border: `1px solid ${ACCENT}` };
const tagToggleOff = { ...tagChip, cursor: 'pointer', background: '#fff', color: '#64748b', border: '1px solid #cbd5e1' };
const actionRow = { display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' };
const label = { fontSize: '0.75rem', fontWeight: 800, color: '#475569' };
const input = { border: '1px solid #cbd5e1', borderRadius: '8px', padding: '8px 10px', fontSize: '0.9rem', fontFamily: 'inherit', color: '#0f172a', background: '#fff', width: '100%', boxSizing: 'border-box' };
const ghostBtn = { border: '1px solid #cbd5e1', background: '#fff', color: '#334155', borderRadius: '8px', padding: '6px 12px', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' };
const primaryBtn = { border: 'none', background: ACCENT, color: '#fff', borderRadius: '8px', padding: '7px 14px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer' };
