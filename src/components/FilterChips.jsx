// All 85 · Correct 51 · Incorrect 17 · Not answered 17 (utils/solutionFilters.js)
export default function FilterChips({ filters, active, onChange, small = false, style }) {
  return (
    <div role="group" aria-label="Show questions" style={style}>
      {filters.map(f => {
        const on = f.id === active;
        return (
          <button key={f.id} type="button" aria-pressed={on} disabled={!f.count && !on} onClick={() => onChange(f.id)}
            style={{ ...chip, ...(small ? chipSmall : {}), ...(on ? chipOn : {}), ...(!f.count && !on ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}>
            {f.color && <span aria-hidden="true" style={{ width: '9px', height: '9px', borderRadius: '3px', background: f.color, flexShrink: 0 }} />}
            {f.label} <b style={{ fontWeight: 800 }}>{f.count}</b>
          </button>
        );
      })}
    </div>
  );
}

const chip = { display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0, whiteSpace: 'nowrap', minHeight: '38px', padding: '0 13px', borderRadius: '999px', borderWidth: '1px', borderStyle: 'solid', borderColor: '#cbd5e1', background: '#fff', color: '#475569', fontFamily: 'inherit', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' };
const chipSmall = { minHeight: '32px', padding: '0 9px', fontSize: '0.75rem', gap: '5px' };
const chipOn = { background: '#1e293b', borderColor: '#1e293b', color: '#fff' };
