// 📊 NUMBERS OF A RESULT — for the Test Analysis tab.
// The total score and the accuracy are the saved ones (AnalysisPortal). Here the
// questions are only counted, and the marks are split over the sections with the
// same rules as the server (backend: services/attempts.js, markPaper).

const amount = (value, fallback) => {
  const n = Math.abs(parseFloat(value ?? fallback));
  return Number.isFinite(n) ? n : 0;
};
const isFilled = (v) => v !== undefined && v !== null && v !== '';
const round = (n) => Math.round(n * 100) / 100;

// 43 → "43", 26.5 → "26.5", 14.25 → "14.25"
export const showMarks = (n) => String(round(Number(n) || 0));

export const correctOptionOf = (q) => {
  const raw = q?.correct ?? q?.correctOptionIndex ?? null;
  return raw === null ? null : parseInt(raw);
};

// 'correct' | 'incorrect' | 'written' | 'unmarked' | 'unattempted'
// unmarked = answered, but the question has no answer key.
export function kindOf(q, answer, files) {
  const answered = isFilled(answer) || files?.length > 0;
  if (!answered) return 'unattempted';
  if (q.type === 'Subjective') return 'written';
  const right = correctOptionOf(q);
  if (right === null) return 'unmarked';
  return parseInt(answer) === right ? 'correct' : 'incorrect';
}

const emptyCount = () => ({ total: 0, correct: 0, incorrect: 0, written: 0, unmarked: 0, unattempted: 0, score: 0, maxScore: 0, penalty: 0, mcq: 0 });

function add(count, q, kind) {
  count.total++;
  count[kind]++;
  if (q.type === 'Subjective') {
    count.maxScore += amount(q.marks, 10) || 10;
    if (kind === 'written') count.score += Number(q.score_given) || 0;
    return;
  }
  count.mcq++;
  if (correctOptionOf(q) === null) return; // left out of the marks
  const marks = amount(q.marks, 2);
  count.maxScore += marks;
  if (kind === 'correct') count.score += marks;
  if (kind === 'incorrect') {
    const neg = amount(q.neg, 0.66);
    count.score -= neg;
    count.penalty += neg;
  }
}

// The section a question belongs to. Two sections may have the same name, so
// its place in the paper comes first. null = a paper without sections.
export const sectionKeyOf = (q) => {
  const key = q?.sectionIndex ?? q?.sectionName ?? q?.section ?? null;
  return key === null ? null : String(key);
};

export function resultStats(questions, answers, uploads) {
  const all = emptyCount();
  const byKey = new Map();
  questions.forEach((q, i) => {
    if (!q) return;
    const kind = kindOf(q, answers[i], uploads[i]);
    add(all, q, kind);
    const key = sectionKeyOf(q);
    if (key === null) return;
    if (!byKey.has(key)) byKey.set(key, { key, name: q.sectionName || q.section || `Section ${byKey.size + 1}`, ...emptyCount() });
    add(byKey.get(key), q, kind);
  });
  return { all, sections: byKey.size > 1 ? [...byKey.values()] : [] };
}

// "Subject Test: Percentage" → "Percentage", "AI Drill: Cube (SSC CGL)" → "Cube (SSC CGL)"
export const shortTitle = (title) => {
  const text = String(title || '').trim();
  return text.replace(/^(subject test|ai drill|ai full mock|ai standard mock)\s*:\s*/i, '') || text || 'Test';
};
