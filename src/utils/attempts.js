import { authFetch } from './apiClient';

// 📝 TEST ATTEMPTS — submitting and reading them (31 Dec 2026)
// The server marks a test, saves it and only then sends the right answers
// (backend: services/attempts.js). Nothing here decides about a score.

const API = `${import.meta.env.VITE_API_BASE_URL}/api/tests`;
const WRITTEN_PER_REQUEST = 10; // same limit as the backend

// One id per test run, made when the test starts and kept in the autosave and
// the draft. The server knows an attempt by it: sending the same attempt again
// after a lost connection returns the saved result instead of a second attempt.
export const newAttemptId = (testId) => `${testId}_${Date.now()}`;

// "Launch" in Custom Builder: a paper that exists only in the admin's browser.
export const isPreviewTest = (testId) => String(testId || '').startsWith('handmade_');

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Throws an Error with a text for the student. error.status is missing when the
// server was not reached at all.
async function request(path, body) {
  let res;
  try {
    res = await authFetch(API + path, body ? { method: 'POST', body: JSON.stringify(body) } : { method: 'GET' });
  } catch (err) {
    throw new Error(/log in/i.test(err?.message || '')
      ? 'Your session expired. Please sign in again.'
      : 'The server could not be reached. Please check your internet connection.', { cause: err });
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data?.success) return data;
  const error = new Error(data?.error || 'The server is busy right now. Please try again in a moment.');
  error.status = res.status;
  error.attemptIdUsed = !!data?.attemptIdUsed;
  error.isLimit = !!data?.limit; // trying again does not help, the text says what does
  throw error;
}

async function checkWritten(body) {
  for (let tries = 0; ; tries++) {
    try {
      return await request('/evaluate-subjective', body);
    } catch (err) {
      // 409: our own earlier request is still being worked on. No status: the
      // connection dropped. Both are safe to repeat, checked answers are kept.
      const mayRepeat = err.status === 409 ? tries < 10 : !err.status && tries < 1;
      if (!mayRepeat) throw err;
      await wait(3000);
    }
  }
}

async function sendAttempt(body) {
  try {
    return await request('/submit', body);
  } catch (err) {
    if (err.status && err.status < 500) throw err;
    await wait(2000);
    return request('/submit', body);
  }
}

// The shape AnalysisPortal works with.
const toReport = ({ attempt, questions }) => ({
  id: attempt.testId,
  attemptId: attempt.id,
  title: attempt.title,
  date: new Date(attempt.createdAt).toLocaleDateString('en-GB'),
  score: attempt.score,
  accuracy: attempt.accuracy,
  timeLeft: attempt.rawSeconds,
  timeTracker: attempt.timeTracker,
  answers: attempt.answers,
  uploads: attempt.uploads,
  questions,
  status: 'submitted',
  time: attempt.time
});

// written: [{ index, answer, files }] — the answered written questions. They
// are checked first, then the whole attempt is submitted.
export async function submitAttempt({ written, onProgress, ...attempt }, isNewRun = false) {
  const { attemptId, testId } = attempt;
  for (let i = 0; i < written.length; i += WRITTEN_PER_REQUEST) {
    onProgress?.(`Checking your written answers: ${Math.min(i + WRITTEN_PER_REQUEST, written.length)} of ${written.length}`);
    const result = await checkWritten({ attemptId, testId, items: written.slice(i, i + WRITTEN_PER_REQUEST) });
    if (result.alreadySubmitted) break;
  }
  onProgress?.('');
  try {
    return toReport(await sendAttempt(attempt));
  } catch (err) {
    // The id came from an old draft whose test was submitted long ago, for
    // example on another device. This is a new attempt, so it gets a new id.
    if (!err.attemptIdUsed || isNewRun) throw err;
    return submitAttempt({ ...attempt, written, onProgress, attemptId: newAttemptId(testId) }, true);
  }
}

export const loadAttempt = async (attemptId) => toReport(await request(`/attempts/${encodeURIComponent(attemptId)}`));

// Result of a preview: marked here, because the server does not know the paper,
// and not saved anywhere. Written answers stay without marks.
export function previewReport({ test, questions, answers, timeTracker, rawSeconds }) {
  let score = 0;
  let right = 0;
  let wrong = 0;
  questions.forEach((q, i) => {
    if (q.type !== 'Objective' || answers[i] === undefined || answers[i] === null || answers[i] === '') return;
    if (Number(answers[i]) === Number(q.correct)) { right++; score += Math.abs(parseFloat(q.marks)) || 0; } else { wrong++; score -= Math.abs(parseFloat(q.neg)) || 0; }
  });
  return {
    id: test.id,
    title: test.title,
    date: new Date().toLocaleDateString('en-GB'),
    score: score.toFixed(2),
    accuracy: right + wrong ? Math.round((right / (right + wrong)) * 100) : 0,
    timeLeft: rawSeconds,
    timeTracker,
    answers,
    uploads: {},
    questions,
    status: 'submitted',
    time: test.time
  };
}
