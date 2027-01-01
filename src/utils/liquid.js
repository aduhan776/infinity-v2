// 💧 LIQUID — draws the coloured bar and the section circles of the analysis page.
//
// parts: [{ value, colors: [base, light, dark] }] from left to right (circle:
// clockwise from the top). The last part flows in first and is pushed to the far
// end by the ones behind it. The liquid then calms down and the wavy lines
// between the colours freeze as they are, they never become straight.

const TAU = Math.PI * 2;
const TOP = -Math.PI / 2;
const FILL_SECONDS = 2.6;
const CALM_SECONDS = 3;
const STILL_FLOW = 3.9; // the phase of the waves when nothing moves at all

export const LIQUID = {
  correct: ['#22A55B', '#3FC077', '#168A48'],
  incorrect: ['#E5484D', '#F0696D', '#CB363B'],
  written: ['#3B82F6', '#60A5FA', '#2563EB'],
  unattempted: ['#9AA3AF', '#B4BBC5', '#858F9C']
};

const wave = (i, t, phase, size) => Math.sin(i * 0.5 + t * 5 + phase) * size + Math.sin(i * 0.22 - t * 3.2 + phase) * size * 0.6;

// A canvas in real pixels. → its context and size, or null while it is hidden.
function prepare(canvas) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return null;
  const scale = window.devicePixelRatio || 1;
  const pw = Math.round(w * scale);
  const ph = Math.round(h * scale);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// Where each part ends when the liquid has come as far as `reach`, and how high
// the waves of that line may be, so that a narrow part is never covered.
function fronts(parts, reach, full) {
  const total = parts.reduce((sum, p) => sum + p.value, 0) || 1;
  const sizes = parts.map(p => full * p.value / total);
  let edge = reach;
  const list = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const last = i === parts.length - 1;
    const room = last ? Infinity : Math.min(sizes[i], sizes[i + 1]);
    list.push({ edge, size: sizes[i], colors: parts[i].colors, last, waves: Math.min(3.2, room * 0.24), lean: Math.min(1, room / 24) });
    edge -= sizes[i];
  }
  return list; // the farthest first, so the ones behind are painted over it
}

export function drawBar(canvas, parts, { progress, flow, tilt, bubbles }) {
  const box = prepare(canvas);
  if (!box) return;
  const { ctx, w, h } = box;
  fronts(parts, progress * w, w).forEach(({ edge, colors, last, waves, lean }, n) => {
    const end = last ? progress * (w + 18) : edge; // the far end must be filled completely
    if (end < -14) return;
    const phase = n * 1.3;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-2, 0);
    for (let y = 0; y <= h; y++) ctx.lineTo(end + (y / h - 0.5) * 2 * tilt * lean + wave(y, flow, phase, waves), y);
    ctx.lineTo(-2, h);
    ctx.closePath();
    ctx.fillStyle = colors[0];
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = colors[2];
    ctx.beginPath();
    ctx.moveTo(-2, h);
    for (let x = -2; x <= end + 18; x += 4) ctx.lineTo(x, h * 0.68 + Math.sin(x * 0.055 - flow * 4 + phase) * 2.6);
    ctx.lineTo(end + 18, h);
    ctx.fill();
    ctx.fillStyle = colors[1];
    ctx.beginPath();
    ctx.moveTo(-2, 0);
    for (let x = -2; x <= end + 18; x += 4) ctx.lineTo(x, h * 0.26 + Math.sin(x * 0.07 - flow * 5.5 + phase) * 2.2);
    ctx.lineTo(end + 18, 0);
    ctx.fill();
    ctx.restore();
  });
  if (bubbles > 0.01) {
    ctx.fillStyle = `rgba(255,255,255,${(0.55 * bubbles).toFixed(2)})`;
    for (let i = 0; i < 16; i++) {
      const a = (i * 0.618) % 1;
      const b = (i * 0.377) % 1;
      ctx.beginPath();
      ctx.arc(a * progress * w + Math.sin(flow * 2 + b * 9) * 2, h - ((b + flow * (0.18 + a * 0.25)) % 1) * h, 0.8 + b * 1.3, 0, TAU);
      ctx.fill();
    }
  }
}

const RING = 14; // thickness

export function drawRing(canvas, parts, { progress, flow, tilt }) {
  const box = prepare(canvas);
  if (!box) return;
  const { ctx, w } = box;
  const R = w / 2;
  const middle = R - RING / 2;
  const at = (angle, r) => [R + Math.cos(angle) * r, R + Math.sin(angle) * r];
  const ring = () => { ctx.beginPath(); ctx.arc(R, R, R, 0, TAU); ctx.arc(R, R, R - RING, 0, TAU, true); };
  ctx.fillStyle = '#EEF1F5';
  ring();
  ctx.fill();

  const round = TAU * middle;
  fronts(parts, progress * round, round).forEach(({ edge, size, colors, last, waves, lean }, n) => {
    const angle = edge / middle;
    if (angle <= 0.01 || (size === 0 && !last)) return;
    const phase = n * 1.3;
    ctx.save();
    if (edge >= round - 0.5) ring();
    else {
      const startWaves = Math.min(2.4, edge * 0.2);
      ctx.beginPath();
      ctx.arc(R, R, R, TOP, TOP + angle);
      for (let i = 0; i <= RING; i++) {
        const shift = (i / RING - 0.5) * 2 * tilt * lean + wave(i, flow, phase, waves);
        ctx.lineTo(...at(TOP + Math.max(0, angle + shift / middle), R - i));
      }
      ctx.arc(R, R, R - RING, TOP + angle, TOP, true);
      for (let i = RING; i >= 0; i--) ctx.lineTo(...at(TOP + wave(i, flow, 4, startWaves) / middle, R - i));
      ctx.closePath();
    }
    ctx.fillStyle = colors[0];
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = colors[2];
    ctx.beginPath();
    ctx.arc(R, R, R - RING, 0, TAU);
    ctx.closePath();
    for (let i = 0; i <= 120; i++) {
      const p = at(i / 120 * TAU, R - RING * 0.68 + Math.sin(i / 120 * TAU * 9 - flow * 4 + phase) * 2);
      if (i) ctx.lineTo(...p); else ctx.moveTo(...p);
    }
    ctx.fill('evenodd');
    ctx.fillStyle = colors[1];
    ctx.beginPath();
    ctx.arc(R, R, R, 0, TAU);
    ctx.closePath();
    for (let i = 0; i <= 120; i++) {
      const p = at(i / 120 * TAU, R - RING * 0.27 + Math.sin(i / 120 * TAU * 11 - flow * 5.5 + phase) * 1.7);
      if (i) ctx.lineTo(...p); else ctx.moveTo(...p);
    }
    ctx.fill('evenodd');
    ctx.restore();
  });
}

// Fills once as soon as the canvas is on the screen. → a function that ends it.
export function startLiquid(canvas, draw) {
  let frame = 0;
  let now = { progress: 0, flow: 0, tilt: 0, bubbles: 0 };
  const paint = (state) => { now = state; draw(canvas, state); };
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || typeof IntersectionObserver === 'undefined';

  const run = () => {
    let first = null, last = 0, tilt = 0, speed = 0, flow = 0;
    const step = (ms) => {
      if (first === null) { first = ms; last = ms; }
      const t = (ms - first) / 1000;
      const dt = Math.min(0.03, (ms - last) / 1000);
      last = ms;
      const q = Math.min(1, t / FILL_SECONDS);
      const progress = q < 0.5 ? 2 * q * q : 1 - (2 - 2 * q) ** 2 / 2;
      const push = q < 0.5 ? 1 : q < 1 ? -1 : 0;
      speed += (push * 480 - 60 * tilt - 2.6 * speed) * dt; // a spring: the liquid leans and swings back
      tilt = Math.max(-10, Math.min(10, tilt + speed * dt));
      const life = q < 1 ? 1 : Math.max(0, 1 - (t - FILL_SECONDS) / CALM_SECONDS);
      flow += dt * life;
      paint({ progress, flow, tilt: tilt * Math.min(1, life * 2), bubbles: life });
      if (life > 0) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  let seen = null;
  if (still) paint({ progress: 1, flow: STILL_FLOW, tilt: 0, bubbles: 0 });
  else {
    draw(canvas, now);
    seen = new IntersectionObserver((entries) => {
      if (!entries.some(e => e.isIntersecting)) return;
      seen.disconnect();
      run();
    }, { threshold: 0.4 });
    seen.observe(canvas);
  }
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => draw(canvas, now));
  resized?.observe(canvas);

  return () => { cancelAnimationFrame(frame); seen?.disconnect(); resized?.disconnect(); };
}
