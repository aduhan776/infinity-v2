import { useEffect, useRef, useState } from 'react';
import FilterChips from './FilterChips';
import Icon from './Icon';
import LatexText from './LatexText';
import { OptionContent, QuestionFigure } from './QuestionFigure';
import QuestionPalette from './QuestionPalette';
import { ReportButton } from './ReportQuestion';
import SwipePager from './SwipePager';
import useBackClose from '../hooks/useBackClose';
import { hasOnlyFigures } from '../utils/figures';
import { PELLET_COLORS } from '../utils/pelletColors';
import { correctOptionOf } from '../utils/resultStats';
import { canRetry, clockTime, filterLabel, resultOf } from '../utils/solutionFilters';

// --- 💡 SOLUTIONS: ONE QUESTION ---
// Looks like the test screen (pages/TestPortal.jsx): same text sizes, options,
// palette and bottom buttons, with the answers marked and the explanation below.
//   shown      the questions of the filter; Previous / Next, the swipe, the strip
//              (phone) and the palette stay inside it. Numbers are those of the paper.
//   stats      { "<place>": { avgSeconds, rightShare } } of the first attempts
// Reattempt Mode is practice only: it hides answer and explanation until an
// option is chosen. Nothing is saved and no marks change.
export default function SolutionScreen({
  title, questions, answers, uploads, times, kinds, stats, sections, sectionKey,
  shown, filters, filter, onFilter, current, onOpen, onClose,
  canSave, isSaved, onSave, isReported, onReport, onViewFile, fileLoading, isMobile
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [retry, setRetry] = useState(false);
  const [tries, setTries] = useState({});
  const closeMenu = () => setMenuOpen(false);
  useBackClose(menuOpen && isMobile, closeMenu);

  const place = shown.indexOf(current);
  const q = questions[current];
  const isHidden = (i) => retry && canRetry(questions[i]) && tries[i] === undefined;

  const switchRetry = () => { setRetry(!retry); setTries({}); };
  const choose = (i, option) => setTries(prev => (prev[i] === undefined ? { ...prev, [i]: option } : prev));

  const sectionName = sections.find(s => s.key === sectionKey(current))?.name || '';
  const groups = (sections.length ? sections : [{ key: '', name: '' }]).map(sec => {
    const items = shown.filter(i => !sections.length || sectionKey(i) === sec.key).map(i => ({ index: i, state: kinds[i] }));
    return { key: sec.key, name: sec.name, items, count: filter === 'all' ? `${sec.correct}/${sec.total}` : items.length };
  }).filter(g => g.items.length);
  const openSection = (key) => { const first = groups.find(g => g.key === key)?.items[0]; if (first) onOpen(first.index); };

  const filterTag = filter !== 'all' && (
    <button type="button" onClick={() => onFilter('all')} aria-label={`Showing ${filterLabel(filter)}, ${place + 1} of ${shown.length}. Show all questions`} style={tag}>
      {filterLabel(filter)} {place + 1}/{shown.length} <Icon name="close" size={13} />
    </button>
  );

  let pill = resultOf(q, kinds[current]);
  if (isHidden(current)) pill = { text: 'Choose an option', marks: '', color: '#4338ca', background: '#eef2ff' };
  else if (retry && canRetry(q)) {
    const right = tries[current] === correctOptionOf(q);
    pill = { ...resultOf(q, right ? 'correct' : 'incorrect'), text: `Practice: ${right ? 'correct' : 'incorrect'}`, marks: '' };
  }

  const renderSolution = (i) => (
    <Solution q={questions[i]} answer={answers[i]} files={uploads[i]} seconds={times[i]} stat={stats[i]} kind={kinds[i]} isMobile={isMobile}
      isRetry={retry && canRetry(questions[i])} tried={tries[i]} onChoose={option => choose(i, option)} onViewFile={onViewFile} fileLoading={fileLoading} />
  );

  const palette = (columns, background, afterPick) => (
    <>
      <FilterChips small filters={filters} active={filter} onChange={onFilter} style={{ display: 'grid', gridTemplateColumns: '1fr 1.25fr', gap: '7px', padding: '11px 14px', borderBottom: '1px solid #e2e8f0', flexShrink: 0 }} />
      <QuestionPalette ring groups={groups} currentIndex={current} columns={columns} background={background}
        onPick={i => { onOpen(i); afterPick?.(); }} onPickSection={key => { openSection(key); afterPick?.(); }} />
    </>
  );

  return (
    <div className="solutionScreen" role="dialog" aria-label={`Solution of question ${current + 1}`} style={screen}>
      <style>{'.solutionScreen button { font-family: inherit; } .solutionStrip::-webkit-scrollbar { display: none; }'}</style>

      <header style={{ ...header, padding: isMobile ? '0 15px 0 6px' : '0 24px 0 14px' }}>
        <button type="button" onClick={onClose} aria-label="Back to the list" style={iconButton}><Icon name="back" size={22} /></button>
        <div style={{ flex: 1, minWidth: 0, display: isMobile ? 'block' : 'flex', alignItems: 'center', gap: '10px' }}>
          <div title={title} style={{ ...oneLine, fontWeight: 800, color: '#1e293b', fontSize: isMobile ? '0.98rem' : '1.05rem', lineHeight: 1.35 }}>{title}</div>
          {sectionName && <div style={isMobile ? { ...oneLine, fontSize: '0.72rem', fontWeight: 600, color: '#64748b', lineHeight: 1.35 } : { ...oneLine, ...sectionChip }}>{sectionName}</div>}
        </div>
        {isMobile && <button type="button" onClick={() => setMenuOpen(true)} aria-label="All questions" style={{ ...iconButton, width: '38px', height: '38px', border: '1px solid #e2e8f0', borderRadius: '8px' }}><Icon name="menu" /></button>}
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {isMobile && <NumberStrip shown={shown} kinds={kinds} current={current} onOpen={onOpen} before={filterTag} />}

          <div style={{ ...infoRow, ...(isMobile ? { gap: '10px', padding: '7px 16px', fontSize: '0.8rem' } : {}) }}>
            <span>{isMobile ? 'Q. ' : 'Question '}<span style={{ color: '#6366f1' }}>{current + 1}</span>{isMobile ? '/' : ' of '}{questions.length}</span>
            <span role="status" style={{ ...oneLine, color: pill.color, background: pill.background, borderRadius: '7px', padding: '4px 10px' }}>{pill.text} {pill.marks}</span>
            {!isMobile && filterTag}
            <span style={{ flex: 1 }} />
            {canSave(current) && (
              <button type="button" onClick={() => onSave(current)} disabled={isSaved(current)} aria-label={isSaved(current) ? 'Saved to your Library' : 'Save to your Library'}
                style={{ ...smallButton, ...(isMobile ? { width: '34px', padding: 0, justifyContent: 'center' } : {}), ...(isSaved(current) ? { color: '#4f46e5', borderColor: '#c7d2fe', background: '#eef2ff', cursor: 'default' } : {}) }}>
                <Icon name="bookmark" size={15} filled={isSaved(current)} />{!isMobile && (isSaved(current) ? 'Saved' : 'Save')}
              </button>
            )}
            <ReportButton compact={isMobile} reported={isReported(current)} onClick={() => onReport(current, !isHidden(current))} />
          </div>

          {isMobile
            ? <SwipePager index={place} count={shown.length} keyOf={p => String(shown[p])} renderPage={p => renderSolution(shown[p])} onChange={p => onOpen(shown[p])} />
            : <div key={current} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>{renderSolution(current)}</div>}

          <div style={{ ...bottomBar, ...(isMobile ? { gap: '8px', padding: '10px 12px' } : {}) }}>
            <button type="button" onClick={() => onOpen(shown[place - 1])} disabled={place <= 0} aria-label="Previous question"
              style={{ ...barButton, ...(isMobile ? { width: '44px', padding: 0, flexShrink: 0, borderColor: '#e2e8f0', color: '#475569' } : {}), ...(place <= 0 ? off : {}) }}>
              <Icon name="back" size={isMobile ? 18 : 16} />{!isMobile && 'Previous'}
            </button>
            <button type="button" role="switch" aria-checked={retry} onClick={switchRetry}
              style={{ ...barButton, gap: '9px', ...(isMobile ? { flex: 1.25, padding: '0 8px' } : {}), ...(retry ? { background: '#eef2ff', color: '#4338ca' } : { borderColor: '#cbd5e1', color: '#475569' }) }}>
              {isMobile ? 'Reattempt' : 'Reattempt Mode'}
              <span aria-hidden="true" style={{ ...track, background: retry ? '#6366f1' : '#cbd5e1' }}><span style={{ ...knob, transform: retry ? 'translateX(14px)' : 'none' }} /></span>
            </button>
            {!isMobile && <span style={{ flex: 1 }} />}
            <button type="button" onClick={() => onOpen(shown[place + 1])} disabled={place >= shown.length - 1}
              style={{ ...barButton, background: '#6366f1', color: '#fff', ...(isMobile ? { flex: 1.3 } : { padding: '0 30px' }), ...(place >= shown.length - 1 ? off : {}) }}>
              Next <Icon name="next" size={16} />
            </button>
          </div>
        </div>

        {!isMobile && (
          <aside style={side}>
            <div style={sideHead}>Questions</div>
            {palette(5, '#f8fafc')}
          </aside>
        )}
      </div>

      {isMobile && menuOpen && (
        <>
          <div onClick={closeMenu} style={{ position: 'absolute', inset: 0, background: 'rgba(15, 23, 42, 0.5)', zIndex: 5 }} />
          <div style={menu}>
            <div style={{ ...sideHead, padding: '14px 10px 14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              Questions
              <button type="button" onClick={closeMenu} aria-label="Close" style={{ ...iconButton, width: '34px', height: '34px', color: '#64748b' }}><Icon name="close" size={20} /></button>
            </div>
            {palette(6, '#fff', closeMenu)}
          </div>
        </>
      )}
    </div>
  );
}

// Phones: the numbers of the filter in one line, the open one in the middle.
function NumberStrip({ shown, kinds, current, onOpen, before }) {
  const listRef = useRef(null);
  const openRef = useRef(null);
  const firstRef = useRef(true);
  useEffect(() => {
    const list = listRef.current;
    const open = openRef.current;
    if (!list || !open) return;
    list.scrollTo({ left: open.offsetLeft - (list.clientWidth - open.offsetWidth) / 2, behavior: firstRef.current ? 'auto' : 'smooth' });
    firstRef.current = false;
  }, [current, shown.length]);
  return (
    <div style={{ display: 'flex', alignItems: 'center', height: '50px', flexShrink: 0, borderBottom: '1px solid #e2e8f0', background: '#f8fafc', paddingLeft: before ? '12px' : 0 }}>
      {before}
      <div ref={listRef} className="solutionStrip" style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex', gap: '9px', overflowX: 'auto', scrollbarWidth: 'none', padding: '8px 14px' }}>
        {shown.map(i => (
          <button key={i} ref={i === current ? openRef : null} type="button" onClick={() => onOpen(i)} aria-label={`Question ${i + 1}`} aria-current={i === current || undefined}
            style={{ ...stripNumber, ...PELLET_COLORS[kinds[i]], ...(i === current ? { outline: '2.5px solid #1e293b', outlineOffset: '1.5px' } : {}) }}>
            {i + 1}
          </button>
        ))}
      </div>
    </div>
  );
}

function Solution({ q, answer, files, seconds, stat, kind, isMobile, isRetry, tried, onChoose, onViewFile, fileLoading }) {
  const isWritten = q.type === 'Subjective';
  const hidden = isRetry && tried === undefined;
  const right = correctOptionOf(q);
  const given = answer === undefined || answer === null || answer === '' ? null : parseInt(answer);
  const mine = isRetry ? tried ?? null : given;
  const options = q.options || [];

  const tiles = [
    { icon: 'clock', value: clockTime(seconds), label: 'Your time' },
    stat?.avgSeconds != null && { icon: 'people', value: clockTime(stat.avgSeconds), label: 'Average time' },
    stat?.rightShare != null && { icon: 'check', value: `${stat.rightShare}%`, label: 'Got it right' }
  ].filter(Boolean);

  return (
    <div style={{ padding: isMobile ? '14px 16px 24px' : '22px 32px 28px', maxWidth: '900px', boxSizing: 'border-box' }}>
      <div style={{ fontSize: isMobile ? '1.05rem' : '1.125rem', lineHeight: 1.5, fontWeight: 500, color: '#1e293b', marginBottom: isMobile ? '16px' : '20px' }}><LatexText text={q.question} compactSpacing="half" /></div>
      <QuestionFigure image={q.image} style={{ margin: isMobile ? '-4px 0 16px' : '-6px 0 20px' }} />

      {isWritten
        ? <WrittenAnswer answer={answer} files={files} onViewFile={onViewFile} fileLoading={fileLoading} />
        : (
          <div style={{ display: 'grid', gap: '9px', gridTemplateColumns: hasOnlyFigures(options) ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)' }}>
            {options.map((option, k) => {
              const isRight = !hidden && k === right;
              const isMine = !hidden && k === mine;
              const isWrong = isMine && right !== null && !isRight;
              const color = isRight ? '#22c55e' : isWrong ? '#ef4444' : isMine ? '#6366f1' : null;
              const note = isMine ? 'Your answer' : isRight ? 'Correct answer' : '';
              const letter = String.fromCharCode(65 + k);
              return (
                <div key={k} role={hidden ? 'button' : undefined} tabIndex={hidden ? 0 : undefined} onClick={hidden ? () => onChoose(k) : undefined}
                  onKeyDown={hidden ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChoose(k); } } : undefined}
                  style={{ ...optionCard, padding: isMobile ? '10px 12px' : '10px 14px', border: color ? `2px solid ${color}` : '1px solid #e2e8f0', background: isRight ? '#f0fdf4' : isWrong ? '#fef2f2' : isMine ? '#f5f7ff' : '#fff', cursor: hidden ? 'pointer' : 'default' }}>
                  <span style={{ ...optionLetter, background: color || '#f1f5f9', color: color ? '#fff' : '#1e293b' }}>{isRight ? <Icon name="check" size={17} /> : isWrong ? <Icon name="close" size={16} /> : letter}</span>
                  <span style={{ flex: '1 1 120px', minWidth: 0 }}><OptionContent value={option} label={letter} compactSpacing="half" /></span>
                  {note && <span style={{ fontSize: '0.76rem', fontWeight: 800, whiteSpace: 'nowrap', marginLeft: 'auto', color: isRight ? '#15803d' : isWrong ? '#b91c1c' : '#4338ca' }}>{note}</span>}
                </div>
              );
            })}
          </div>
        )}

      {hidden ? (
        <div style={hint}>Reattempt Mode is on. Choose an option to see the answer and the explanation. Your marks do not change.</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: '10px', margin: '16px 0' }}>
            {tiles.map(t => (
              <div key={t.label} style={{ ...tile, ...(isMobile && tiles.length > 2 ? { flexDirection: 'column', gap: '3px', textAlign: 'center', padding: '10px 4px' } : {}) }}>
                <span style={{ color: '#6366f1' }}><Icon name={t.icon} size={20} /></span>
                <span>
                  <span style={{ display: 'block', fontWeight: 800, color: '#1e293b', lineHeight: 1.3, fontVariantNumeric: 'tabular-nums' }}>{t.value}</span>
                  <span style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: '#64748b' }}>{t.label}</span>
                </span>
              </div>
            ))}
          </div>
          {kind === 'unmarked' && <p style={{ ...hint, margin: '0 0 16px' }}>This question has no answer key, so it was left out of your marks.</p>}
          {isWritten ? <WrittenFeedback q={q} isMobile={isMobile} /> : <Panel icon="bulb" title="Explanation" isMobile={isMobile}><LatexText text={q.explanation || 'No explanation available.'} compactSpacing="half" /></Panel>}
        </>
      )}
    </div>
  );
}

const Panel = ({ icon, title, isMobile, children }) => (
  <div style={{ ...panel, padding: isMobile ? '14px' : '16px 18px', fontSize: isMobile ? '1rem' : '1.05rem' }}>
    <h3 style={panelTitle}><Icon name={icon} size={19} /> {title}</h3>
    {children}
  </div>
);

function WrittenAnswer({ answer, files, onViewFile, fileLoading }) {
  const text = String(answer ?? '').trim();
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
      <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#64748b', marginBottom: '6px' }}>Your answer</div>
      {text && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.5, color: '#1e293b' }}>{text}</div>}
      {files?.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: text ? '12px' : 0 }}>
          {files.map((file, i) => (file.path
            ? <button key={i} type="button" onClick={() => onViewFile(file.path)} disabled={fileLoading === file.path} style={smallButton}><Icon name="image" size={16} />{fileLoading === file.path ? 'Opening...' : files.length > 1 ? `View photo ${i + 1}` : 'View photo'}</button>
            : <span key={i} style={{ ...smallButton, color: '#b91c1c', cursor: 'default' }}>Photo not available</span>))}
        </div>
      )}
      {!text && !files?.length && <div style={{ color: '#64748b' }}>You did not answer this question.</div>}
    </div>
  );
}

function WrittenFeedback({ q, isMobile }) {
  const points = Array.isArray(q.ai_evaluation?.student_points) ? q.ai_evaluation.student_points : [];
  return (
    <div style={{ display: 'grid', gap: '12px' }}>
      {points.length > 0 && (
        <Panel icon="pen" title="What you covered" isMobile={isMobile}>
          <ul style={{ margin: 0, paddingLeft: '20px', display: 'grid', gap: '6px' }}>{points.map((point, i) => <li key={i}>{point}</li>)}</ul>
        </Panel>
      )}
      {q.ai_evaluation?.scope_of_improvement && <Panel icon="bulb" title="How to improve" isMobile={isMobile}><LatexText text={q.ai_evaluation.scope_of_improvement} compactSpacing="half" /></Panel>}
      {(q.explanation || (!points.length && !q.ai_evaluation?.scope_of_improvement)) && <Panel icon="bulb" title="Explanation" isMobile={isMobile}><LatexText text={q.explanation || 'No explanation available.'} compactSpacing="half" /></Panel>}
    </div>
  );
}

const oneLine = { minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
const screen = { position: 'fixed', inset: 0, zIndex: 1000, background: '#fff', display: 'flex', flexDirection: 'column', overflow: 'hidden' };
const header = { height: '56px', flexShrink: 0, display: 'flex', alignItems: 'center', gap: '4px', borderBottom: '1px solid #e2e8f0' };
const iconButton = { width: '42px', height: '42px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', color: '#1e293b', cursor: 'pointer' };
const sectionChip = { flexShrink: 0, maxWidth: '45%', fontSize: '0.82rem', fontWeight: 800, background: '#e0e7ff', color: '#4338ca', padding: '3px 9px', borderRadius: '6px' };
const infoRow = { display: 'flex', alignItems: 'center', gap: '16px', padding: '7px 32px', minHeight: '49px', boxSizing: 'border-box', borderBottom: '1px solid #e2e8f0', flexShrink: 0, whiteSpace: 'nowrap', fontSize: '0.85rem', fontWeight: 800, color: '#1e293b' };
const tag = { display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, minHeight: '32px', padding: '0 9px 0 12px', borderRadius: '999px', border: 'none', background: '#1e293b', color: '#fff', fontWeight: 700, fontSize: '0.76rem', whiteSpace: 'nowrap', cursor: 'pointer' };
const smallButton = { height: '34px', padding: '0 12px', display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, borderRadius: '8px', borderWidth: '1px', borderStyle: 'solid', borderColor: '#e2e8f0', background: '#fff', color: '#64748b', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', boxSizing: 'border-box' };
const stripNumber = { width: '33px', height: '33px', flexShrink: 0, padding: 0, borderRadius: '9px', borderWidth: '1px', borderStyle: 'solid', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' };
const bottomBar = { display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 32px', borderTop: '1px solid #e2e8f0', background: '#fff', flexShrink: 0 };
const barButton = { height: '44px', padding: '0 18px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', whiteSpace: 'nowrap', borderRadius: '11px', borderWidth: '1px', borderStyle: 'solid', borderColor: '#6366f1', background: '#fff', color: '#6366f1', fontWeight: 800, fontSize: '0.86rem', cursor: 'pointer' };
const off = { opacity: 0.4, cursor: 'not-allowed' };
const track = { width: '34px', height: '20px', padding: '2px', boxSizing: 'border-box', borderRadius: '99px', flexShrink: 0, transition: 'background 0.15s' };
const knob = { display: 'block', width: '16px', height: '16px', borderRadius: '50%', background: '#fff', transition: 'transform 0.15s' };
const side = { width: '280px', flexShrink: 0, background: '#f8fafc', borderLeft: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column' };
const sideHead = { padding: '12px 16px', fontWeight: 800, color: '#1e293b', borderBottom: '1px solid #e2e8f0', flexShrink: 0 };
const menu = { position: 'absolute', top: 0, right: 0, bottom: 0, width: '82vw', maxWidth: '340px', background: '#fff', zIndex: 6, display: 'flex', flexDirection: 'column', boxShadow: '-10px 0 30px rgba(0, 0, 0, 0.15)' };
const optionCard = { borderRadius: '12px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', boxSizing: 'border-box', minWidth: 0 };
const optionLetter = { width: '32px', height: '32px', borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.85rem' };
const hint = { margin: '16px 0 0', padding: '13px 16px', borderRadius: '12px', border: '1px dashed #a5b4fc', background: '#f5f7ff', color: '#4338ca', fontWeight: 600, fontSize: '0.88rem', lineHeight: 1.45 };
const tile = { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '10px 14px' };
const panel = { border: '1px solid #e2e8f0', background: '#f8fafc', borderRadius: '14px', lineHeight: 1.5, color: '#334155' };
const panelTitle = { display: 'flex', alignItems: 'center', gap: '8px', margin: '0 0 8px', fontSize: '1rem', fontWeight: 800, color: '#4f46e5' };
