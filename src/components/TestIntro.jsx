import { useState } from 'react';
import Icon from './Icon';
import { PELLET_COLORS } from '../utils/pelletColors';

// --- 🚦 THE PAGE BEFORE A TEST ---
// Shown by TestPortal before the clock runs: every time a test is started or a
// paused one is continued, but not after a reload in the middle of a test.
//   info:    paperInfo() from utils/paperInfo.js
//   resume:  null for a new test, otherwise
//            { questionNo, clock, answered, marked, sectionIndex }
//   note:    line about this paper, e.g. questions that are missing (AI Labs)
export default function TestIntro({ title, minutes, info, isSectionalTimed, countsForRank, resume, note, isMobile, onStart, onBack }) {
  const [helpOpen, setHelpOpen] = useState(!resume);
  const hasSections = info.sections.length > 0;

  const tiles = resume
    ? [['clock', resume.clock, isSectionalTimed ? 'Section time left' : 'Time left'], ['check', `${resume.answered}/${info.count}`, 'Answered'], ['bookmark', resume.marked, 'Marked']]
    : [['list', info.count, 'Questions'], ['clock', minutes, 'Minutes'], ['star', info.totalMarks, 'Marks']];

  const rules = [
    resume ? 'The clock goes on when you press Continue Test.' : 'The clock starts when you press Start Test.',
    isSectionalTimed ? 'Each section has its own time. When it is over, the next section starts.' : 'When the time is over, the test is submitted by itself.',
    isSectionalTimed && 'A submitted section cannot be opened again.',
    !info.marks && 'The marks are shown with every question.',
    info.hasMcq && 'To remove an answer, tap the same option again.',
    'You can pause the test and finish it later from your Library.',
    info.hasWritten && 'Photos of written answers are not kept when you pause.',
    countsForRank && 'Only your first attempt counts for the rank.'
  ].filter(Boolean);

  const marking = info.marks && (
    <div style={{ ...card, ...markingRow, padding: isMobile ? '12px 14px' : '11px 0', ...(isMobile ? { display: 'flex', justifyContent: 'space-between' } : {}) }}>
      {info.marks.written
        ? <span style={{ gridColumn: '1 / -1' }}>Every answer: up to <b style={{ color: '#16a34a' }}>{info.marks.plus.slice(1)}</b> marks</span>
        : <>
          <span>Correct <b style={{ color: '#16a34a' }}>{info.marks.plus}</b></span>
          <span>Wrong <b style={{ color: info.marks.minus ? '#dc2626' : '#1e293b' }}>{info.marks.minus || '0'}</b></span>
          <span>Not answered <b style={{ color: '#1e293b' }}>0</b></span>
        </>}
    </div>
  );

  const sections = hasSections && (
    <div style={isMobile ? undefined : { height: '100%', display: 'flex', flexDirection: 'column' }}>
      <h2 style={heading}>Sections</h2>
      <div style={isMobile ? card : { flex: 1, display: 'grid', gridAutoRows: 'minmax(38px, 1fr)' }}>
        {info.sections.map((sec, i) => {
          const done = isSectionalTimed && !!resume && i < resume.sectionIndex;
          const now = isSectionalTimed && !!resume && i === resume.sectionIndex;
          return (
            <div key={i} style={{ ...sectionRow, padding: isMobile ? '11px 14px' : '6px 0', borderTop: i ? '1px solid #f1f5f9' : 'none', fontWeight: now ? 800 : 600, color: done ? '#64748b' : now ? '#4f46e5' : '#1e293b' }}>
              <span style={{ flex: 1, minWidth: 0 }}>{sec.name}</span>
              {done && <span style={{ color: '#16a34a' }}><Icon name="check" size={16} /></span>}
              <span style={{ color: '#64748b', fontWeight: 600, fontSize: '0.8rem', textAlign: 'right' }}>
                {sec.count} Qs{isSectionalTimed ? ` · ${sec.time} min` : ''}
                {!info.marks && sec.marks && <> · <span style={{ color: '#16a34a' }}>{sec.marks.plus}</span>{sec.marks.minus && <span style={{ color: '#dc2626' }}> {sec.marks.minus}</span>}</>}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );

  const colours = (
    <div>
      <h2 style={heading}>Question colours</h2>
      <div style={{ display: 'grid', gap: '9px' }}>
        {COLOURS.map(([state, text], i) => (
          <div key={state} style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '0.86rem', fontWeight: 500, color: '#334155' }}>
            <span style={{ ...sample, ...PELLET_COLORS[state] }}>{i + 1}</span>{text}
          </div>
        ))}
      </div>
    </div>
  );

  const twoColumns = !isMobile && hasSections;
  const instructions = (
    <div>
      <h2 style={heading}>Instructions</h2>
      <ol style={{ ...ruleList, ...(twoColumns ? { gridTemplateColumns: '1fr 1fr', gridAutoFlow: 'column', gridTemplateRows: `repeat(${Math.ceil(rules.length / 2)}, auto)`, columnGap: '56px' } : {}) }}>
        {rules.map(rule => <li key={rule}>{rule}</li>)}
      </ol>
    </div>
  );

  return (
    <div className="portalContainer" style={page}>
      <style>{'.portalContainer button { font-family: inherit; }'}</style>
      <header style={{ ...header, padding: isMobile ? '0 10px' : '0 20px' }}>
        <button type="button" onClick={onBack} aria-label="Back" style={backButton}><Icon name="back" size={22} /></button>
        <h1 title={title} style={titleText}>{title}</h1>
      </header>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <div style={{ maxWidth: '940px', margin: '0 auto', padding: isMobile ? '16px' : '20px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: isMobile ? '20px' : '16px' }}>
          {resume && (
            <div>
              <div style={{ fontSize: '1.2rem', fontWeight: 800, color: '#1e293b' }}>Continue from Question {resume.questionNo}</div>
              <div style={{ fontSize: '0.86rem', color: '#64748b', fontWeight: 600 }}>{info.sections[resume.sectionIndex]?.name || 'Your answers are saved.'}</div>
            </div>
          )}
          {note && <div data-testid="summary-note" style={noteBox}><Icon name="info" size={18} /><span>{note}</span></div>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '10px' }}>
            {tiles.map(([icon, value, label]) => (
              <div key={label} style={{ ...card, padding: isMobile ? '12px 4px' : '9px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
                <span style={{ color: '#6366f1' }}><Icon name={icon} /></span>
                <span style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1e293b', lineHeight: 1.4, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
                <span style={{ fontSize: '0.74rem', color: '#64748b', fontWeight: 600 }}>{label}</span>
              </div>
            ))}
          </div>

          {isMobile ? (
            <>
              {!resume && marking}
              {sections}
              {resume && (
                <button type="button" onClick={() => setHelpOpen(!helpOpen)} aria-expanded={helpOpen} style={{ ...card, ...helpToggle }}>
                  Colours and instructions <Icon name={helpOpen ? 'up' : 'down'} />
                </button>
              )}
              {helpOpen && <>{colours}{instructions}</>}
            </>
          ) : (
            <>
              {marking}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px' }}>
                <div style={panel}>{hasSections ? sections : colours}</div>
                <div style={panel}>{hasSections ? colours : instructions}</div>
              </div>
              {hasSections && <div style={panel}>{instructions}</div>}
            </>
          )}
        </div>
      </div>

      <div style={footer}>
        <button type="button" onClick={onStart} style={{ ...startButton, maxWidth: isMobile ? 'none' : '340px' }}>{resume ? 'Continue Test' : 'Start Test'}</button>
      </div>
    </div>
  );
}

const COLOURS = [
  ['current', 'Question you are on'],
  ['answered', 'Answered'],
  ['empty', 'Not answered'],
  ['marked', 'Marked for review, no answer'],
  ['answeredMarked', 'Answered and marked. It will be checked']
];

// fixed: the app's own margins around a page must not push the button off the screen
const page = { position: 'fixed', inset: 0, zIndex: 40, display: 'flex', flexDirection: 'column', background: '#f8fafc', overflow: 'hidden' };
const header = { height: '54px', flexShrink: 0, background: '#fff', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '4px' };
const backButton = { width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', color: '#1e293b', cursor: 'pointer', flexShrink: 0 };
const titleText = { margin: 0, fontSize: '1rem', fontWeight: 800, color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const card = { border: '1px solid #e2e8f0', borderRadius: '14px', background: '#fff' };
const panel = { ...card, padding: '16px 20px' };
const heading = { margin: '0 0 10px', fontSize: '0.9rem', fontWeight: 800, color: '#1e293b' };
const markingRow = { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', textAlign: 'center', fontSize: '0.84rem', fontWeight: 600, color: '#475569' };
const sectionRow = { display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.86rem', lineHeight: 1.4 };
const sample = { width: '32px', height: '32px', flexShrink: 0, borderRadius: '8px', borderWidth: '1px', borderStyle: 'solid', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.78rem' };
const ruleList = { margin: 0, paddingLeft: '20px', display: 'grid', rowGap: '8px', fontSize: '0.86rem', lineHeight: 1.45, color: '#334155' };
const noteBox = { display: 'flex', gap: '10px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', padding: '11px 14px', fontSize: '0.84rem', lineHeight: 1.45, fontWeight: 600, color: '#92400e' };
const helpToggle = { width: '100%', padding: '13px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700, fontSize: '0.86rem', color: '#475569', cursor: 'pointer' };
const footer = { flexShrink: 0, background: '#fff', borderTop: '1px solid #e2e8f0', padding: '12px 16px', display: 'flex', justifyContent: 'center' };
const startButton = { width: '100%', height: '48px', border: 'none', borderRadius: '12px', background: '#6366f1', color: '#fff', fontWeight: 800, fontSize: '1rem', cursor: 'pointer' };
