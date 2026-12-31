// Reads questions that are already in NEUXENT's own format (JSON / CSV), so
// they can be imported WITHOUT a Gemini call. Anything else goes to Gemini.
//
// JSON: an array (or { "questions": [...] }) of
//   { "question": "...", "options": ["a","b","c","d"], "answer": "B",
//     "explanation": "...", "tags": ["cube"] }
//   A picture: "image": "<svg …>…</svg>" for the question, and the same text in
//   place of an option. "data:image/png;base64,…" works too.
//   "answer" may be a letter A-D; "correctOptionIndex" (0-3) also works.
//
// CSV (first row = headers, Excel "Save as CSV" works):
//   question, option_a, option_b, option_c, option_d, answer, explanation, tags
//   answer = A / B / C / D ; tags separated by ";"

const LETTERS = ['a', 'b', 'c', 'd'];

function answerToIndex(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= 3 ? value : null;
  const s = String(value).trim().toLowerCase().replace(/[().]/g, '');
  const letter = LETTERS.indexOf(s);
  if (letter !== -1) return letter;
  return null;
}

function splitTags(value) {
  if (Array.isArray(value)) return value.map(String);
  if (!value) return [];
  return String(value).split(/[;,|]/).map(t => t.trim()).filter(Boolean);
}

function toQuestion(row) {
  const options = Array.isArray(row.options)
    ? row.options.map(o => String(o ?? ''))
    : ['option_a', 'option_b', 'option_c', 'option_d'].map(k => String(row[k] ?? '')).filter((o, i, all) => o !== '' || all.slice(i).some(x => x !== ''));
  const idx = row.correctOptionIndex !== undefined && row.correctOptionIndex !== ''
    ? answerToIndex(Number(row.correctOptionIndex))
    : answerToIndex(row.answer);
  return {
    question: String(row.question ?? '').trim(),
    image: String(row.image ?? '').trim(),
    options,
    correctOptionIndex: idx,
    explanation: String(row.explanation ?? '').trim(),
    tags: splitTags(row.tags),
    hasFigure: false,
    sourceNumber: ''
  };
}

export function parseQuestionsJson(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This is not valid JSON.'); }
  if (Array.isArray(data?.chapters)) throw new Error('This file has many chapters. Use the "Upload checked file" tab.');
  const list = Array.isArray(data) ? data : data?.questions;
  if (!Array.isArray(list)) throw new Error('JSON must be a list of questions (or { "questions": [...] }).');
  return list.map(toQuestion);
}

// Checked file: ONE JSON file with MANY chapters ("Upload checked file" tab).
//   { "note": "gemini_pro_claude_checked", "chapters": [
//     { "id": 50, "chapter": "Making of the Constitution", "level": 1,
//       "count": 50, "focusTags": ["..."], "questions": [ …same as above… ] } ] }
// "chapter" must be the name of chapter "id" and "count" the number of
// questions: both catch a wrong id or a cut-off file before anything is saved.
// Returns one entry per chapter; entry.error is set when it can't be used.
const MAX_PER_CHAPTER = 200;
const sameName = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

export function parseCheckedFile(text, chapterById) {
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('This file is broken or incomplete (not valid JSON). Nothing was read.'); }
  if (!Array.isArray(data?.chapters) || !data.chapters.length) {
    throw new Error('This file has no "chapters" list. For a single chapter, use the "Import questions" tab.');
  }
  const seen = new Set();
  return data.chapters.map(c => {
    const id = Number(c?.id);
    const level = Number(c?.level);
    const list = Array.isArray(c?.questions) ? c.questions : [];
    const info = chapterById.get(id);
    const key = `${id}:${level}`;
    let error = '';
    if (!info) error = `Chapter ID ${c?.id ?? '(missing)'} is not in the pool's chapter list.`;
    else if (!sameName(c.chapter, info.subtopic)) error = `ID ${id} is "${info.subtopic}", but the file says "${c.chapter ?? '(no name)'}".`;
    else if (!info.levels.includes(level)) error = `This chapter is not used at level ${c?.level ?? '(missing)'}.`;
    else if (seen.has(key)) error = 'This chapter and level is in the file twice. Only the first one is used.';
    else if (!list.length) error = 'No questions for this chapter in the file.';
    else if (list.length > MAX_PER_CHAPTER) error = `At most ${MAX_PER_CHAPTER} questions per chapter in one file.`;
    else if (c.count !== undefined && Number(c.count) !== list.length) error = `The file should have ${c.count} questions here but has ${list.length}.`;
    seen.add(key);
    return {
      id, level, error,
      name: String(c?.chapter ?? ''),
      originNote: String(data.note ?? ''),
      focusTags: [...new Set((Array.isArray(c?.focusTags) ? c.focusTags : []).map(t => String(t ?? '').replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean))],
      questions: list.map(q => toQuestion(q && typeof q === 'object' ? q : {}))
    };
  });
}

// Small RFC-4180 CSV reader (quotes, commas and new lines inside quotes).
function readCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(cell => cell.trim() !== ''));
}

export function parseQuestionsCsv(text) {
  const rows = readCsv(text);
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one question.');
  const headers = rows[0].map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
  if (!headers.includes('question')) throw new Error('CSV header must include "question" (see the sample format).');
  return rows.slice(1).map(cells => {
    const row = {};
    headers.forEach((h, i) => { row[h] = (cells[i] ?? '').trim(); });
    return toQuestion(row);
  });
}

export const SAMPLE_CSV = 'question,option_a,option_b,option_c,option_d,answer,explanation,tags\n'
  + '"Volume of a cube of side $3$ cm is:",9,27,18,81,B,"$3^3 = 27$",cube\n'
  + '"How many edges does a cube have?",8,12,6,10,B,"A cube has 12 edges.",cube\n';

export const SAMPLE_JSON = JSON.stringify([
  { question: 'Volume of a cube of side $3$ cm is:', options: ['9', '27', '18', '81'], answer: 'B', explanation: '$3^3 = 27$', tags: ['cube'] },
  { question: 'How many edges does a cube have?', options: ['8', '12', '6', '10'], answer: 'B', explanation: 'A cube has 12 edges.', tags: ['cube'] }
], null, 2);

export const SAMPLE_CHECKED_FILE = JSON.stringify({
  note: 'gemini_pro_claude_checked',
  chapters: [
    { id: 50, chapter: 'Making of the Constitution', level: 1, count: 1, focusTags: ['constituent assembly'], questions: [
      { question: 'Who was the Constitutional Adviser to the Constituent Assembly of India?', options: ['K. M. Munshi', 'B. N. Rau', 'Alladi Krishnaswamy Ayyar', 'H. V. R. Iengar'], answer: 'B', explanation: 'B. N. Rau was the Constitutional Adviser and prepared the first draft.', tags: ['constituent assembly'] }
    ] }
  ]
}, null, 2);
