import { authFetch } from './apiClient';

// --- 🚩 "REPORT THIS QUESTION" ---
// Used by BrainFeed and TestPortal (students) and by the "Reported" tab of
// Pool Import (admins). Reports are stored one per student per question.

const API = import.meta.env.VITE_API_BASE_URL;

// The ids are checked by the backend too (services/questionReports.js).
export const REPORT_REASONS = [
  { id: 'wrong_answer', label: 'The answer is wrong' },
  { id: 'unclear', label: 'Question is incomplete or unclear' },
  { id: 'options', label: 'Problem with the options' },
  { id: 'typo', label: 'Spelling or typing mistake' },
  { id: 'other', label: 'Something else' }
];
export const reasonLabel = (id) => REPORT_REASONS.find(r => r.id === id)?.label || id;
export const MAX_NOTE_CHARS = 300;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// How a question is named in the stored reports: a pool question (BrainFeed,
// AI Labs) by its id, a Test Series question by its paper and its number in
// it (1 = first). Same rule as question_reports.question_key in the database.
export const reportKey = (questionId, testId, questionNo) => (
  UUID_RE.test(String(questionId)) ? String(questionId) : `${testId}#${questionNo}`
);

const FAILED = 'Your report could not be sent. Please check your connection and try again.';

// report: { questionId, reason, note, from, testId?, questionNo? }
export async function sendQuestionReport(report) {
  let res; let body = null;
  try {
    res = await authFetch(`${API}/api/question-reports`, { method: 'POST', body: JSON.stringify(report) });
    body = await res.json();
  } catch {
    throw new Error(FAILED);
  }
  if (!res.ok || !body?.success) throw new Error(body?.error || FAILED);
  return body; // { alreadyReported }
}

export async function loadMyReportedKeys() {
  const res = await authFetch(`${API}/api/question-reports/mine`);
  const body = await res.json();
  if (!body?.success) throw new Error(body?.error || 'Could not load your reports.');
  return body.keys || [];
}
