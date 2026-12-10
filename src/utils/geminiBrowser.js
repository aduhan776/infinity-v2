// 🔑 ADMIN-ONLY: Gemini calls made straight from the admin's browser with the
// admin's OWN Gemini API key (Pool Import tool). The key is kept only in this
// browser (localStorage) and is sent only to Google — never to our backend.
// Free-tier limits are per Google project; the daily quota resets at
// midnight Pacific time (~1:30 PM IST).

const KEY_STORAGE = 'neuxent_admin_gemini_key';
const MODEL_STORAGE = 'neuxent_admin_gemini_model';
const USAGE_STORAGE = 'neuxent_admin_gemini_usage';
const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta';

export const GEMINI_MODELS = [
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (default, most free calls)' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (fewer free calls)' }
];
export const DEFAULT_MODEL = GEMINI_MODELS[0].id;

// Max file size sent inline (Google's request limit is ~20 MB after base64).
export const MAX_INLINE_FILE_BYTES = 14 * 1024 * 1024;

function safeGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function safeSet(key, value) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage blocked */ } }

export const getSavedKey = () => safeGet(KEY_STORAGE) || '';
export const saveKey = (key) => safeSet(KEY_STORAGE, key ? key.trim() : null);
export const getSavedModel = () => safeGet(MODEL_STORAGE) || DEFAULT_MODEL;
export const saveModel = (model) => safeSet(MODEL_STORAGE, model);

// Calls counted in THIS browser for the current Google quota day (Pacific).
function pacificDay() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}
export function getTodayUsage() {
  try {
    const u = JSON.parse(safeGet(USAGE_STORAGE) || '{}');
    return u.day === pacificDay() ? (u.count || 0) : 0;
  } catch { return 0; }
}
function bumpUsage() {
  safeSet(USAGE_STORAGE, JSON.stringify({ day: pacificDay(), count: getTodayUsage() + 1 }));
}

function friendlyError(status, body) {
  const msg = body?.error?.message || '';
  if (status === 400 && /api key/i.test(msg)) return 'This Gemini key is not valid. Check it in Google AI Studio.';
  if (status === 403) return 'Google refused this key (403). Check that the Gemini API is enabled for its project.';
  if (status === 404) return 'This model is not available for your key. Pick another model.';
  if (status === 429) return 'Gemini limit reached for now (free tier). Wait a minute, or for the daily limit wait until ~1:30 PM IST.';
  if (status >= 500) return 'Gemini is busy right now. Try again in a minute.';
  return msg || `Gemini error (${status}).`;
}

// Quick check that the key works. Reads model info only (no generation).
export async function testKey(key, model) {
  const res = await fetch(`${API_ROOT}/models/${encodeURIComponent(model)}`, {
    headers: { 'x-goog-api-key': key }
  });
  if (res.ok) return { ok: true };
  let body = null; try { body = await res.json(); } catch { /* ignore */ }
  return { ok: false, error: friendlyError(res.status, body) };
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

const EXTRACT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sourceNumber: { type: 'STRING' },
          question: { type: 'STRING' },
          options: { type: 'ARRAY', items: { type: 'STRING' } },
          correctOptionIndex: { type: 'INTEGER' },
          explanation: { type: 'STRING' },
          tags: { type: 'ARRAY', items: { type: 'STRING' } },
          hasFigure: { type: 'BOOLEAN' }
        },
        required: ['question', 'options', 'correctOptionIndex', 'explanation', 'tags', 'hasFigure']
      }
    },
    notes: { type: 'STRING' }
  },
  required: ['questions']
};

function buildExtractPrompt({ chapterLabel, level, language, focusTags, rangeHint, hasText }) {
  const tagLine = focusTags.length
    ? `Allowed tags for this chapter (use only these, exact spelling, zero or more per question): ${focusTags.join(', ')}.`
    : 'This chapter has no tags: always return an empty tags list.';
  return `You are a careful data-entry assistant. Extract the multiple-choice questions from the ${hasText ? 'text below' : 'attached file'} EXACTLY as they are written. Do NOT write new questions and do NOT solve anything.

Chapter: ${chapterLabel} (level ${level}).
${rangeHint ? `Only extract: ${rangeHint}.` : 'Extract every multiple-choice question you find.'}

Rules:
1. question: the full question text, word for word, including any statements / lists / tables written as text. Remove only the leading question number.
2. options: the options word for word, in their original order, without labels like "(a)", "A.", "1)". Keep however many options the source has (do not invent or drop any).
3. correctOptionIndex: 0-based index of the correct option ONLY if the source states the answer (next to the question, in an answer key anywhere in the material, or in a solution). If the source does not give the answer, return -1. NEVER work out or guess the answer yourself.
4. explanation: the solution/explanation from the source, word for word. If the source has none, return an empty string. Do not write your own.
5. Maths: write every mathematical expression in LaTeX inside single dollar signs, e.g. $x^2$, $\\frac{a}{b}$, $\\sqrt{3}$, $\\theta$ — in question, options and explanation. Plain words stay plain text.
6. Hindi text stays in Devanagari exactly as written. Do not translate anything.
7. hasFigure: true if the question depends on a diagram, figure, graph or image that cannot be written as text; otherwise false.
8. ${tagLine}
9. sourceNumber: the question's number in the source (e.g. "12"), or "" if none.
10. Ignore headers, footers, watermarks, page numbers, advertisements and instructions that are not questions.
${language === 'hi' ? '11. This is a Hindi-language chapter: questions are expected in Hindi (Devanagari).\n' : ''}
In "notes", briefly mention anything the admin should know (e.g. "answer key not found", "questions 31-60 not extracted, output limit"). Otherwise return "".`;
}

// Extracts questions from pasted text or a PDF / image file.
// Returns { questions: [...], notes }
export async function extractQuestions({ key, model, text, file, chapterLabel, level, language, focusTags = [], rangeHint = '' }) {
  if (!key) throw new Error('Add your Gemini API key first.');
  const parts = [{ text: buildExtractPrompt({ chapterLabel, level, language, focusTags, rangeHint, hasText: !!text }) }];
  if (text) parts.push({ text: `--- MATERIAL START ---\n${text}\n--- MATERIAL END ---` });
  if (file) {
    if (file.size > MAX_INLINE_FILE_BYTES) throw new Error('File is larger than 14 MB. Split it into smaller parts.');
    parts.push({ inline_data: { mime_type: file.type || 'application/pdf', data: await fileToBase64(file) } });
  }

  bumpUsage();
  const res = await fetch(`${API_ROOT}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: EXTRACT_SCHEMA,
        temperature: 1.0,
        maxOutputTokens: 65536,
        thinkingConfig: { thinkingLevel: 'low' }
      }
    })
  });
  let body = null; try { body = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(friendlyError(res.status, body));

  const cand = body?.candidates?.[0];
  const raw = (cand?.content?.parts || []).map(p => p.text || '').join('');
  if (!raw) {
    const reason = cand?.finishReason || body?.promptFeedback?.blockReason || 'no answer';
    throw new Error(`Gemini returned nothing (${reason}).`);
  }
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch {
    throw new Error(cand?.finishReason === 'MAX_TOKENS'
      ? 'Too many questions for one call — use the "only extract" box (e.g. Q1–40) and do it in parts.'
      : 'Gemini sent a reply that could not be read. Try again.');
  }
  const questions = (parsed.questions || []).map(q => ({
    question: q.question || '',
    options: Array.isArray(q.options) ? q.options : [],
    correctOptionIndex: Number.isInteger(q.correctOptionIndex) && q.correctOptionIndex >= 0 ? q.correctOptionIndex : null,
    explanation: q.explanation || '',
    tags: Array.isArray(q.tags) ? q.tags : [],
    hasFigure: !!q.hasFigure,
    sourceNumber: q.sourceNumber || ''
  }));
  let notes = parsed.notes || '';
  if (cand?.finishReason === 'MAX_TOKENS') notes = `${notes ? notes + ' ' : ''}Output was cut off — some questions at the end may be missing.`;
  return { questions, notes };
}
