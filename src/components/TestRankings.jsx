import React from 'react';
import { showMarks } from '../utils/resultStats';

// 🏆 RANKINGS of a Test Series paper: podium for the first three, list for the
// rest of the top 10, own row below it for a student outside the top 10.
// Same marks = same rank (and medal); the earlier attempt stands first. The
// order comes from the server (get_test_ranking), nothing is sorted here.

const PLACE = {
  1: { disc: '#F5B82E', light: '#FFF4D6', ink: '#8A5A00', height: 92, medal: 46 },
  2: { disc: '#A9B4C2', light: '#EDF1F5', ink: '#475569', height: 70, medal: 38 },
  3: { disc: '#D08A56', light: '#FBEADD', ink: '#8A4A1C', height: 56, medal: 38 }
};

const Medal = ({ rank }) => {
  const { disc, light, ink, medal } = PLACE[rank];
  return (
    <svg width={medal} height={medal * 1.25} viewBox="0 0 40 50" role="img" aria-label={`Rank ${rank}`} style={{ display: 'block', margin: '0 auto' }}>
      <path d="M10 2h8l5 17h-8z" fill="#6366F1" />
      <path d="M30 2h-8l-5 17h8z" fill="#A5B4FC" />
      <circle cx="20" cy="32" r="15" fill={disc} />
      <circle cx="20" cy="32" r="11" fill={light} />
      <text x="20" y="37.5" textAnchor="middle" fontSize="15" fontWeight="800" fill={ink}>{rank}</text>
    </svg>
  );
};

const You = () => <span style={youTag}>You</span>;

const PodiumPlace = ({ entry }) => {
  const { light, ink, height } = PLACE[entry.rank];
  return (
    <li style={{ width: '31%', minWidth: 0, textAlign: 'center' }}>
      <Medal rank={entry.rank} />
      <div style={podiumName}>{entry.full_name || 'Student'}</div>
      {entry.me && <You />}
      <div style={{ ...step, height: `${height}px`, background: light, color: ink, ...(entry.me ? { boxShadow: 'inset 0 0 0 2px #4F46E5' } : {}) }}>
        <span style={{ fontSize: '1.15rem', fontWeight: 800 }}>{showMarks(entry.score)}</span>
        <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>marks</span>
      </div>
    </li>
  );
};

const Row = ({ entry, first }) => (
  <li style={{ ...row, ...(first ? { borderTop: 'none' } : {}), ...(entry.me ? { background: '#EEF0FF' } : {}) }}>
    <span style={{ minWidth: '34px', color: '#64748B', fontWeight: 700 }}>#{entry.rank}</span>
    <span style={{ ...rowName, fontWeight: entry.me ? 700 : 500 }}>{entry.full_name || 'Student'}</span>
    {entry.me && <You />}
    <span style={{ fontWeight: 800, color: '#4F46E5' }}>{showMarks(entry.score)}</span>
  </li>
);

const TestRankings = ({ rankings, loading, error }) => {
  if (loading) return <p style={{ ...message, color: '#64748B' }}>Loading rankings...</p>;
  if (error) return <p style={{ ...message, color: '#DC2626' }}>{error}</p>;
  if (!rankings) return null;

  const { top10, yourRank } = rankings;
  if (top10.length === 0) return <p style={{ ...message, color: '#64748B' }}>No one has attempted this test yet.</p>;

  const [first, second, third] = top10;
  const podium = [second, first, third].filter(Boolean);
  const rest = top10.slice(3);
  const own = yourRank && !top10.some(e => e.me) ? { ...yourRank, me: true } : null;
  const total = yourRank?.total_students;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '10px', color: '#1E293B' }}>
      <div style={box}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '14px 14px 0' }}>
          <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>Top rankers</h2>
          {total > 0 && <span style={{ fontSize: '0.82rem', color: '#64748B' }}>{total} {total === 1 ? 'student' : 'students'}</span>}
        </div>
        <ol style={podiumRow}>{podium.map(e => <PodiumPlace key={top10.indexOf(e)} entry={e} />)}</ol>
      </div>
      {rest.length > 0 && (
        <ol style={{ ...box, ...plainList }}>{rest.map((e, i) => <Row key={i} entry={e} first={i === 0} />)}</ol>
      )}
      {own && <ol style={{ ...box, ...plainList, borderColor: '#4F46E5' }}><Row entry={own} first /></ol>}
      {/* After the first attempt a student has seen the answers, so only that one counts. */}
      <p style={{ margin: '2px 0 4px', fontSize: '0.78rem', color: '#64748B', textAlign: 'center' }}>Only the 1st attempt counts. Same marks, same rank.</p>
    </div>
  );
};

const box = { background: '#fff', border: '1px solid #E2E8F0', borderRadius: '14px', overflow: 'hidden', boxSizing: 'border-box', minWidth: 0 };
const plainList = { listStyle: 'none', margin: 0, padding: 0 };
const message = { ...box, margin: 0, padding: '18px 14px', fontSize: '0.9rem', fontWeight: 600, textAlign: 'center' };
const podiumRow = { ...plainList, display: 'flex', justifyContent: 'center', alignItems: 'flex-end', gap: '8px', padding: '18px 10px 0' };
const podiumName = {
  display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', overflowWrap: 'anywhere',
  fontSize: '0.88rem', fontWeight: 700, lineHeight: '18px', margin: '6px 0 4px'
};
const step = { marginTop: '6px', borderRadius: '10px 10px 0 0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' };
const row = { display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 14px', borderTop: '1px solid #EEF1F5', fontSize: '0.94rem' };
const rowName = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const youTag = { display: 'inline-block', flexShrink: 0, background: '#4F46E5', color: '#fff', fontSize: '0.7rem', fontWeight: 700, lineHeight: '14px', padding: '2px 8px', borderRadius: '9px' };

export default TestRankings;
