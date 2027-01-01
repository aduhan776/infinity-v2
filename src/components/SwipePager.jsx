import { useEffect, useLayoutEffect, useRef } from 'react';

// --- 👉 PAGES THAT FOLLOW THE FINGER (phones) ---
// Used for the questions of a test, the solutions and the tabs of the analysis
// page. The page moves with the finger and its neighbour is already beside it.
// A short pull goes back, a flick or a long pull goes on. Buttons that change
// `index` by one get the same slide.
//
//   index, count     the page on screen and how many there are
//   keyOf(i)         stable name of page i (a filter can change what page 3 is)
//   renderPage(i, isCurrent)
//   onChange(i)      the finger went on to page i
//   canOpen(i)       optional: false = this neighbour may not be opened now
//   keepAll          keep every page mounted (few, heavy pages such as tabs)
//   resetScroll      a page starts at its top whenever it is opened
//   onMove(position, ms)  optional: place between the pages (1.5 = half way from
//                    1 to 2), ms = it glides there, 0 = it is there now
//
// Each page scrolls by itself. A formula that is wider than the screen is moved
// first; only from its edge on does the page itself move.

const START_PX = 8;          // less than this is still a tap
const FAR = 0.28;            // share of the width that is enough to go on
const FLICK = 0.35;          // px per ms
const EDGE_PULL = 0.25;      // first and last page give way only a little
const GLIDE = 'cubic-bezier(.22, .8, .3, 1)';
const MS = 260;
const SHADOW = '0 0 18px rgba(15, 23, 42, 0.14)'; // only while a page moves

const noMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The nearest thing under the finger that can still be moved sideways.
function sideScroller(target, root, dx) {
  for (let el = target; el && el !== root; el = el.parentElement) {
    const room = el.scrollWidth - el.clientWidth;
    if (room > 2 && getComputedStyle(el).overflowX !== 'visible' && (dx < 0 ? el.scrollLeft < room - 1 : el.scrollLeft > 1)) return el;
  }
  return null;
}

export default function SwipePager({ index, count, keyOf = String, renderPage, onChange, canOpen, keepAll = false, resetScroll = true, onMove, pageStyle, style }) {
  const rootRef = useRef(null);
  const trackRef = useRef(null);
  const currentRef = useRef(null);
  const dragRef = useRef(0);       // where the finger left the track, in px
  const swipedRef = useRef(0);     // time of the last swipe: its tap does not count
  const before = useRef({ index, key: null });
  const may = (i) => i >= 0 && i < count && (!canOpen || canOpen(i));
  const latest = useRef({});
  useLayoutEffect(() => { latest.current = { index, onChange, may, onMove }; });

  const currentKey = count > 0 ? keyOf(index) : '';

  const glide = (from, ms = MS) => {
    const track = trackRef.current;
    if (!track) return;
    const time = noMotion() ? 0 : ms;
    track.style.setProperty('--pager-shadow', time && from ? SHADOW : 'none');
    track.style.transition = 'none';
    track.style.transform = `translate3d(${from}px, 0, 0)`;
    if (time && from) {
      track.getBoundingClientRect(); // the start has to be drawn before it can glide
      track.style.transition = `transform ${time}ms ${GLIDE}`;
      track.style.transform = 'translate3d(0, 0, 0)';
    } else {
      track.style.transform = '';
    }
    latest.current.onMove?.(latest.current.index, time);
  };

  // Another page: it stands in place already, so the track starts where the eye
  // last saw it and glides back. Jumps and changed lists are shown at once.
  useLayoutEffect(() => {
    const last = before.current;
    const step = index - last.index;
    const sameList = last.key !== null && last.index < count && keyOf(last.index) === last.key;
    before.current = { index, key: currentKey };
    const from = dragRef.current;
    dragRef.current = 0;
    if (last.key === null || (step === 0 && last.key === currentKey)) { latest.current.onMove?.(index, 0); return; }
    if (last.key === currentKey) return; // the same page, only its number changed
    if (resetScroll && currentRef.current) currentRef.current.scrollTop = 0;
    if (Math.abs(step) === 1 && sameList && (keepAll || may(last.index))) glide(from + step * rootRef.current.clientWidth);
    else { glide(0); latest.current.onMove?.(index, MS); }
  }, [index, currentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Own listeners: React's touchmove cannot stop the browser from scrolling.
  useEffect(() => {
    const root = rootRef.current;
    const track = trackRef.current;
    let mode = ''; // '' | 'wait' | 'page' | 'inside' (a wide formula) | 'scroll'
    let x0 = 0, y0 = 0, t0 = 0, dx = 0, inside = null, left0 = 0;

    const start = (e) => {
      mode = '';
      const over = e.target.closest?.('[role="dialog"]'); // a picture shown over the whole screen
      if (e.touches.length !== 1 || (over && root.contains(over))) return;
      track.style.transition = 'none'; // a page that still glides is there at once
      track.style.transform = '';
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = e.timeStamp; dx = 0;
      mode = 'wait';
    };
    const move = (e) => {
      if (!mode || mode === 'scroll') return;
      const x = e.touches[0].clientX, y = e.touches[0].clientY;
      if (mode === 'wait') {
        const a = x - x0, b = y - y0;
        if (Math.hypot(a, b) < START_PX) return;
        if (Math.abs(a) <= Math.abs(b) * 1.2) { mode = 'scroll'; return; }
        inside = sideScroller(e.target, root, a);
        left0 = inside?.scrollLeft || 0;
        mode = inside ? 'inside' : 'page';
        x0 = x;
      }
      if (e.cancelable) e.preventDefault();
      if (mode === 'inside') { inside.scrollLeft = left0 - (x - x0); return; }
      const { index: at, may: open } = latest.current;
      dx = x - x0;
      if (!open(at + (dx < 0 ? 1 : -1))) dx *= EDGE_PULL;
      track.style.setProperty('--pager-shadow', SHADOW);
      track.style.transform = `translate3d(${dx}px, 0, 0)`;
      latest.current.onMove?.(at - dx / root.clientWidth, 0);
    };
    const end = (e) => {
      const was = mode;
      mode = '';
      if (was === 'page' || was === 'inside') swipedRef.current = Date.now();
      if (was !== 'page') return;
      const { index: at, may: open, onChange: change } = latest.current;
      const to = at + (dx < 0 ? 1 : -1);
      const fast = Math.abs(dx) / Math.max(1, e.timeStamp - t0) > FLICK && Math.abs(dx) > 24;
      if (e.type === 'touchend' && open(to) && (fast || Math.abs(dx) > root.clientWidth * FAR)) {
        dragRef.current = dx;
        change(to);
      } else {
        glide(dx, 200);
      }
    };
    // Focus or "find in page" must not push the track sideways.
    const hold = () => { if (root.scrollLeft) root.scrollLeft = 0; };

    root.addEventListener('touchstart', start, { passive: true });
    root.addEventListener('touchmove', move, { passive: false });
    root.addEventListener('touchend', end);
    root.addEventListener('touchcancel', end);
    root.addEventListener('scroll', hold);
    return () => {
      root.removeEventListener('touchstart', start);
      root.removeEventListener('touchmove', move);
      root.removeEventListener('touchend', end);
      root.removeEventListener('touchcancel', end);
      root.removeEventListener('scroll', hold);
    };
  }, []);

  // After the glide the track has no transform any more: a picture that opens
  // over the whole screen is placed against the screen, not against the track.
  const settled = (e) => {
    if (e.target !== trackRef.current) return;
    trackRef.current.style.transition = 'none';
    trackRef.current.style.transform = '';
    trackRef.current.style.setProperty('--pager-shadow', 'none');
  };

  const shown = [];
  for (let i = 0; i < count; i++) {
    if (keepAll || i === index || (Math.abs(i - index) === 1 && may(i))) shown.push(i);
  }

  return (
    <div ref={rootRef} style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', touchAction: 'pan-y', ...style }}
      onClickCapture={e => { if (Date.now() - swipedRef.current < 80) { e.preventDefault(); e.stopPropagation(); } }}>
      <div ref={trackRef} onTransitionEnd={settled} style={{ position: 'absolute', inset: 0 }}>
        {shown.map(i => {
          const isCurrent = i === index;
          return (
            <div key={keyOf(i)} ref={isCurrent ? currentRef : null} inert={!isCurrent} data-page={i}
              style={{ position: 'absolute', top: 0, bottom: 0, left: `${(i - index) * 100}%`, width: '100%', overflowY: 'auto', overflowX: 'hidden', overscrollBehaviorY: 'contain', background: '#fff', boxShadow: 'var(--pager-shadow, none)', ...pageStyle }}>
              {renderPage(i, isCurrent)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
