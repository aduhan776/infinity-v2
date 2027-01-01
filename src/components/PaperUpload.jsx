import React, { useRef, useState } from 'react';
import katex from 'katex';
import PoolQuestionCard from './PoolQuestionCard';
import { checkPaper, publishPaper } from '../utils/poolImportApi';
import { ghostBtn, linkBtn, muted, notice, off, panel, pill, primaryBtn, sectionTitle } from './poolImportStyles';

// "Upload test paper" tab: ONE JSON file = one Test Series paper, with its
// place, time, marks, pictures and answers inside. The server checks everything
// (backend: services/paperImport.js); only the formulas are checked here,
// because KaTeX is in the browser. With a single problem nothing can go live.

const SAMPLE = JSON.stringify({
  title: 'Full Mock 1',
  place: { category: 'rrb', series: 'station master 2027', section: 'full mock test' },
  time: 120, marks: 1, negative: '1/3', count: 2,
  sections: [
    { name: 'Mathematics', count: 1, questions: [{ question: 'If $x^2 = 49$ and $x > 0$, what is the value of $x$?', options: ['6', '7', '8', '9'], answer: 'B', explanation: 'The positive square root of 49 is 7.' }] },
    { name: 'Reasoning', count: 1, questions: [{ question: 'Find the next number.\n\n3, 6, 12, 24, ?', options: ['36', '42', '48', '50'], answer: 'C', explanation: 'Each number is double the one before it.' }] }
  ]
}, null, 2);

// Same split as LatexText.jsx, so exactly what the student would see is tested.
function brokenFormula(text) {
  for (const token of String(text || '').split(/(\$[^$]+\$)/g)) {
    if (token.length < 3 || !token.startsWith('$') || !token.endsWith('$')) continue;
    try { katex.renderToString(token.slice(1, -1), { throwOnError: true, strict: 'ignore' }); } catch { return token; }
  }
  return null;
}
const formulaProblems = (questions) => questions.flatMap((q, i) => [q.question, ...q.options.filter(o => !o.startsWith('<svg') && !o.startsWith('data:')), q.explanation]
  .map(brokenFormula).filter(Boolean).map(f => ({ no: i + 1, message: `This formula cannot be shown: ${f.slice(0, 80)}` })));

export default function PaperUpload({ onDownload }) {
  const [paper, setPaper] = useState(null);   // the file as it was read
  const [result, setResult] = useState(null); // answer of the check
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);
  const [asking, setAsking] = useState(false);
  const [openPart, setOpenPart] = useState(null);
  const fileRef = useRef(null);

  const clear = () => { setPaper(null); setResult(null); setFileName(''); setMessage(null); setAsking(false); setOpenPart(null); };

  const readFile = async (file) => {
    if (!file) return;
    clear(); setFileName(file.name); setBusy('Checking the paper…');
    try {
      let data;
      try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); }
      catch { throw new Error('This file is broken or incomplete (not valid JSON). Nothing was read.'); }
      if (Array.isArray(data?.chapters)) throw new Error('This file is for the question pool. Use the "Upload checked file" tab.');
      const r = await checkPaper(data);
      const problems = [...r.problems, ...formulaProblems(r.questions)].sort((a, b) => (a.no || 0) - (b.no || 0));
      setPaper(data); setResult({ ...r, problems });
    } catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = ''; }
  };

  const publish = async () => {
    setAsking(false); setMessage(null); setBusy('Publishing…');
    try {
      await publishPaper(paper);
      const where = result.place.map(f => f.name).join(' → ');
      clear();
      setMessage({ ok: true, text: `"${result.summary.title}" is live: ${where}.` });
    } catch (e) { setMessage({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  };

  const s = result?.summary;
  const issuesOf = (no) => [
    ...result.problems.filter(p => p.no === no).map(p => ({ code: 'problem', message: p.message, level: 'error' })),
    ...result.warnings.filter(w => w.no === no).map(w => ({ code: 'warning', message: w.message, level: 'warning' }))
  ];
  // The questions, section by section, each with its number in the paper.
  const numbered = (result?.questions || []).map((q, i) => ({ q, no: i + 1 }));
  const parts = !s ? [] : s.sections.length
    ? s.sections.map((sec, i) => {
      const before = s.sections.slice(0, i).reduce((n, x) => n + x.count, 0);
      return { ...sec, items: numbered.slice(before, before + sec.count) };
    })
    : [{ name: 'Questions', count: numbered.length, items: numbered }];

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div style={panel}>
        <b style={sectionTitle}>Upload test paper</b>
        <p style={{ ...muted, marginBottom: '10px' }}>One JSON file is one Test Series paper. Folder, title, time, marks, pictures and answers are inside. Nothing goes live before you press Publish.</p>
        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input ref={fileRef} type="file" accept=".json,application/json" aria-label="Test paper JSON file" disabled={!!busy} style={{ maxWidth: '100%' }} onChange={e => readFile(e.target.files?.[0])} />
          <button type="button" style={{ ...linkBtn, fontSize: '0.82rem' }} onClick={() => onDownload('test-paper-sample.json', SAMPLE, 'application/json')}>Sample file</button>
        </div>
      </div>

      {busy && <div style={notice(null)} role="status">{busy}</div>}
      {message && <div style={notice(message.ok)} role="status">{message.text}</div>}

      {result && (
        <>
          <div style={panel}>
            <b style={{ color: '#0f172a', fontSize: '1.05rem', overflowWrap: 'anywhere' }}>{s?.title || fileName}</b>
            {s && (
              <p style={{ ...muted, marginTop: '4px' }}>
                {s.count} questions · {s.minutes} minutes · {s.marks || '?'} / −{s.negative.replace(/^[+−-]/, '') || '?'} · {s.pictures} with a picture
              </p>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 10px', alignItems: 'center', marginTop: '12px' }} aria-label="Folder">
              {result.place.map((f, i) => (
                <React.Fragment key={f.level}>
                  {i > 0 && <span style={muted}>→</span>}
                  <span style={{ fontWeight: 700, color: '#0f172a', overflowWrap: 'anywhere' }}>{f.name}</span>
                  {f.isNew && <span style={pill('amber')}>new folder</span>}
                </React.Fragment>
              ))}
            </div>
            {result.place.filter(f => f.similar.length).map(f => (
              <div key={f.level} style={{ ...warnBox, marginTop: '10px' }}>“{f.name}” will be a new folder, but there is already “{f.similar.join('”, “')}”. Is it the same one?</div>
            ))}

            {result.problems.length > 0 && (
              <div style={{ ...notice(false), marginTop: '12px' }}>
                <b>{result.problems.length} problem(s). Correct the file and choose it again.</b>
                <ul style={list}>{result.problems.slice(0, 30).map((p, i) => <li key={i}>{p.no ? `Question ${p.no}: ` : ''}{p.message}</li>)}</ul>
                {result.problems.length > 30 && <span>and {result.problems.length - 30} more</span>}
              </div>
            )}
            {result.warnings.length > 0 && (
              <div style={{ ...warnBox, marginTop: '12px' }}>
                <b>Please look at this:</b>
                <ul style={list}>{result.warnings.map((w, i) => <li key={i}>{w.no ? `Question ${w.no}: ` : ''}{w.message}</li>)}</ul>
              </div>
            )}

            <div style={{ display: 'flex', gap: '10px', marginTop: '14px', flexWrap: 'wrap', alignItems: 'center' }}>
              {asking ? (
                <>
                  <span style={{ fontWeight: 700, color: '#0f172a', flex: '1 1 220px' }}>All students can see and take this paper right away. Publish it?</span>
                  <button type="button" style={primaryBtn} onClick={publish}>Yes, publish</button>
                  <button type="button" style={ghostBtn} onClick={() => setAsking(false)}>Not yet</button>
                </>
              ) : (
                <>
                  <button type="button" style={{ ...primaryBtn, ...off(busy || result.problems.length) }} disabled={!!busy || result.problems.length > 0} onClick={() => setAsking(true)}>Publish</button>
                  <button type="button" style={{ ...ghostBtn, ...off(busy) }} disabled={!!busy} onClick={clear}>Clear</button>
                </>
              )}
            </div>
          </div>

          {parts.map((part, i) => {
            const isOpen = openPart === i;
            return (
              <div key={i} style={panel}>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ color: '#0f172a', overflowWrap: 'anywhere' }}>{part.name}</b>
                    <p style={muted}>{part.count} questions{part.time ? ` · ${part.time} minutes` : ''}</p>
                  </div>
                  <button type="button" style={ghostBtn} aria-expanded={isOpen} onClick={() => setOpenPart(isOpen ? null : i)}>{isOpen ? 'Close' : 'View'}</button>
                </div>
                {isOpen && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '12px', marginTop: '14px' }}>
                    {part.items.map(({ q, no }) => <PoolQuestionCard key={no} index={no - 1} q={q} issues={issuesOf(no)} />)}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

const warnBox = { borderRadius: '12px', padding: '10px 14px', fontSize: '0.86rem', fontWeight: 600, background: '#fffbeb', color: '#92400e', border: '1px solid #fde68a' };
const list = { margin: '6px 0 0', paddingLeft: '20px', overflowWrap: 'anywhere' };
