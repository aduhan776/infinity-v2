import React, { useState } from 'react';
import PoolQuestionCard from './PoolQuestionCard';
import { ghostBtn, linkBtn, muted, off, pill, primaryBtn } from './poolImportStyles';

// Everything the admin sees for one chapter's uploaded questions:
//   1. similar pairs waiting for a decision (old and new next to each other)
//   2. decisions already made, each with Undo
//   3. exactly identical questions that were skipped (hidden until asked for)
//   4. the other questions (ready, or with a problem to fix)

function matchLabel(m) {
  if (m.source === 'file') return 'Earlier in this file';
  const parts = ['Already in the pool', `Level ${m.level}`, m.tier];
  if (!m.active) parts.push('switched off');
  if (m.attemptedBy) parts.push(`${m.attemptedBy} attempted`);
  return parts.join(' · ');
}

const short = (text) => { const t = String(text || '').replace(/\s+/g, ' '); return t.length > 90 ? `${t.slice(0, 90)}…` : t; };

function decisionLines(items) {
  const lines = [];
  for (const it of items) {
    if (it.dropped) {
      lines.push({ uid: it.uid, text: it.dropped.match.source === 'file' ? 'Kept the other one from this file' : 'Kept the old one', q: it.q });
      continue;
    }
    const made = (it.check?.matches || []).filter(m => m.decision);
    if (!made.length) continue;
    lines.push({ uid: it.uid, text: made.some(m => m.decision === 'new') ? 'New one replaces the old one' : 'Keeping both', q: it.q });
  }
  return lines;
}

export default function PoolItemSections({ items, focusTags, busy, onDecide, onUndo, onEdit, onRemove }) {
  const [showSkipped, setShowSkipped] = useState(false);
  const live = items.filter(it => !it.dropped);
  const pairs = live.filter(it => it.check?.status === 'decide').map(it => ({ it, m: it.check.matches.find(x => !x.decision) })).filter(p => p.m);
  const skipped = live.filter(it => it.check?.status === 'skip');
  const cards = live.filter(it => !['decide', 'skip'].includes(it.check?.status));
  const decided = decisionLines(items);

  return (
    <div style={{ display: 'grid', gap: '12px' }}>
      {pairs.map(({ it, m }) => (
        <div key={it.uid} style={pairBox}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '10px' }}>
            <b style={{ color: '#92400e' }}>Same question?</b>
            <span style={pill('amber')}>{m.percent}% of the words match</span>
          </div>
          <div style={pairGrid}>
            <div style={{ minWidth: 0 }}>
              <div style={sideLabel}>Old — {matchLabel(m)}</div>
              <PoolQuestionCard q={m.question} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={sideLabel}>New — from your upload</div>
              <PoolQuestionCard q={it.q} focusTags={focusTags} onSave={(q) => onEdit(it.uid, q)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
            <button type="button" style={{ ...primaryBtn, ...off(busy) }} disabled={busy} onClick={() => onDecide(it.uid, m, 'old')}>Keep old</button>
            <button type="button" style={{ ...primaryBtn, ...off(busy) }} disabled={busy} onClick={() => onDecide(it.uid, m, 'new')}>Keep new</button>
            <button type="button" style={{ ...ghostBtn, ...off(busy) }} disabled={busy} onClick={() => onDecide(it.uid, m, 'both')}>Keep both</button>
          </div>
        </div>
      ))}

      {decided.length > 0 && (
        <div style={lineBox}>
          <b style={{ fontSize: '0.86rem', color: '#0f172a' }}>Your decisions ({decided.length})</b>
          {decided.map(d => (
            <div key={d.uid} style={{ display: 'flex', gap: '10px', alignItems: 'baseline', fontSize: '0.84rem', color: '#334155' }}>
              <span style={{ flex: 1, minWidth: 0 }}><b>{d.text}:</b> {short(d.q.question)}</span>
              <button type="button" style={{ ...linkBtn, ...off(busy) }} disabled={busy} onClick={() => onUndo(d.uid)}>Undo</button>
            </div>
          ))}
        </div>
      )}

      {skipped.length > 0 && (
        <div style={lineBox}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ ...muted, flex: 1 }}>{skipped.length} skipped: exactly the same question is already there.</span>
            <button type="button" style={ghostBtn} aria-expanded={showSkipped} onClick={() => setShowSkipped(v => !v)}>{showSkipped ? 'Hide' : 'Preview skipped'}</button>
          </div>
          {showSkipped && skipped.map((it, i) => (
            <PoolQuestionCard key={it.uid} index={i} q={it.q} badge="skipped" footer={it.check.matches[0] ? `Same as: ${matchLabel(it.check.matches[0])}` : null} />
          ))}
        </div>
      )}

      {cards.map((it, i) => (
        <PoolQuestionCard key={it.uid} index={i} q={it.q} focusTags={focusTags}
          badge={it.check ? (it.check.status === 'ok' ? `→ ${it.check.tier}` : 'not saved') : 'not checked'}
          issues={[
            ...(it.check?.errors || []).map(e => ({ ...e, level: 'error' })),
            ...(it.check?.warnings || []).map(w => ({ ...w, level: 'warning' }))
          ]}
          onSave={(q) => onEdit(it.uid, q)}
          onRemove={() => onRemove(it.uid)} />
      ))}
    </div>
  );
}

const pairBox = { border: '1.5px solid #fcd34d', background: '#fffdf5', borderRadius: '16px', padding: '14px' };
const pairGrid = { display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))' };
const sideLabel = { fontSize: '0.78rem', fontWeight: 800, color: '#475569', marginBottom: '6px' };
const lineBox = { display: 'grid', gap: '8px', border: '1px solid #e2e8f0', background: '#f8fafc', borderRadius: '12px', padding: '12px 14px' };
