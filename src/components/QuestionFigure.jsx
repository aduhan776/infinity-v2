import React, { useState } from 'react';
import { figureUrl, isFigure } from '../utils/figures';
import LatexText from './LatexText';

// --- 🖼️ PICTURES IN QUESTIONS (see utils/figures.js) ---

// One picture. If it does not load, the student sees that and can try again,
// instead of a question with something missing.
function Picture({ value, alt, style }) {
  const [attempt, setAttempt] = useState(0);
  const [failedValue, setFailedValue] = useState(null);
  if (failedValue === value) {
    return (
      <button type="button" style={retryStyle} onClick={e => { e.stopPropagation(); setFailedValue(null); setAttempt(a => a + 1); }}>
        Picture did not load. Try again
      </button>
    );
  }
  const url = figureUrl(value);
  return (
    <img key={`${value.slice(0, 80)}#${attempt}`} src={attempt && !url.startsWith('data:') ? `${url}?try=${attempt}` : url}
      alt={alt} draggable={false} style={style} onError={() => setFailedValue(value)} />
  );
}

// The question's own picture, below its text. Tap = larger, tap again = back.
export function QuestionFigure({ image, style }) {
  const [large, setLarge] = useState(false);
  if (!image) return null;
  return (
    <div style={{ textAlign: 'center', margin: '4px 0 20px', ...style }}>
      <span role="button" tabIndex={0} aria-label="Show the picture larger" style={{ display: 'inline-block', maxWidth: '100%', cursor: 'zoom-in' }}
        onClick={() => setLarge(true)} onKeyDown={e => { if (e.key === 'Enter') setLarge(true); }}>
        <Picture value={image} alt="Figure for this question" style={figureStyle} />
      </span>
      {large && (
        <div role="dialog" aria-label="Picture" style={largeStyle} onClick={() => setLarge(false)}>
          <Picture value={image} alt="Figure for this question" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          <span style={closeHint}>Tap to close</span>
        </div>
      )}
    </div>
  );
}

// An option: text as always, or a picture.
export function OptionContent({ value, label, compactSpacing = false }) {
  if (!isFigure(value)) return <LatexText text={value} compactSpacing={compactSpacing} />;
  return <Picture value={value} alt={label ? `Option ${label}` : 'Option'} style={optionStyle} />;
}

const figureStyle = { display: 'block', width: '360px', maxWidth: '100%', maxHeight: '260px', objectFit: 'contain' };
const optionStyle = { display: 'block', width: '120px', minWidth: 0, maxWidth: '100%', height: '110px', objectFit: 'contain', margin: '0 auto' };
const retryStyle = { border: '1px dashed #cbd5e1', background: '#f8fafc', color: '#475569', borderRadius: '10px', padding: '12px', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' };
const largeStyle = { position: 'fixed', inset: 0, zIndex: 1000001, background: '#fff', padding: '24px', boxSizing: 'border-box', cursor: 'zoom-out' };
const closeHint = { position: 'absolute', bottom: '14px', left: 0, right: 0, textAlign: 'center', fontSize: '0.8rem', fontWeight: 700, color: '#64748b' };
