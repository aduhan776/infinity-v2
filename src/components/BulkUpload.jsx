import React, { useRef, useState } from 'react';
import PoolItemSections from './PoolItemSections';
import { MAX_FOCUS_TAGS, applyDecision, checkItems, newItem, replacedMainCount, saveFocusTags, saveItems, summarise, undoDecision } from '../utils/poolImportApi';
import { SAMPLE_CHECKED_FILE, parseCheckedFile } from '../utils/questionParsers';
import { ghostBtn, linkBtn, muted, notice, off, panel, pill, primaryBtn, sectionTitle } from './poolImportStyles';

// "Upload checked file" tab: ONE JSON file with MANY chapters (chapter id,
// level, tags and answers inside), no Gemini call. Each chapter is checked and
// saved on its own, so a problem in one never blocks the others.
// Order on save: the chapter's focus tags first, then its questions (tags are
// only kept on a question if the chapter already has them). Tags are only
// added here, never removed: removing one would strip it from old questions.

const MAX_TAG_CHARS = 100; // same limit as the backend
const mergeTags = (saved, extra) => [...new Set([...(saved || []), ...extra])];

export default function BulkUpload({ chapterById, counts, mainTarget, reloadCounts, onTagsSaved, onDownload }) {
  const [chapters, setChapters] = useState([]); // { uid, id, level, focusTags, originNote, error, items, saved, failed }
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const [openUid, setOpenUid] = useState(null);
  const fileRef = useRef(null);

  const patch = (uid, change) => setChapters(prev => prev.map(c => (c.uid === uid ? { ...c, ...change } : c)));
  const mainOf = (c, map = counts) => map.get(`${c.id}:${c.level}`)?.main || 0;
  const ctxFor = (c, map) => ({
    chapterId: c.id, level: c.level, originNote: c.originNote, mainBefore: mainOf(c, map), mainTarget,
    focusTags: mergeTags(chapterById.get(c.id)?.focusTags, c.focusTags)
  });

  const recheck = async (c, items, map) => {
    try { patch(c.uid, { items: await checkItems(items, ctxFor(c, map)), failed: '' }); }
    catch (e) { patch(c.uid, { items, failed: e.message }); }
  };

  const readFile = async (file) => {
    if (!file) return;
    setMessage(null); setChapters([]); setOpenUid(null); setFileName(file.name); setBusy('Reading file…');
    try {
      const list = parseCheckedFile(await file.text(), chapterById).map((c, i) => {
        const tags = mergeTags(chapterById.get(c.id)?.focusTags, c.focusTags);
        const longTag = tags.find(t => t.length > MAX_TAG_CHARS);
        let tagError = '';
        if (!c.error && longTag) tagError = `Tag "${longTag}" has ${longTag.length} characters; at most ${MAX_TAG_CHARS} are allowed.`;
        else if (!c.error && tags.length > MAX_FOCUS_TAGS) tagError = `Would have ${tags.length} tags with the ones already saved; at most ${MAX_FOCUS_TAGS} are allowed.`;
        return { ...c, uid: `c${i}`, error: c.error || tagError, items: c.questions.map(newItem), saved: 0, failed: '' };
      });
      setChapters(list);
      for (const [i, c] of list.entries()) {
        if (c.error) continue;
        setBusy(`Checking chapter ${i + 1} of ${list.length}…`);
        await recheck(c, c.items);
      }
    } catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = ''; }
  };

  const change = async (c, items) => {
    setBusy('Checking…');
    await recheck(c, items);
    setBusy('');
  };

  const saveAll = async () => {
    setMessage(null);
    const todo = chapters.filter(c => !c.error && summarise(c.items).ok > 0);
    let saved = 0, reserve = 0, replaced = 0, done = 0;
    const failed = [];
    for (const [i, c] of todo.entries()) {
      setBusy(`Saving chapter ${i + 1} of ${todo.length}…`);
      const ctx = ctxFor(c);
      try {
        const current = chapterById.get(c.id)?.focusTags || [];
        if (ctx.focusTags.length > current.length) onTagsSaved(c.id, await saveFocusTags(c.id, ctx.focusTags));
        const r = await saveItems(c.items, ctx);
        saved += r.totals.saved; reserve += r.totals.toReserve; replaced += r.totals.replaced;
        patch(c.uid, { items: r.left, saved: c.saved + r.totals.saved, failed: r.error?.message || '' });
        if (r.error) throw r.error;
        done += 1;
      } catch (e) {
        patch(c.uid, { failed: e.message });
        failed.push(chapterById.get(c.id)?.subtopic || c.name);
      }
    }
    await reloadCounts().catch(() => {});
    setBusy('');
    setMessage({
      ok: failed.length === 0,
      text: `Saved ${saved} question(s) in ${done} chapter(s).${reserve ? ` ${reserve} went to reserve.` : ''}${replaced ? ` ${replaced} old one(s) replaced.` : ''}${failed.length ? ` Not finished: ${failed.join(', ')}. Press Save again; nothing is saved twice.` : ''}`
    });
  };

  const totals = chapters.filter(c => !c.error).reduce((t, c) => {
    const s = summarise(c.items);
    return { ok: t.ok + s.ok, decide: t.decide + s.decide, skip: t.skip + s.skip, error: t.error + s.error, chapters: t.chapters + (s.ok ? 1 : 0) };
  }, { ok: 0, decide: 0, skip: 0, error: 0, chapters: 0 });
  const badChapters = chapters.filter(c => c.error).length;

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div style={panel}>
        <b style={sectionTitle}>Upload checked file</b>
        <p style={{ ...muted, marginBottom: '10px' }}>One JSON file with many chapters. Chapter, level, tags and answers are inside the file, so there is nothing to pick.</p>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept=".json,application/json" aria-label="Checked JSON file" disabled={!!busy || !chapterById.size} onChange={e => readFile(e.target.files?.[0])} />
          <button type="button" style={{ ...linkBtn, fontSize: '0.82rem' }} onClick={() => onDownload('checked-file-sample.json', SAMPLE_CHECKED_FILE, 'application/json')}>Sample file</button>
        </div>
      </div>

      {busy && <div style={notice(null)} role="status">{busy}</div>}
      {message && <div style={notice(message.ok)} role="status">{message.text}</div>}

      {chapters.length > 0 && (
        <div style={panel}>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '12px' }}>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <b style={{ color: '#0f172a', overflowWrap: 'anywhere' }}>{fileName}</b>
              <p style={muted}>
                {chapters.length} chapter(s) · {totals.ok} ready
                {totals.decide ? ` · ${totals.decide} need your decision` : ''}
                {totals.skip ? ` · ${totals.skip} skipped` : ''}
                {totals.error ? ` · ${totals.error} with a problem` : ''}
                {badChapters ? ` · ${badChapters} chapter(s) not usable` : ''}
              </p>
            </div>
            <button type="button" style={{ ...ghostBtn, ...off(busy) }} disabled={!!busy} onClick={() => { setChapters([]); setMessage(null); setFileName(''); }}>Clear</button>
            <button type="button" style={{ ...primaryBtn, ...off(busy || !totals.ok) }} disabled={!!busy || !totals.ok} onClick={saveAll}>
              Save {totals.ok} in {totals.chapters} chapter(s)
            </button>
          </div>

          <div style={{ display: 'grid', gap: '10px' }}>
            {chapters.map(c => {
              const info = chapterById.get(c.id);
              const s = summarise(c.items);
              const before = mainOf(c);
              const afterSave = Math.min(mainTarget, before - replacedMainCount(c.items, c.level) + s.ok);
              const isOpen = openUid === c.uid;
              const finished = c.saved > 0 && !s.ok && !s.decide && !s.error && !s.unchecked;
              return (
                <div key={c.uid} style={{ ...row, borderColor: c.error || c.failed ? '#fca5a5' : s.decide ? '#fcd34d' : '#e2e8f0' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <b style={{ color: '#0f172a' }}>{info ? info.subtopic : c.name || 'Unknown chapter'}</b>
                      <p style={muted}>{info ? `${info.subject} · ` : ''}ID {c.id || '?'} · Level {c.level || '?'} · {c.questions.length} in file</p>
                    </div>
                    {c.saved > 0 && <span style={pill('green')}>{c.saved} saved</span>}
                    {!c.error && s.ok > 0 && <span style={pill('blue')}>{s.ok} ready</span>}
                    {s.decide > 0 && <span style={pill('amber')}>{s.decide} to decide</span>}
                    {s.skip > 0 && <span style={pill('grey')}>{s.skip} skipped</span>}
                    {s.error > 0 && <span style={pill('red')}>{s.error} problem</span>}
                    {!c.error && c.items.length > 0 && <button type="button" style={ghostBtn} aria-expanded={isOpen} onClick={() => setOpenUid(isOpen ? null : c.uid)}>{isOpen ? 'Close' : s.decide ? 'Decide' : 'View'}</button>}
                  </div>
                  {c.error
                    ? <div style={{ ...notice(false), marginTop: '8px' }}>{c.error}</div>
                    : (
                      <p style={{ ...muted, marginTop: '6px', color: !finished && s.ok && afterSave < mainTarget ? '#92400e' : muted.color }}>
                        Main {before}/{mainTarget}{s.ok ? ` → ${afterSave}/${mainTarget} after saving` : ''}
                      </p>
                    )}
                  {c.failed && (
                    <div style={{ ...notice(false), marginTop: '8px', display: 'flex', gap: '10px', alignItems: 'center' }}>
                      <span style={{ flex: 1 }}>{c.failed}</span>
                      <button type="button" style={{ ...ghostBtn, ...off(busy) }} disabled={!!busy} onClick={() => change(c, c.items)}>Re-check</button>
                    </div>
                  )}
                  {isOpen && (
                    <div style={{ marginTop: '12px' }}>
                      <PoolItemSections items={c.items} focusTags={mergeTags(info?.focusTags, c.focusTags)} busy={!!busy}
                        onDecide={(uid, m, choice) => change(c, applyDecision(c.items, uid, m, choice))}
                        onUndo={(uid) => change(c, undoDecision(c.items, uid))}
                        onEdit={(uid, q) => change(c, c.items.map(it => (it.uid === uid ? { ...it, q, decisions: {}, check: null } : it)))}
                        onRemove={(uid) => change(c, c.items.filter(it => it.uid !== uid))} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

const row = { border: '1.5px solid #e2e8f0', borderRadius: '14px', padding: '12px 14px' };
