import { useEffect, useRef } from 'react';
import Icon from './Icon';
import { PELLET_COLORS } from '../utils/pelletColors';

// --- 🔢 QUESTION NUMBERS, SECTION BY SECTION ---
// Used in the side panel (laptop) and in the menu (phone) of the test screen.
//   groups: [{ key, name, answered, locked?, done?, items: [{ index, state }] }]
//           name is '' for a paper without sections
//           locked = a section that cannot be opened now: one closed line
//           count = what stands at the right of the name, normally "2/25"
//   state:  see utils/pelletColors.js
//   ring:   the open question keeps its colour and gets a ring (Solutions)
// The list opens at the question the student is on.

const STATE_TEXT = { current: 'open now', answered: 'answered', empty: 'not answered', marked: 'marked for review', answeredMarked: 'answered and marked for review', correct: 'correct', incorrect: 'incorrect', written: 'written answer', unmarked: 'not marked', unattempted: 'not answered' };

export default function QuestionPalette({ groups, currentIndex, columns, background, onPick, onPickSection, ring = false }) {
  const listRef = useRef(null);
  const pelletRef = useRef(null);
  const openedRef = useRef(false);

  // Only this list is scrolled, never the page around it.
  useEffect(() => {
    const list = listRef.current;
    const pellet = pelletRef.current;
    if (!list || !pellet) return;
    const box = list.getBoundingClientRect();
    const own = pellet.getBoundingClientRect();
    const headingHeight = 48; // the section name stays on top while scrolling
    const isVisible = own.top >= box.top + headingHeight && own.bottom <= box.bottom;
    if (!isVisible) list.scrollTop += own.top - box.top - (openedRef.current ? box.height / 2 : headingHeight + 8);
    openedRef.current = true;
  }, [currentIndex]);

  return (
    <div ref={listRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px 16px' }}>
      {groups.map(group => {
        if (group.locked) {
          return (
            <div key={group.key} style={lockedRow}>
              <span style={{ color: group.done ? '#16a34a' : '#94a3b8' }}><Icon name={group.done ? 'check' : 'lock'} size={16} /></span>
              <span style={{ flex: 1, minWidth: 0 }}>{group.name}</span>
              <span style={{ fontSize: '0.74rem', whiteSpace: 'nowrap' }}>{group.done ? `${group.answered}/${group.items.length}` : `${group.items.length} Qs`}</span>
            </div>
          );
        }
        const isCurrent = group.items.some(item => item.index === currentIndex);
        return (
          <div key={group.key} style={{ paddingTop: group.name ? 0 : '14px' }}>
            {group.name && (
              <button type="button" onClick={() => onPickSection?.(group.key)} title={`Go to ${group.name}`}
                style={{ ...sectionHead, background, color: isCurrent ? '#4f46e5' : '#1e293b' }}>
                <span style={{ minWidth: 0 }}>{group.name}</span>
                <span style={sectionCount}>{group.count ?? `${group.answered}/${group.items.length}`}</span>
              </button>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: '8px' }}>
              {group.items.map(({ index, state }) => (
                <button key={index} type="button" ref={index === currentIndex ? pelletRef : null} onClick={() => onPick(index)}
                  aria-label={`Question ${index + 1}, ${STATE_TEXT[state]}`} aria-current={index === currentIndex || undefined}
                  style={{ ...pellet, ...PELLET_COLORS[state], ...(ring && index === currentIndex ? { outline: '3px solid #1e293b', outlineOffset: '1.5px' } : {}) }}>
                  {index + 1}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const sectionHead = { position: 'sticky', top: 0, zIndex: 1, width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '10px', padding: '14px 0 5px', marginBottom: '3px', border: 'none', textAlign: 'left', fontFamily: 'inherit', fontSize: '0.82rem', lineHeight: 1.4, fontWeight: 800, cursor: 'pointer' };
const sectionCount = { color: '#64748b', fontWeight: 700, fontSize: '0.75rem', whiteSpace: 'nowrap' };
const lockedRow = { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', padding: '11px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f1f5f9', color: '#64748b', fontSize: '0.8rem', fontWeight: 700 };
const pellet = { height: '40px', minWidth: 0, padding: 0, borderRadius: '8px', borderWidth: '1px', borderStyle: 'solid', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer' };
