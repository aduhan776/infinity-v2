import Icon from './Icon';

// --- 🪟 SMALL BOX OVER THE TEST ---
// Pause, "submit this section?" and "time is over" all look the same.
//   note:    yellow line with an info icon (optional)
//   actions: [{ label, onClick, primary?, disabled? }], the main one first
export default function TestBox({ title, text, note, actions }) {
  return (
    <div style={overlay}>
      <div role="dialog" aria-modal="true" aria-label={title} style={box}>
        <h2 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 800, color: '#1e293b' }}>{title}</h2>
        <p style={{ margin: '8px 0 20px', fontSize: '0.92rem', lineHeight: 1.5, fontWeight: 500, color: '#475569' }}>{text}</p>
        {note && <div style={noteBox}><Icon name="info" size={18} /><span>{note}</span></div>}
        <div style={{ display: 'grid', gap: '10px' }}>
          {actions.map(a => (
            <button key={a.label} type="button" onClick={a.onClick} disabled={a.disabled}
              style={{ ...button, ...(a.primary ? { background: '#6366f1', color: '#fff', borderColor: '#6366f1' } : {}), ...(a.disabled ? { opacity: 0.6, cursor: 'not-allowed' } : {}) }}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const overlay = { position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.75)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' };
const box = { background: '#fff', borderRadius: '18px', padding: '26px 22px 22px', width: '100%', maxWidth: '380px', maxHeight: '100%', overflowY: 'auto', textAlign: 'center' };
const noteBox = { display: 'flex', gap: '10px', textAlign: 'left', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '11px 13px', marginBottom: '18px', fontSize: '0.82rem', lineHeight: 1.45, fontWeight: 600, color: '#92400e' };
const button = { minHeight: '46px', padding: '10px 14px', borderRadius: '12px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontFamily: 'inherit', fontWeight: 800, fontSize: '0.92rem', cursor: 'pointer' };
