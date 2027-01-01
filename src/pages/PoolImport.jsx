import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../utils/apiClient';
import PoolQuestionCard from '../components/PoolQuestionCard';
import PoolItemSections from '../components/PoolItemSections';
import BulkUpload from '../components/BulkUpload';
import FocusTagsEditor from '../components/FocusTagsEditor';
import PaperUpload from '../components/PaperUpload';
import ReportedQuestions from '../components/ReportedQuestions';
import RefundsDue from '../components/RefundsDue';
import {
  GEMINI_MODELS, MAX_INLINE_FILE_BYTES, extractQuestions, getSavedKey, getSavedModel,
  getTodayUsage, saveKey, saveModel, testKey
} from '../utils/geminiBrowser';
import { applyDecision, checkItems, newItem, readJson, saveItems, summarise, undoDecision } from '../utils/poolImportApi';
import { SAMPLE_CSV, SAMPLE_JSON, parseQuestionsCsv, parseQuestionsJson } from '../utils/questionParsers';

// --- 🗂️ POOL IMPORT (admins only) ---
// Fill the question pool chapter by chapter.
//   1. Pick subject → chapter → level (counter shows main x/50 + reserve).
//   2. Paste text, or upload txt / PDF / photo → Gemini (admin's own key, from
//      this browser) extracts the questions word for word. JSON / CSV in our
//      own format are read directly, no Gemini call.
//   3. Preview: server checks every question (missing answer, not 4 options,
//      duplicates…) and says whether it lands in main or reserve. Edit / remove.
//      Similar questions are shown in pairs and the admin decides by hand.
//   4. Save → backend saves the clean ones; skipped ones stay to be fixed.
// First tab ("Upload checked file"): one JSON file with many chapters.
// "Upload test paper": one JSON file = one Test Series paper, goes live as a whole.
// "Review Gemini questions": check the Gemini-made questions students were served.
// "Reported": questions students reported, pool questions (BrainFeed, AI Labs)
// and Test Series papers apart.
// The backend checks is_admin itself on every call; hiding this page from
// students is only for tidiness.

const API = import.meta.env.VITE_API_BASE_URL;

const GEMINI_FILE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

function downloadText(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function PoolImport() {
  const [tab, setTab] = useState('bulk');

  // Gemini key (this browser only)
  const [key, setKey] = useState(getSavedKey());
  const [keyDraft, setKeyDraft] = useState('');
  const [model, setModel] = useState(getSavedModel());
  const [keyStatus, setKeyStatus] = useState(null); // { ok, text }
  const [usage, setUsage] = useState(getTodayUsage());

  // Taxonomy + counts
  const [subjects, setSubjects] = useState([]);
  const [counts, setCounts] = useState(new Map());
  const [mainTarget, setMainTarget] = useState(50);
  const [loadError, setLoadError] = useState('');
  const [reported, setReported] = useState(null); // { pool, test, papers } waiting reports, null = not loaded

  const loadCounts = useCallback(async () => {
    const body = await readJson(await authFetch(`${API}/api/admin/pool/counts`));
    setMainTarget(body.mainTarget || 50);
    setCounts(new Map((body.counts || []).map(c => [`${c.subtopic_id}:${c.level}`, c])));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const body = await readJson(await authFetch(`${API}/api/pool/taxonomy`));
        setSubjects((body.subjects || []).filter(s => s.poolEnabled !== false));
        await loadCounts();
      } catch (e) { setLoadError(e.message); }
    })();
  }, [loadCounts]);

  useEffect(() => {
    authFetch(`${API}/api/admin/question-reports/count`).then(readJson)
      .then(body => setReported(body.counts))
      .catch(() => { /* only the number on the tab is missing; the tab itself shows the error */ });
  }, []);

  const chapterById = useMemo(() => {
    const m = new Map();
    for (const s of subjects) for (const c of s.chapters) m.set(c.id, { ...c, subject: s.subject, language: s.language });
    return m;
  }, [subjects]);

  // A chapter's tags were saved: update the local copy used by the pickers,
  // the Gemini prompt and the preview.
  const onTagsSaved = (chapterId, tags) => {
    setSubjects(prev => prev.map(s => ({
      ...s,
      chapters: s.chapters.map(c => (c.id === chapterId ? { ...c, focusTags: tags } : c))
    })));
  };

  const saveKeyNow = async () => {
    const k = keyDraft.trim();
    if (!k) return;
    setKeyStatus({ ok: null, text: 'Checking key…' });
    const r = await testKey(k, model);
    if (r.ok) { saveKey(k); setKey(k); setKeyDraft(''); setKeyStatus({ ok: true, text: 'Key works and is saved in this browser.' }); }
    else setKeyStatus({ ok: false, text: r.error });
  };
  const checkSavedKey = async () => {
    setKeyStatus({ ok: null, text: 'Checking key…' });
    const r = await testKey(key, model);
    setKeyStatus(r.ok ? { ok: true, text: `Key works with ${model}.` } : { ok: false, text: r.error });
  };

  return (
    <div style={page}>
      <div style={{ marginBottom: '14px' }}>
        <h2 style={h2}>Pool Import</h2>
        <p style={muted}>Admins only. Questions go into the shared pool: {mainTarget} main per chapter + level, the rest into reserve.</p>
      </div>

      <RefundsDue />

      {/* Gemini key — only the single-chapter tab uses Gemini */}
      {tab === 'import' && <div style={panel}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <b style={{ color: '#0f172a' }}>Your Gemini key</b>
          <span style={key ? pillOk : pillOff}>{key ? `Saved (…${key.slice(-4)})` : 'Not added'}</span>
          <span style={{ ...muted, marginLeft: 'auto' }}>Calls from this browser today: <b>{usage}</b> · resets ~1:30 PM IST</span>
        </div>
        <p style={{ ...muted, margin: '6px 0 10px' }}>Make a free key in Google AI Studio. It stays only in this browser and goes only to Google — never to NEUXENT's server.</p>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <input type="password" autoComplete="off" placeholder={key ? 'Paste a new key to replace' : 'Paste your Gemini API key'} value={keyDraft} onChange={e => setKeyDraft(e.target.value)} style={{ ...input, flex: '1 1 240px' }} />
          <button type="button" style={primaryBtn} disabled={!keyDraft.trim()} onClick={saveKeyNow}>Save key</button>
          {key && <button type="button" style={ghostBtn} onClick={checkSavedKey}>Test key</button>}
          {key && <button type="button" style={ghostBtn} onClick={() => { saveKey(''); setKey(''); setKeyStatus(null); }}>Remove key</button>}
          <select value={model} onChange={e => { setModel(e.target.value); saveModel(e.target.value); }} style={{ ...input, width: 'auto' }}>
            {GEMINI_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </div>
        {keyStatus && <div style={{ ...notice(keyStatus.ok), marginTop: '10px' }}>{keyStatus.text}</div>}
      </div>}

      <div style={tabRow}>
        <button type="button" style={tab === 'bulk' ? tabOn : tabOff} onClick={() => setTab('bulk')}>Upload checked file</button>
        <button type="button" style={tab === 'paper' ? tabOn : tabOff} onClick={() => setTab('paper')}>Upload test paper</button>
        <button type="button" style={tab === 'import' ? tabOn : tabOff} onClick={() => setTab('import')}>Import questions</button>
        <button type="button" style={tab === 'review' ? tabOn : tabOff} onClick={() => setTab('review')}>Review Gemini questions</button>
        <button type="button" style={tab === 'reported' ? tabOn : tabOff} onClick={() => setTab('reported')}>Reported{reported && reported.pool + reported.test > 0 ? ` (${reported.pool + reported.test})` : ''}</button>
      </div>

      {loadError && <div style={notice(false)}>{loadError}</div>}

      {/* The upload tabs stay mounted, so switching tabs does not lose an upload. */}
      <div style={{ display: tab === 'bulk' ? 'block' : 'none' }}><BulkUpload chapterById={chapterById} counts={counts} mainTarget={mainTarget} reloadCounts={loadCounts} onTagsSaved={onTagsSaved} onDownload={downloadText} /></div>
      <div style={{ display: tab === 'import' ? 'block' : 'none' }}><ImportTab subjects={subjects} chapterById={chapterById} counts={counts} mainTarget={mainTarget} reloadCounts={loadCounts}
            geminiKey={key} model={model} onUsage={() => setUsage(getTodayUsage())} onTagsSaved={onTagsSaved} /></div>
      <div style={{ display: tab === 'paper' ? 'block' : 'none' }}><PaperUpload onDownload={downloadText} /></div>
      {tab === 'review' && <ReviewTab subjects={subjects} chapterById={chapterById} reloadCounts={loadCounts} />}
      {tab === 'reported' && <ReportedQuestions counts={reported} onCounts={setReported} reloadCounts={loadCounts} />}
    </div>
  );
}

// ======================================================================
function ChapterPicker({ subjects, chapterById, counts, mainTarget, subject, setSubject, chapterId, setChapterId, level, setLevel, allowAll = false }) {
  const byTopic = useMemo(() => {
    const m = new Map();
    const chapters = subjects.find(s => s.subject === subject)?.chapters || [];
    for (const c of chapters) { if (!m.has(c.topic)) m.set(c.topic, []); m.get(c.topic).push(c); }
    return m;
  }, [subjects, subject]);
  const chapter = chapterById.get(Number(chapterId));
  const countFor = (lvl) => counts?.get(`${chapterId}:${lvl}`) || { main: 0, reserve: 0 };

  return (
    <div style={{ display: 'grid', gap: '8px' }}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <select style={{ ...input, flex: '1 1 180px' }} value={subject} onChange={e => { setSubject(e.target.value); setChapterId(''); }}>
          <option value="">{allowAll ? 'All subjects' : 'Subject…'}</option>
          {subjects.map(s => <option key={s.subject} value={s.subject}>{s.subject}</option>)}
        </select>
        <select style={{ ...input, flex: '2 1 260px' }} value={chapterId} disabled={!subject} onChange={e => setChapterId(e.target.value)}>
          <option value="">{allowAll ? 'All chapters' : 'Chapter…'}</option>
          {[...byTopic.entries()].map(([topic, list]) => (
            <optgroup key={topic} label={topic}>
              {list.map(c => <option key={c.id} value={c.id}>{c.subtopic}</option>)}
            </optgroup>
          ))}
        </select>
        {setLevel && (
          <select style={{ ...input, flex: '0 1 120px' }} value={level} disabled={!chapter} onChange={e => setLevel(Number(e.target.value))}>
            {(chapter?.levels || [1, 2]).map(l => <option key={l} value={l}>Level {l}</option>)}
          </select>
        )}
      </div>
      {chapter && setLevel && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {chapter.levels.map(l => {
            const c = countFor(l);
            return (
              <span key={l} style={Number(level) === l ? counterOn : counterOff}>
                Level {l}: Main {c.main}/{mainTarget} · Reserve {c.reserve}
              </span>
            );
          })}
          {chapter.focusTags?.length > 0 && <span style={muted}>Tags: {chapter.focusTags.join(', ')}</span>}
        </div>
      )}
    </div>
  );
}

// ======================================================================
function ImportTab({ subjects, chapterById, counts, mainTarget, reloadCounts, geminiKey, model, onUsage, onTagsSaved }) {
  const [subject, setSubject] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [level, setLevel] = useState(1);
  const chapter = chapterById.get(Number(chapterId));

  const [mode, setMode] = useState('paste');
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [rangeHint, setRangeHint] = useState('');
  const fileRef = useRef(null);

  const [items, setItems] = useState([]); // see utils/poolImportApi.js
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null); // { ok, text }

  const ready = !!chapter;

  const ctxFor = (chap, lvl) => ({
    chapterId: chap.id, level: lvl, focusTags: chap.focusTags || [],
    mainBefore: counts.get(`${chap.id}:${lvl}`)?.main || 0, mainTarget
  });
  const runCheck = (list, chap = chapter, lvl = level) => (!chap || !list.length ? list : checkItems(list, ctxFor(chap, lvl)));

  // After a decision, undo, edit or remove: one answer can settle other pairs.
  const update = async (list) => {
    setItems(list); setBusy('Checking…'); setMessage(null);
    try { setItems(await runCheck(list)); }
    catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  };

  const recheck = async (chap = chapter, lvl = level) => {
    if (!items.length || !chap) return;
    setBusy('Checking…'); setMessage(null);
    try { setItems(await runCheck(items, chap, lvl)); }
    catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  };

  // Changing chapter or level with questions on screen checks them again
  // against the new chapter.
  const pickChapter = (id) => {
    setChapterId(id);
    const c = chapterById.get(Number(id));
    const lvl = c && !c.levels.includes(Number(level)) ? c.levels[0] : level;
    if (lvl !== level) setLevel(lvl);
    recheck(c, lvl);
  };
  const pickLevel = (lvl) => { setLevel(lvl); recheck(chapter, lvl); };

  const addQuestions = async (questions, note = '') => {
    const fresh = questions.map(newItem);
    const all = [...items, ...fresh];
    setNotes(note);
    setItems(all);
    setBusy('Checking…');
    try { setItems(await runCheck(all)); }
    catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  };

  const extract = async () => {
    if (!chapter) return;
    setMessage(null);
    try {
      if (mode === 'paste') {
        if (!text.trim()) return;
        if (!geminiKey) throw new Error('Add your Gemini key above first.');
        setBusy('Gemini is reading the text…');
        const r = await extractQuestions({ key: geminiKey, model, text, chapterLabel: `${chapter.subject} › ${chapter.topic} › ${chapter.subtopic}`, level, language: chapter.language, focusTags: chapter.focusTags || [], rangeHint });
        onUsage();
        if (!r.questions.length) throw new Error(r.notes || 'Gemini found no questions in this text.');
        await addQuestions(r.questions, r.notes);
        setMessage({ ok: true, text: `Gemini found ${r.questions.length} question(s).` });
        return;
      }
      if (!file) return;
      const name = file.name.toLowerCase();
      if (name.endsWith('.xlsx') || name.endsWith('.xls')) throw new Error('Excel files: open in Excel → File → Save as → CSV, then upload the CSV.');
      if (name.endsWith('.json')) {
        const qs = parseQuestionsJson(await file.text());
        await addQuestions(qs); setMessage({ ok: true, text: `Read ${qs.length} question(s) from JSON (no Gemini call).` }); return;
      }
      if (name.endsWith('.csv')) {
        const qs = parseQuestionsCsv(await file.text());
        await addQuestions(qs); setMessage({ ok: true, text: `Read ${qs.length} question(s) from CSV (no Gemini call).` }); return;
      }
      if (!geminiKey) throw new Error('Add your Gemini key above first.');
      let r;
      if (name.endsWith('.txt') || file.type === 'text/plain') {
        setBusy('Gemini is reading the file…');
        r = await extractQuestions({ key: geminiKey, model, text: await file.text(), chapterLabel: `${chapter.subject} › ${chapter.topic} › ${chapter.subtopic}`, level, language: chapter.language, focusTags: chapter.focusTags || [], rangeHint });
      } else if (GEMINI_FILE_TYPES.includes(file.type)) {
        if (file.size > MAX_INLINE_FILE_BYTES) throw new Error('File is larger than 14 MB. Split it into smaller parts.');
        setBusy(file.type === 'application/pdf' ? 'Gemini is reading the PDF… (can take a minute)' : 'Gemini is reading the photo…');
        r = await extractQuestions({ key: geminiKey, model, file, chapterLabel: `${chapter.subject} › ${chapter.topic} › ${chapter.subtopic}`, level, language: chapter.language, focusTags: chapter.focusTags || [], rangeHint });
      } else {
        throw new Error('Use txt, PDF, PNG / JPG / WEBP, JSON or CSV.');
      }
      onUsage();
      if (!r.questions.length) throw new Error(r.notes || 'Gemini found no questions in this file.');
      await addQuestions(r.questions, r.notes);
      setMessage({ ok: true, text: `Gemini found ${r.questions.length} question(s).` });
    } catch (e) {
      onUsage();
      setMessage({ ok: false, text: e.message });
    } finally {
      setBusy('');
    }
  };

  const save = async () => {
    if (!chapter || !items.length) return;
    setBusy('Saving…'); setMessage(null);
    try {
      const { left, totals, error } = await saveItems(items, ctxFor(chapter, level));
      setItems(left);
      await reloadCounts().catch(() => {});
      if (error) throw new Error(`${error.message}${totals.saved ? ` (${totals.saved} were saved before the error)` : ''}`);
      const s = summarise(left);
      const open = s.decide + s.error + s.unchecked;
      setMessage({ ok: totals.saved > 0, text: `Saved ${totals.saved} (main ${totals.toMain}, reserve ${totals.toReserve}).${totals.replaced ? ` ${totals.replaced} old one(s) replaced.` : ''}${open ? ` ${open} not saved — fix or decide them below.` : ''}` });
    } catch (e) {
      setMessage({ ok: false, text: e.message });
    } finally {
      setBusy('');
    }
  };

  const sum = summarise(items);
  const okCount = sum.ok;

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div style={panel}>
        <b style={sectionTitle}>1. Chapter</b>
        <ChapterPicker subjects={subjects} chapterById={chapterById} counts={counts} mainTarget={mainTarget}
          subject={subject} setSubject={setSubject} chapterId={chapterId} setChapterId={pickChapter} level={level} setLevel={pickLevel} />
        {chapter && (
          <FocusTagsEditor key={chapter.id} chapter={chapter}
            questionsInChapter={chapter.levels.reduce((n, l) => { const c = counts.get(`${chapter.id}:${l}`); return n + (c ? c.main + c.reserve : 0); }, 0)}
            onSaved={(tags) => { onTagsSaved(chapter.id, tags); if (items.length) recheck({ ...chapter, focusTags: tags }, level); }} />
        )}
      </div>

      <div style={{ ...panel, opacity: ready ? 1 : 0.55 }}>
        <b style={sectionTitle}>2. Questions</b>
        <div style={tabRowSmall}>
          <button type="button" style={mode === 'paste' ? chipOn : chipOff} onClick={() => setMode('paste')}>Paste text</button>
          <button type="button" style={mode === 'file' ? chipOn : chipOff} onClick={() => setMode('file')}>Upload file</button>
        </div>
        {mode === 'paste' ? (
          <textarea style={{ ...input, minHeight: '160px' }} disabled={!ready} placeholder="Paste questions with options (and answers / answer key if you have them)…" value={text} onChange={e => setText(e.target.value)} />
        ) : (
          <div style={{ display: 'grid', gap: '8px' }}>
            <input ref={fileRef} type="file" disabled={!ready} accept=".txt,.pdf,.png,.jpg,.jpeg,.webp,.json,.csv,.xlsx,.xls" onChange={e => setFile(e.target.files?.[0] || null)} />
            <span style={muted}>
              txt / PDF / photo → Gemini reads it. JSON / CSV in our format → read directly (no Gemini call). Excel → save as CSV first.{' '}
              <button type="button" style={linkBtn} onClick={() => downloadText('pool-sample.csv', SAMPLE_CSV, 'text/csv')}>Sample CSV</button>{' · '}
              <button type="button" style={linkBtn} onClick={() => downloadText('pool-sample.json', SAMPLE_JSON, 'application/json')}>Sample JSON</button>
            </span>
          </div>
        )}
        <div style={{ display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <input style={{ ...input, flex: '1 1 220px' }} disabled={!ready} placeholder='Optional: only extract… e.g. "questions 1 to 40" or "pages 3-6"' value={rangeHint} onChange={e => setRangeHint(e.target.value)} />
          <button type="button" style={primaryBtn} disabled={!ready || !!busy || (mode === 'paste' ? !text.trim() : !file)} onClick={extract}>
            {mode === 'file' && file && /\.(json|csv)$/i.test(file.name) ? 'Read file' : 'Extract with Gemini'}
          </button>
        </div>
      </div>

      {busy && <div style={notice(null)}>{busy}</div>}
      {message && <div style={notice(message.ok)}>{message.text}</div>}
      {notes && <div style={notice(null)}><b>Gemini note:</b> {notes}</div>}

      {items.length > 0 && (
        <div style={panel}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
            <b style={sectionTitle}>3. Preview</b>
            <span style={muted}>{items.length} question(s) · {okCount} ready · {sum.decide} to decide · {sum.skip} skipped · {sum.error} need fixing</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px' }}>
              <button type="button" style={ghostBtn} disabled={!!busy} onClick={() => recheck()}>Re-check</button>
              <button type="button" style={ghostBtn} disabled={!!busy} onClick={() => { setItems([]); setNotes(''); }}>Clear all</button>
              <button type="button" style={primaryBtn} disabled={!!busy || !okCount} onClick={save}>Save {okCount} ready</button>
            </div>
          </div>
          <PoolItemSections items={items} focusTags={chapter?.focusTags || []} busy={!!busy}
            onDecide={(uid, m, choice) => update(applyDecision(items, uid, m, choice))}
            onUndo={(uid) => update(undoDecision(items, uid))}
            onEdit={(uid, q) => update(items.map(x => (x.uid === uid ? { ...x, q, decisions: {}, check: null } : x)))}
            onRemove={(uid) => update(items.filter(x => x.uid !== uid))} />
          <p style={{ ...muted, marginTop: '10px' }}>Save checks everything once more before saving.</p>
        </div>
      )}
    </div>
  );
}

// ======================================================================
function ReviewTab({ subjects, chapterById, reloadCounts }) {
  const [subject, setSubject] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [list, setList] = useState([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (chapterId) params.set('subtopicId', chapterId);
    else if (subject) params.set('subject', subject);
    authFetch(`${API}/api/admin/pool/review?${params}`)
      .then(readJson)
      .then(body => { if (!cancelled) { setList(body.questions || []); setTotal(body.total || 0); setMessage(null); } })
      .catch(e => { if (!cancelled) setMessage({ ok: false, text: e.message }); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [subject, chapterId, reloadTick]);

  const load = () => { setBusy(true); setReloadTick(t => t + 1); };
  const pickSubject = (s) => { setBusy(true); setSubject(s); };
  const pickChapter = (c) => { setBusy(true); setChapterId(c); };

  const act = async (item, action, question) => {
    setMessage(null);
    try {
      const body = await readJson(await authFetch(`${API}/api/admin/pool/review`, {
        method: 'POST', body: JSON.stringify({ id: item.id, action, question })
      }));
      setList(prev => prev.filter(x => x.id !== item.id));
      setTotal(t => Math.max(0, t - 1));
      setConfirmId(null);
      const text = body.result === 'deleted' ? 'Deleted (nobody had attempted it).'
        : body.result === 'disabled' ? `Switched off — ${body.attemptedBy} student(s) attempted it, so their history is kept.`
        : body.result === 'edited' ? 'Saved and approved.' : 'Approved.';
      setMessage({ ok: true, text });
      if (action === 'remove') reloadCounts().catch(() => {});
    } catch (e) { setMessage({ ok: false, text: e.message }); }
  };

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div style={panel}>
        <b style={sectionTitle}>Gemini-made questions nobody has checked</b>
        <p style={{ ...muted, margin: '4px 0 10px' }}>These were written by Gemini when the pool ran short. Approve good ones, fix or remove bad ones.</p>
        <ChapterPicker subjects={subjects} chapterById={chapterById} allowAll
          subject={subject} setSubject={pickSubject} chapterId={chapterId} setChapterId={pickChapter} />
        <div style={{ ...muted, marginTop: '10px' }}>{busy ? 'Loading…' : `${total} waiting${total > list.length ? ` · showing ${list.length}` : ''}`}</div>
      </div>

      {message && <div style={notice(message.ok)}>{message.text}</div>}

      {list.map((item, i) => (
        <PoolQuestionCard key={item.id} index={i} q={item} focusTags={item.focusTags}
          badge={`${item.subject} › ${item.subtopic} · L${item.level}`}
          footer={item.attemptedBy ? `${item.attemptedBy} attempted · ${item.correctBy} correct (${Math.round(100 * item.correctBy / item.attemptedBy)}%)` : 'Not attempted yet'}
          saveLabel="Save & approve"
          onSave={(q) => act(item, 'edit', q)}
          actions={confirmId === item.id ? (
            <>
              <span style={{ ...muted, alignSelf: 'center' }}>Remove this question?</span>
              <button type="button" style={dangerBtn} onClick={() => act(item, 'remove')}>Yes, remove</button>
              <button type="button" style={ghostBtn} onClick={() => setConfirmId(null)}>No</button>
            </>
          ) : (
            <>
              <button type="button" style={primaryBtn} onClick={() => act(item, 'approve')}>Approve</button>
              <button type="button" style={ghostBtn} onClick={() => setConfirmId(item.id)}>Remove</button>
            </>
          )} />
      ))}

      {!busy && total > list.length && list.length === 0 && (
        <button type="button" style={ghostBtn} onClick={load}>Load next</button>
      )}
      {!busy && list.length > 0 && total > list.length && (
        <p style={muted}>Finish these to load the next ones, or <button type="button" style={linkBtn} onClick={load}>reload</button>.</p>
      )}
      {!busy && total === 0 && <div style={notice(true)}>Nothing waiting for review here.</div>}
    </div>
  );
}

// ---- styles ----
const ACCENT = '#7065BA';
const page = { maxWidth: '980px', margin: '0 auto', padding: '8px 4px 40px' };
const h2 = { margin: 0, fontSize: '1.35rem', fontWeight: 800, color: '#0f172a' };
const muted = { color: '#64748b', fontSize: '0.82rem', fontWeight: 600, margin: 0 };
const panel = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '16px', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' };
const sectionTitle = { display: 'block', color: '#0f172a', marginBottom: '10px', fontSize: '0.95rem' };
const input = { border: '1px solid #cbd5e1', borderRadius: '10px', padding: '9px 12px', fontSize: '0.9rem', fontFamily: 'inherit', color: '#0f172a', background: '#fff', width: '100%', boxSizing: 'border-box' };
const primaryBtn = { border: 'none', background: ACCENT, color: '#fff', borderRadius: '10px', padding: '9px 16px', fontWeight: 800, fontSize: '0.86rem', cursor: 'pointer' };
const ghostBtn = { border: '1px solid #cbd5e1', background: '#fff', color: '#334155', borderRadius: '10px', padding: '8px 14px', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer' };
const dangerBtn = { ...primaryBtn, background: '#dc2626' };
const linkBtn = { border: 'none', background: 'none', color: ACCENT, fontWeight: 800, cursor: 'pointer', padding: 0, fontSize: 'inherit' };
const pillOk = { fontSize: '0.75rem', fontWeight: 800, color: '#047857', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '999px', padding: '2px 10px' };
const pillOff = { ...pillOk, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a' };
const tabRow = { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '16px 0 12px' };
const tabRowSmall = { display: 'flex', gap: '6px', marginBottom: '10px' };
const tabOn = { border: 'none', background: '#0f172a', color: '#fff', borderRadius: '10px', padding: '9px 16px', fontWeight: 800, fontSize: '0.88rem', cursor: 'pointer' };
const tabOff = { ...tabOn, background: '#f1f5f9', color: '#334155' };
const chipOn = { border: `1px solid ${ACCENT}`, background: '#f3f2fb', color: ACCENT, borderRadius: '999px', padding: '5px 12px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' };
const chipOff = { ...chipOn, border: '1px solid #cbd5e1', background: '#fff', color: '#64748b' };
const counterOn = { fontSize: '0.8rem', fontWeight: 800, color: ACCENT, background: '#f3f2fb', border: '1px solid #dcd9f3', borderRadius: '10px', padding: '5px 10px' };
const counterOff = { ...counterOn, color: '#64748b', background: '#f8fafc', border: '1px solid #e2e8f0' };
const notice = (ok) => ({
  borderRadius: '12px', padding: '10px 14px', fontSize: '0.86rem', fontWeight: 600,
  background: ok === true ? '#ecfdf5' : ok === false ? '#fef2f2' : '#f8fafc',
  color: ok === true ? '#065f46' : ok === false ? '#b91c1c' : '#334155',
  border: `1px solid ${ok === true ? '#a7f3d0' : ok === false ? '#fecaca' : '#e2e8f0'}`
});
