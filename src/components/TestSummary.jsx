import React, { useEffect, useRef } from 'react';
import { LIQUID, drawBar, drawRing, startLiquid } from '../utils/liquid';
import { showMarks } from '../utils/resultStats';

// 📊 TEST ANALYSIS — the boxes of the first tab of the analysis page.

const INK = { correct: '#15803D', incorrect: '#DC2626', written: '#2563EB', unattempted: '#64748B' };

function Liquid({ count, shape, label, style }) {
  const ref = useRef(null);
  const { correct, incorrect, unattempted } = count;
  const written = count.written + count.unmarked;
  useEffect(() => {
    const parts = [
      { value: correct, colors: LIQUID.correct },
      { value: incorrect, colors: LIQUID.incorrect },
      { value: written, colors: LIQUID.written },
      { value: unattempted, colors: LIQUID.unattempted }
    ].filter(p => p.value > 0);
    return startLiquid(ref.current, (canvas, state) => (shape === 'ring' ? drawRing : drawBar)(canvas, parts, state));
  }, [correct, incorrect, written, unattempted, shape]);
  return <canvas ref={ref} role="img" aria-label={label} style={style} />;
}

// What the blue part is called, '' when there is none.
const blueName = (count) => (count.written ? 'Written' : count.unmarked ? 'Not marked' : '');
const inWords = (count) => [
  `${count.correct} correct`, `${count.incorrect} incorrect`,
  blueName(count) && `${count.written + count.unmarked} ${blueName(count).toLowerCase()}`, `${count.unattempted} unattempted`
].filter(Boolean).join(', ');

const Line = ({ name, value, color, style }) => (
  <span style={style}>{name}: <b style={{ fontWeight: 700, color }}>{value}</b></span>
);

const TrophyIcon = () => (
  <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true" fill="none" stroke="#4F46E5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect width="34" height="34" rx="9" fill="#EEF0FF" stroke="none" />
    <path d="M12 8h10v7a5 5 0 0 1-10 0z" fill="#C7CCFF" />
    <path d="M12 10H8.5v1.5a4 4 0 0 0 3.8 4M22 10h3.5v1.5a4 4 0 0 1-3.8 4M17 20v4M12.5 26h9M14.5 24h5" />
  </svg>
);

const FlagIcon = () => (
  <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true" fill="none" stroke="#B45309" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect width="34" height="34" rx="9" fill="#FEF3E2" stroke="none" />
    <path d="M11 9.500c3-2 6 2 9 .8 1.500-.5 2.500-.8 4-.3l-2.500 4.500L24 19c-1.500-.5-2.500-.2-4 .3-3 1.200-6-2.800-9-.8z" fill="#FBD38D" />
    <path d="M11 8v18.500" />
  </svg>
);

const BigBox = ({ icon, label, value, outOf, color }) => (
  <div style={{ ...box, padding: '14px 8px', textAlign: 'center' }}>
    {icon}
    <div style={smallLabel}>{label}</div>
    <div style={{ fontSize: '1.65rem', fontWeight: 800, color, lineHeight: 1.3 }}>
      {value}<span style={{ fontSize: '1rem', fontWeight: 600, color: '#64748B' }}>/{outOf}</span>
    </div>
  </div>
);

const SmallBox = ({ label, value, color = '#1E293B' }) => (
  <div style={{ ...box, padding: '12px 4px', textAlign: 'center', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
    <div style={smallLabel}>{label}</div>
    <div style={{ fontSize: '1.15rem', fontWeight: 800, color }}>{value}</div>
  </div>
);

function SectionCircle({ section, onOpen, width }) {
  const blue = blueName(section);
  const showMcq = section.mcq > 0;
  return (
    <button type="button" onClick={onOpen} aria-label={`${section.name}: ${inWords(section)}. Open its solutions`} style={{ ...circleBtn, width }}>
      <span style={circleName}>{section.name}</span>
      <span style={{ display: 'block', position: 'relative', width: '100%', maxWidth: '150px', margin: '0 auto', aspectRatio: '1' }}>
        <Liquid count={section} shape="ring" label={inWords(section)} style={{ display: 'block', width: '100%', height: '100%' }} />
        {/* "Unattempted" is the longest word, so it gets the widest place. */}
        <span style={circleText}>
          {showMcq && <Line name="Correct" value={section.correct} color={INK.correct} />}
          <Line name="Unattempted" value={section.unattempted} color={INK.unattempted} />
          {showMcq && <Line name="Incorrect" value={section.incorrect} color={INK.incorrect} />}
          {blue && <Line name={blue} value={section.written + section.unmarked} color={INK.written} />}
        </span>
      </span>
      <span style={{ display: 'block', fontSize: '1.05rem', fontWeight: 800, lineHeight: '22px', marginTop: '8px' }}>
        {showMarks(section.score)}<span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#64748B' }}>/{showMarks(section.maxScore)}</span>
      </span>
    </button>
  );
}

// stats: resultStats(). rankings: null for AI Labs, while loading and on an error.
const TestSummary = ({ stats, score, accuracy, timeLeft, rankings, isMobile, onOpenSection }) => {
  const { all, sections } = stats;
  const blue = blueName(all);
  const ranked = rankings?.yourRank;
  const compare = rankings && rankings.average !== null && rankings.highest !== null;
  const right = isMobile ? { textAlign: 'right' } : undefined;
  const gap = isMobile ? '10px' : '16px';

  const scoreBox = <BigBox icon={<TrophyIcon />} label="Score" value={showMarks(score)} outOf={showMarks(all.maxScore)} color="#4F46E5" />;
  const rankBox = ranked && <BigBox icon={<FlagIcon />} label="Rank (1st attempt)" value={ranked.rank} outOf={ranked.total_students} color="#B45309" />;
  // A paper with written questions only has no right or wrong to count.
  const smallBoxes = (
    <>
      {all.mcq > 0 && <SmallBox label="Accuracy" value={`${accuracy}%`} color={INK.correct} />}
      {all.mcq > 0 && <SmallBox label="Negative" value={all.penalty.toFixed(2)} color={INK.incorrect} />}
      <SmallBox label="Time left" value={timeLeft} />
    </>
  );

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap, color: '#1E293B' }}>
      {/* Laptop: all tiles in one row above the bar. Phone: spread over the page. */}
      {isMobile ? (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${ranked ? 2 : 1}, minmax(0, 1fr))`, gap }}>
          {scoreBox}
          {rankBox}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap }}>
          {scoreBox}
          {rankBox}
          {compare && <SmallBox label="Average marks" value={showMarks(rankings.average)} />}
          {compare && <SmallBox label="Highest marks" value={showMarks(rankings.highest)} />}
          {smallBoxes}
        </div>
      )}

      {isMobile && compare && (
        <div style={{ ...box, ...compareTile }}>
          <span><span style={{ color: '#64748B' }}>Average marks:</span> <b>{showMarks(rankings.average)}</b></span>
          <span aria-hidden="true" style={{ width: '1px', alignSelf: 'stretch', background: '#CBD5E1' }} />
          <span><span style={{ color: '#64748B' }}>Highest marks:</span> <b>{showMarks(rankings.highest)}</b></span>
        </div>
      )}

      <div style={{ ...box, padding: isMobile ? '16px 14px' : '22px 24px' }}>
        <div style={heading}>Total questions: {all.total}</div>
        <Liquid count={all} shape="bar" label={inWords(all)} style={{ display: 'block', width: '100%', height: '18px', borderRadius: '9px', background: '#EEF1F5' }} />
        <div style={isMobile ? corners : inOneLine}>
          <Line name="Attempted" value={all.total - all.unattempted} />
          <Line name="Unattempted" value={all.unattempted} color={INK.unattempted} style={right} />
          {all.mcq > 0 && <Line name="Correct" value={all.correct} color={INK.correct} />}
          {all.mcq > 0 && <Line name="Incorrect" value={all.incorrect} color={INK.incorrect} style={right} />}
          {blue && <Line name={blue} value={all.written + all.unmarked} color={INK.written} />}
        </div>
      </div>

      {isMobile && (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${all.mcq > 0 ? 3 : 1}, minmax(0, 1fr))`, gap }}>{smallBoxes}</div>
      )}

      {sections.length > 0 && (
        <div style={{ ...box, padding: isMobile ? '16px 10px' : '22px 24px' }}>
          <div style={{ ...heading, marginBottom: '16px' }}>Section summary</div>
          {/* Lined up at the bottom: a long name grows upwards, the circles of a row stay level. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'flex-end', gap: isMobile ? '22px 10px' : '26px 20px' }}>
            {sections.map(s => (
              <SectionCircle key={s.key} section={s} width={isMobile ? 'calc(50% - 5px)' : '190px'} onOpen={() => onOpenSection(s.key)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const box = { background: '#fff', border: '1px solid #E2E8F0', borderRadius: '14px', boxSizing: 'border-box', minWidth: 0 };
const smallLabel = { fontSize: '0.8rem', color: '#64748B', fontWeight: 600, marginTop: '2px' };
const heading = { fontSize: '18px', lineHeight: '18px', fontWeight: 700, marginBottom: '12px' };
const compareTile = { padding: '12px 6px', display: 'flex', justifyContent: 'space-evenly', gap: '6px', fontSize: 'clamp(11px, 3.6vw, 14.5px)', whiteSpace: 'nowrap' };
const corners = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', rowGap: '14px', marginTop: '16px', fontSize: '0.94rem' };
const inOneLine = { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '10px 36px', marginTop: '18px', fontSize: '1rem' };
const circleBtn = { background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', textAlign: 'center', cursor: 'pointer' };
const circleName = {
  display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', overflowWrap: 'anywhere',
  fontSize: '0.88rem', fontWeight: 700, lineHeight: '18px', marginBottom: '8px'
};
const circleText = {
  position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  gap: '4px', fontSize: 'clamp(10px, 3.3vw, 12.5px)', lineHeight: '17px', whiteSpace: 'nowrap'
};

export default TestSummary;
