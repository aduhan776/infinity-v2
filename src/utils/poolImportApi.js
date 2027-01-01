import { authFetch } from './apiClient';

// Shared by both upload tabs of the Pool Import page (admins only).
//
// One question on screen = one "item":
//   { uid, q, decisions, dropped, check }
//   decisions  { "<match key>": "both" | "new" } — what the admin chose for
//              each similar question
//   dropped    { match } when the admin chose to keep only the other question;
//              stays on screen so it can be undone, but is never sent
//   check      { status, tier, errors, warnings, matches } from the server, or
//              null when not checked. status: ok | decide | skip | error

const API = import.meta.env.VITE_API_BASE_URL;
const CHUNK = 200; // must not be above MAX_IMPORT_BATCH in the backend
export const MAX_FOCUS_TAGS = 30; // tags per chapter, same limit as the backend

let uidSeq = 0;
export const newItem = (q) => ({ uid: `q${Date.now()}_${uidSeq++}`, q, decisions: {}, dropped: null, check: null });

export async function readJson(res) {
  let body = null; try { body = await res.json(); } catch { /* ignore */ }
  if (!res.ok || body?.success === false) throw new Error(body?.error || `Request failed (${res.status}).`);
  return body;
}

const post = async (path, payload) => readJson(await authFetch(`${API}${path}`, { method: 'POST', body: JSON.stringify(payload) }));

// A whole Test Series paper from one file (components/PaperUpload.jsx).
export const checkPaper = (paper) => post('/api/admin/papers/check', { paper });
export const publishPaper = (paper) => post('/api/admin/papers/publish', { paper });

const toPayload = (it) => ({
  question: it.q.question, image: it.q.image, options: it.q.options, correctOptionIndex: it.q.correctOptionIndex,
  explanation: it.q.explanation, tags: it.q.tags, ref: it.uid, decisions: it.decisions
});

const isMainHere = (m, level) => m.source === 'pool' && m.active && m.tier === 'main' && m.level === Number(level);

// Old main questions that will go away because the new one replaces them.
export function replacedMainCount(items, level) {
  const ids = new Set();
  for (const it of items) {
    if (it.dropped || it.check?.status !== 'ok') continue;
    for (const m of it.check.matches) if (m.decision === 'new' && isMainHere(m, level)) ids.add(m.id);
  }
  return ids.size;
}

function assignTiers(items, { level, mainBefore, mainTarget }) {
  let slot = mainBefore - replacedMainCount(items, level);
  return items.map(it => {
    if (it.dropped || it.check?.status !== 'ok') return it;
    slot += 1;
    return { ...it, check: { ...it.check, tier: slot <= mainTarget ? 'main' : 'reserve' } };
  });
}

// ctx: { chapterId, level, focusTags, mainBefore, mainTarget }
export async function checkItems(items, ctx) {
  const active = items.filter(it => !it.dropped);
  const byUid = new Map();
  for (let i = 0; i < active.length; i += CHUNK) {
    const part = active.slice(i, i + CHUNK);
    const body = await post('/api/admin/pool/check', {
      subtopicId: ctx.chapterId, level: ctx.level, focusTags: ctx.focusTags || [], questions: part.map(toPayload)
    });
    part.forEach((it, j) => {
      const r = body.results[j];
      byUid.set(it.uid, {
        ...it,
        q: { ...r.question, hasFigure: it.q.hasFigure, sourceNumber: it.q.sourceNumber },
        check: { status: r.status, tier: r.tier, errors: r.errors, warnings: r.warnings, matches: r.matches || [] }
      });
    });
  }
  return assignTiers(items.map(it => byUid.get(it.uid) || it), ctx);
}

// Saves what is clean. Returns the items that are still on screen.
export async function saveItems(items, ctx) {
  const active = items.filter(it => !it.dropped);
  const totals = { saved: 0, toMain: 0, toReserve: 0, replaced: 0 };
  const savedUids = new Set();
  const skipped = new Map();
  let error = null;
  try {
    for (let i = 0; i < active.length; i += CHUNK) {
      const part = active.slice(i, i + CHUNK);
      const body = await post('/api/admin/pool/import', {
        subtopicId: ctx.chapterId, level: ctx.level, originNote: ctx.originNote, questions: part.map(toPayload)
      });
      totals.saved += body.saved; totals.toMain += body.toMain; totals.toReserve += body.toReserve;
      totals.replaced += (body.replaced?.deleted || 0) + (body.replaced?.disabled || 0);
      (body.savedIndexes || []).forEach(idx => savedUids.add(part[idx].uid));
      (body.skipped || []).forEach(s => skipped.set(part[s.index].uid, s));
    }
  } catch (e) { error = e; }
  const left = items.filter(it => !savedUids.has(it.uid)).map(it => {
    const s = skipped.get(it.uid);
    return s ? { ...it, check: { status: s.status, tier: null, errors: s.errors, warnings: it.check?.warnings || [], matches: s.matches || [] } } : it;
  });
  return { left, totals, error };
}

export async function saveFocusTags(chapterId, tags) {
  const body = await post('/api/admin/pool/focus-tags', { subtopicId: chapterId, tags });
  return body.focusTags || tags;
}

// choice: 'old' (keep the one already there) | 'new' | 'both'.
// Run checkItems afterwards: one answer can settle or open other pairs.
export function applyDecision(items, uid, match, choice) {
  const item = items.find(it => it.uid === uid);
  if (!item) return items;
  if (choice === 'old') return items.map(it => (it.uid === uid ? { ...it, dropped: { match } } : it));
  if (choice === 'new' && match.source === 'file') {
    // Both are in this file: the earlier one is the "old" one.
    return items.map(it => (it.uid === match.ref ? { ...it, dropped: { match: { source: 'file', ref: uid, question: item.q } } } : it));
  }
  return items.map(it => (it.uid === uid ? { ...it, decisions: { ...it.decisions, [match.key]: choice } } : it));
}

export function undoDecision(items, uid) {
  return items.map(it => (it.uid === uid ? { ...it, dropped: null, decisions: {} } : it));
}

export function summarise(items) {
  const s = { ok: 0, decide: 0, skip: 0, error: 0, dropped: 0, unchecked: 0 };
  for (const it of items) {
    if (it.dropped) s.dropped += 1;
    else if (!it.check) s.unchecked += 1;
    else s[it.check.status] += 1;
  }
  return s;
}
