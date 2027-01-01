// 🔎 ONE FILTER FOR THE WHOLE "SOLUTIONS" PART: the list, the strip of numbers,
// the palette and Previous / Next all show the same questions. The kinds come
// from kindOf() in utils/resultStats.js, so the counts match "Test Analysis".
import { correctOptionOf, kindOf, showMarks } from './resultStats';
import { marksOfQuestion } from './paperInfo';

export const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'correct', label: 'Correct', color: '#22c55e' },
  { id: 'incorrect', label: 'Incorrect', color: '#ef4444' },
  { id: 'written', label: 'Written', color: '#3b82f6' },
  { id: 'unmarked', label: 'Not marked', color: '#94a3b8' }, // answered, but the question has no key
  { id: 'unattempted', label: 'Not answered', color: '#cbd5e1' }
];
export const filterLabel = (id) => FILTERS.find(f => f.id === id)?.label || '';

export const kindsOf = (questions, answers, uploads) => questions.map((q, i) => kindOf(q, answers[i], uploads[i]));

// The filters to offer, with their counts. Written and Not marked only when the paper has some.
export const filtersWithCounts = (kinds) => FILTERS
  .map(f => ({ ...f, count: f.id === 'all' ? kinds.length : kinds.filter(k => k === f.id).length }))
  .filter(f => f.count > 0 || !['written', 'unmarked'].includes(f.id));

// What the question brought: { text: "Incorrect", marks: "−0.5", color, background }
export function resultOf(q, kind) {
  const { plus, minus } = marksOfQuestion(q);
  switch (kind) {
    case 'correct': return { text: 'Correct', marks: plus, color: '#15803d', background: '#dcfce7' };
    case 'incorrect': return { text: 'Incorrect', marks: minus || '0', color: '#b91c1c', background: '#fee2e2' };
    case 'written': return { text: 'Written', marks: `${showMarks(q.score_given)}/${plus.slice(1)}`, color: '#1d4ed8', background: '#dbeafe' };
    case 'unmarked': return { text: 'Not marked', marks: '', color: '#475569', background: '#f1f5f9' };
    default: return { text: 'Not answered', marks: '0', color: '#475569', background: '#f1f5f9' };
  }
}

// A question that can be tried again: options and a known right answer.
export const canRetry = (q) => q?.type !== 'Subjective' && correctOptionOf(q) !== null;

// 47 → "0:47"
export const clockTime = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
