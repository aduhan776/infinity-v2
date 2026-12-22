// Styles shared by the Pool Import upload components.
export const ACCENT = '#7065BA';
export const muted = { color: '#64748b', fontSize: '0.82rem', fontWeight: 600, margin: 0 };
export const panel = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '16px', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' };
export const sectionTitle = { display: 'block', color: '#0f172a', marginBottom: '10px', fontSize: '0.95rem' };
export const primaryBtn = { border: 'none', background: ACCENT, color: '#fff', borderRadius: '10px', padding: '9px 16px', fontWeight: 800, fontSize: '0.86rem', cursor: 'pointer' };
export const ghostBtn = { border: '1px solid #cbd5e1', background: '#fff', color: '#334155', borderRadius: '10px', padding: '8px 14px', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer' };
export const linkBtn = { border: 'none', background: 'none', color: ACCENT, fontWeight: 800, cursor: 'pointer', padding: 0, fontSize: 'inherit' };
export const off = (disabled) => (disabled ? { opacity: 0.5, cursor: 'not-allowed' } : null);
const TONES = {
  green: ['#ecfdf5', '#065f46', '#a7f3d0'], red: ['#fef2f2', '#b91c1c', '#fecaca'], amber: ['#fffbeb', '#92400e', '#fde68a'],
  blue: ['#eff6ff', '#1d4ed8', '#bfdbfe'], grey: ['#f8fafc', '#334155', '#e2e8f0']
};
export const pill = (tone) => ({ fontSize: '0.75rem', fontWeight: 800, borderRadius: '999px', padding: '3px 10px', background: TONES[tone][0], color: TONES[tone][1], border: `1px solid ${TONES[tone][2]}` });
export const notice = (ok) => {
  const [background, color, border] = TONES[ok === true ? 'green' : ok === false ? 'red' : 'grey'];
  return { borderRadius: '12px', padding: '10px 14px', fontSize: '0.86rem', fontWeight: 600, background, color, border: `1px solid ${border}` };
};
