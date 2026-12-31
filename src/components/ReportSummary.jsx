import React from 'react';
import { reasonLabel } from '../utils/questionReports';
import { muted, pill } from './poolImportStyles';

const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const placeName = (from, kind) => (from === 'brainfeed' ? 'BrainFeed' : from === 'analysis' ? 'Analysis' : kind === 'test' ? 'Test Series' : 'AI Labs');

// How often, why and what students wrote. children: more marks in the top row.
export default function ReportSummary({ item, children }) {
  return (
    <>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={pill('red')}>{item.reports} {item.reports === 1 ? 'report' : 'reports'}</span>
        {Object.entries(item.reasons).sort((a, b) => b[1] - a[1]).map(([id, n]) => (
          <span key={id} style={pill('amber')}>{reasonLabel(id)}{n > 1 ? ` × ${n}` : ''}</span>
        ))}
        {children}
        <span style={{ ...muted, marginLeft: 'auto' }}>Last: {when(item.lastReportedAt)}</span>
      </div>
      {item.notes.map((n, i) => (
        <div key={i} style={noteLine}>
          <span style={{ color: '#0f172a' }}>“{n.note}”</span>
          <span style={muted}> {reasonLabel(n.reason)} · {placeName(n.from, item.kind)} · {when(n.at)}</span>
        </div>
      ))}
      {item.closedBefore > 0 && <p style={muted}>{item.closedBefore} earlier {item.closedBefore === 1 ? 'report' : 'reports'} on this question already handled.</p>}
    </>
  );
}

const noteLine = { background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '8px 12px', fontSize: '0.88rem', fontWeight: 600, lineHeight: 1.5, overflowWrap: 'anywhere' };
