import React, { useEffect, useState } from 'react';
import PoolQuestionCard from './PoolQuestionCard';
import ReportSummary from './ReportSummary';
import { ghostBtn, muted, notice, off, panel, pill, primaryBtn } from './poolImportStyles';

// --- 🚩 One Test Series paper on the "Reported" tab ---
// All its reported questions, most reported first. Edits stay on this page
// until "Save all" sends them together: the paper is one row in the database,
// and the marks of old attempts are corrected once instead of per question.

// Edits not saved yet: { "<test id>": { "<question number>": { version, lastReportId, question } } }
// Outside the component, so another tab or page of the app does not lose them.
const unsaved = {};
const hasUnsaved = () => Object.values(unsaved).some(edits => Object.keys(edits).length > 0);
window.addEventListener('beforeunload', (e) => { if (hasUnsaved()) e.preventDefault(); });

export default function ReportedPaper({ paper, actingKey, onAct, onSave }) {
  const [edits, setEditsState] = useState(() => unsaved[paper.testId] || {});
  const [openForms, setOpenForms] = useState([]); // question numbers with an open edit form
  const [problems, setProblems] = useState({});   // { "<question number>": message }
  const [confirm, setConfirm] = useState(null);   // { attempts } waiting for "Yes, save"
  const [saving, setSaving] = useState(false);

  const setEdit = (no, edit) => {
    setEditsState(prev => {
      const next = { ...prev };
      if (edit) next[no] = edit; else delete next[no];
      return next;
    });
    setProblems(prev => ({ ...prev, [no]: undefined }));
    setConfirm(null);
  };

  const listed = new Set(paper.questions.map(q => String(q.questionNo)));
  const ready = Object.keys(edits).filter(no => listed.has(no)); // the others were handled meanwhile
  const formOpen = openForms.some(no => listed.has(String(no)));

  useEffect(() => { unsaved[paper.testId] = edits; }, [paper.testId, edits]);

  const saveAll = async (confirmed) => {
    setSaving(true);
    setProblems({});
    const result = await onSave(paper.testId, ready.map(no => ({
      questionNo: Number(no), version: edits[no].version, lastReportId: edits[no].lastReportId, question: edits[no].question
    })), confirmed);
    setSaving(false);
    setConfirm(result?.confirm || null);
    if (result?.problems) setProblems(Object.fromEntries(result.problems.map(p => [p.questionNo, p.message])));
    if (result?.saved) {
      delete unsaved[paper.testId]; // here too: with its last question saved, this paper is off the page already
      setEditsState({});
    }
  };

  const blocked = saving || formOpen;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  return (
    <section style={{ ...panel, display: 'grid', gap: '14px' }} aria-label={paper.title}>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <b style={{ color: '#0f172a', fontSize: '1.02rem', overflowWrap: 'anywhere' }}>{paper.title}</b>
          <p style={muted}>{[paper.category, paper.series].filter(Boolean).join(' › ')}</p>
        </div>
        <span style={pill('grey')}>{plural(paper.questions.length, 'question')}</span>
        <span style={pill('red')}>{plural(paper.reports, 'report')}</span>
      </div>

      {paper.questions.map(item => {
        const edit = edits[item.questionNo];
        const problem = problems[item.questionNo];
        const acting = actingKey === item.key || saving;
        const button = (label, onClick, disabled = acting) => (
          <button type="button" style={{ ...ghostBtn, ...off(disabled) }} disabled={disabled} onClick={onClick}>{label}</button>
        );
        return (
          <div key={item.key} style={{ display: 'grid', gap: '10px', borderTop: '1px solid #e2e8f0', paddingTop: '14px' }}>
            <ReportSummary item={item}>
              {edit && <span style={pill('blue')}>Edited, not saved yet</span>}
            </ReportSummary>
            <PoolQuestionCard q={edit ? { ...item, ...edit.question } : item}
              badge={`${item.sectionName ? `${item.sectionName} · ` : ''}Question ${item.questionNo}`}
              issues={problem ? [{ code: 'problem', message: problem, level: 'error' }] : []}
              saveLabel="Keep this change"
              onEditing={(open) => setOpenForms(prev => (open ? [...prev, item.questionNo] : prev.filter(n => n !== item.questionNo)))}
              onSave={item.version && item.type === 'Objective' && !saving
                ? (q) => setEdit(item.questionNo, {
                  version: edit?.version || item.version, lastReportId: item.lastReportId,
                  question: { question: q.question, image: q.image, options: q.options, correctOptionIndex: q.correctOptionIndex, explanation: q.explanation }
                })
                : undefined}
              actions={edit
                ? button('Undo change', () => setEdit(item.questionNo, null))
                : <>{button('Done', () => onAct(item, 'done'))}{button('Ignore', () => onAct(item, 'ignore'))}</>} />
          </div>
        );
      })}

      {(ready.length > 0 || formOpen) && (
        <div style={saveBar}>
          {confirm ? (
            <>
              <span style={{ ...notice(null), flex: '1 1 240px' }}>
                A right answer has changed. {plural(confirm.attempts, 'old attempt')} will get new marks, and the ranking changes with them.
              </span>
              <button type="button" style={{ ...primaryBtn, ...off(blocked) }} disabled={blocked} onClick={() => saveAll(true)}>{saving ? 'Saving…' : 'Yes, save'}</button>
              <button type="button" style={{ ...ghostBtn, ...off(saving) }} disabled={saving} onClick={() => setConfirm(null)}>Cancel</button>
            </>
          ) : (
            <>
              <button type="button" style={{ ...primaryBtn, ...off(blocked || !ready.length) }} disabled={blocked || !ready.length} onClick={() => saveAll(false)}>
                {saving ? 'Saving…' : `Save all (${ready.length})`}
              </button>
              <span style={muted}>{formOpen ? 'Finish the open edit first.' : 'Nothing is changed for students until you save.'}</span>
            </>
          )}
        </div>
      )}
    </section>
  );
}

const saveBar = { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', position: 'sticky', bottom: '8px', background: '#fff', border: '1px solid #dcd9f3', borderRadius: '12px', padding: '10px 12px', boxShadow: '0 4px 14px rgba(15,23,42,0.10)' };
