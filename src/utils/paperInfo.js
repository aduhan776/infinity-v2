// 📄 WHAT A PAPER CONSISTS OF — for the page before a test and the test screen.
// Marks follow the same rules as the server (backend: services/attempts.js) and
// utils/resultStats.js: an MCQ without marks counts 2 / 0.66, a written answer 10.
import { showMarks } from './resultStats';

const amount = (value, fallback) => {
  const n = Math.abs(parseFloat(value ?? fallback));
  return Number.isFinite(n) ? n : 0;
};

export const isWritten = (q) => q?.type === 'Subjective';

// { plus: "+2", minus: "−0.5" }. minus is '' when a wrong answer costs nothing.
export function marksOfQuestion(q) {
  if (isWritten(q)) return { plus: `+${showMarks(amount(q.marks, 10) || 10)}`, minus: '' };
  const neg = amount(q?.neg, 0.66);
  return { plus: `+${showMarks(amount(q?.marks, 2))}`, minus: neg ? `−${showMarks(neg)}` : '' };
}

// The marks of these questions if they are the same for all, otherwise null.
function sameMarks(questions) {
  if (!questions.length) return null;
  const keyOf = (q) => JSON.stringify([isWritten(q), marksOfQuestion(q)]);
  const first = keyOf(questions[0]);
  return questions.every(q => keyOf(q) === first) ? { ...marksOfQuestion(questions[0]), written: isWritten(questions[0]) } : null;
}

export function paperInfo(questions, sections) {
  const total = questions.reduce((sum, q) => sum + (isWritten(q) ? amount(q.marks, 10) || 10 : amount(q.marks, 2)), 0);
  return {
    count: questions.length,
    totalMarks: showMarks(total),
    marks: sameMarks(questions),
    hasWritten: questions.some(isWritten),
    hasMcq: questions.some(q => !isWritten(q)),
    sections: (sections || []).map((sec, index) => {
      const own = questions.filter(q => q.sectionIndex === index);
      return { name: sec.name, time: sec.time, count: own.length, marks: sameMarks(own) };
    })
  };
}
