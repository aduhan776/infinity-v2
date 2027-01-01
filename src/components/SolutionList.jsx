import FilterChips from './FilterChips';
import Icon from './Icon';
import LatexText from './LatexText';
import { clockTime, resultOf } from '../utils/solutionFilters';
import { PELLET_COLORS } from '../utils/pelletColors';

// --- 📋 SOLUTIONS: THE LIST OF QUESTIONS ---
//   sections: [{ key, name, correct, total }], [] for a paper without sections
//   shown:    the questions of the filter, by their place in the paper
//   sectionKey(i), isSaved(i), onSave(i) or null when nothing can be saved
// Each section heading has data-section, each question data-question: the page
// scrolls to them.
export default function SolutionList({ questions, kinds, times, sections, sectionKey, shown, filters, filter, onFilter, onOpen, canSave, isSaved, onSave, isMobile }) {
  const groups = sections.length
    ? sections.map(sec => ({ ...sec, items: shown.filter(i => sectionKey(i) === sec.key) })).filter(g => g.items.length)
    : [{ key: '', name: '', items: shown }];

  return (
    <div>
      <FilterChips filters={filters} active={filter} onChange={onFilter}
        style={{ display: 'flex', gap: '8px', overflowX: 'auto', scrollbarWidth: 'none', ...(isMobile ? { margin: '0 -12px 12px', padding: '0 12px' } : { flexWrap: 'wrap', marginBottom: '18px' }) }} />
      {groups.map(group => (
        <section key={group.key} data-section={group.key} style={{ marginBottom: '20px', scrollMarginTop: '16px' }}>
          {group.name && (
            <h3 style={heading}>
              <span style={{ minWidth: 0 }}>{group.name}</span>
              <span style={{ color: '#64748b', fontSize: '0.78rem', fontWeight: 700, whiteSpace: 'nowrap' }}>{group.correct}/{group.total} correct</span>
            </h3>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'repeat(auto-fill, minmax(300px, 1fr))', gap: '10px' }}>
            {group.items.map(i => {
              const q = questions[i];
              const result = resultOf(q, kinds[i]);
              return (
                <div key={i} data-question={i} style={card}>
                  <button type="button" onClick={() => onOpen(i)} aria-label={`Question ${i + 1}, ${result.text}. Open the solution`} style={openArea} />
                  <span style={{ ...number, ...PELLET_COLORS[kinds[i]] }}>{i + 1}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={preview}><LatexText text={q.question} inline /></div>
                    <div style={facts}>
                      <span title="Your time" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><Icon name="clock" size={14} />{clockTime(times[i])}</span>
                      <span style={{ color: result.color }}>{result.marks || result.text}</span>
                      {q.image && <span title="With a picture"><Icon name="image" size={15} /></span>}
                    </div>
                  </div>
                  {canSave(i) && (
                    <button type="button" onClick={() => onSave(i)} disabled={isSaved(i)} aria-label={isSaved(i) ? 'Saved to your Library' : 'Save to your Library'} style={{ ...bookmark, color: isSaved(i) ? '#6366f1' : '#94a3b8' }}>
                      <Icon name="bookmark" size={18} filled={isSaved(i)} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

const heading = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '12px', margin: '0 0 10px', fontSize: '0.92rem', fontWeight: 800, color: '#1e293b' };
const card = { position: 'relative', display: 'flex', gap: '12px', border: '1px solid #e2e8f0', borderRadius: '13px', background: '#fff', padding: '12px 13px', contentVisibility: 'auto', containIntrinsicSize: 'auto 92px' };
// above the text: parts of a formula have a position of their own
const openArea = { position: 'absolute', inset: 0, zIndex: 1, border: 'none', background: 'none', borderRadius: '13px', cursor: 'pointer' };
const number = { width: '34px', height: '34px', flexShrink: 0, borderRadius: '9px', borderWidth: '1px', borderStyle: 'solid', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.8rem', boxSizing: 'border-box' };
const preview = { fontSize: '0.92rem', lineHeight: 1.5, fontWeight: 500, color: '#1e293b', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' };
const facts = { display: 'flex', alignItems: 'center', gap: '12px', marginTop: '7px', fontSize: '0.78rem', fontWeight: 700, color: '#64748b', fontVariantNumeric: 'tabular-nums' };
const bookmark = { position: 'relative', zIndex: 2, alignSelf: 'flex-start', width: '36px', height: '36px', margin: '-6px -8px 0 -6px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', cursor: 'pointer' };
