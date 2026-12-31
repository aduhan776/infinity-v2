// --- 🖼️ PICTURES IN QUESTIONS ---
// The file is in the public Supabase bucket "question-images"; a question only
// holds its path: question.image = "219/8f3a….svg", an option that is a picture
// = "img:219/8f3a….svg". In Pool Import, before saving, it is the picture itself:
// "<svg …>" or "data:image/png;base64,…". Backend: services/questionImages.js.

const BUCKET_URL = `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/question-images/`;

export const isFigure = (value) => typeof value === 'string' && /^(img:|<svg\b|data:image\/)/.test(value);

// All options are pictures: they are shown two in a row.
export const hasOnlyFigures = (options) => Array.isArray(options) && options.length > 0 && options.every(isFigure);

export const hasFigures = (question) => Boolean(question?.image) || (question?.options || []).some(isFigure);

// Only ever used as <img src>, where a drawing cannot run anything.
export function figureUrl(value) {
  if (value.startsWith('data:image/')) return value;
  if (value.startsWith('<svg')) {
    const svg = /^<svg\b[^>]*\sxmlns\s*=/.test(value) ? value : value.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }
  return BUCKET_URL + value.replace(/^img:/, '');
}

// Fetches the pictures of a question ahead, so the next one opens at once.
export function preloadFigures(question) {
  [question?.image, ...(question?.options || []).filter(isFigure)].filter(Boolean)
    .forEach(value => { new Image().src = figureUrl(value); });
}

// A file picked in Pool Import → the text that is sent with the question.
const MAX_FILE_BYTES = 1024 * 1024; // same limit as the backend
export async function readPictureFile(file) {
  if (file.type === 'image/svg+xml') {
    const text = await file.text();
    const start = text.indexOf('<svg'); // drops the "<?xml …?>" line drawing programs write
    if (start === -1) throw new Error('This SVG file has no drawing in it.');
    return text.slice(start).trim();
  }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Please choose an SVG, PNG, JPG or WebP file.');
  if (file.size > MAX_FILE_BYTES) throw new Error('This picture is bigger than 1 MB.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(file);
  });
}
