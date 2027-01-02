import { useLayoutEffect, useRef } from 'react';

// The page name in the top bar. When the page changes, its letters roll like
// the numbers of an odometer until the new name stands there.
const ROLL_MS = 1800;      // how long one letter rolls
const NEXT_LETTER_MS = 85; // each letter starts this much after the one before it
const LETTERS_BETWEEN = 5; // random letters that pass by on the way
const LINE = 30;           // height of one letter in px
const ABC = 'abcdefghijklmnopqrstuvwxyz';

const randomLetter = () => ABC[Math.floor(Math.random() * ABC.length)];

const letterWidths = (box, letters) => {
  const ruler = document.createElement('span');
  ruler.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
  box.append(ruler);
  const widths = new Map([['', 0]]);
  for (const letter of letters) {
    if (widths.has(letter)) continue;
    ruler.textContent = letter;
    widths.set(letter, ruler.getBoundingClientRect().width);
  }
  ruler.remove();
  return widths;
};

// Rolls `box` from one name to the other and returns a function that stops it.
const roll = (box, from, to) => {
  const count = Math.max(from.length, to.length);
  const widths = letterWidths(box, [...from, ...to]);
  const animations = [];
  box.textContent = '';

  for (let i = 0; i < count; i++) {
    // A shorter name is filled up with blanks that have no width.
    const before = from[i] ?? '';
    const after = to[i] ?? '';
    const passing = before === after ? [] : [before, ...Array.from({ length: LETTERS_BETWEEN }, randomLetter)];

    const slot = document.createElement('span');
    slot.style.cssText = `display:block;flex:none;overflow:hidden;height:${LINE}px;width:${widths.get(after)}px`;
    const strip = document.createElement('span');
    strip.style.cssText = `display:block;transform:translateY(-${passing.length * LINE}px)`;
    for (const letter of [...passing, after]) {
      const cell = document.createElement('span');
      cell.style.cssText = `display:block;height:${LINE}px;text-align:center`;
      cell.textContent = letter;
      strip.append(cell);
    }
    slot.append(strip);
    box.append(slot);

    if (passing.length === 0) continue;
    const timing = { duration: ROLL_MS, delay: i * NEXT_LETTER_MS, easing: 'cubic-bezier(.3,.9,.3,1)', fill: 'backwards' };
    animations.push(
      strip.animate([{ transform: 'translateY(0)' }, { transform: `translateY(-${passing.length * LINE}px)` }], timing),
      slot.animate([{ width: `${widths.get(before)}px` }, { width: `${widths.get(after)}px` }], timing),
    );
  }

  let stopped = false;
  // Afterwards the plain word stands there again.
  Promise.all(animations.map(a => a.finished)).then(() => { if (!stopped) box.textContent = to; }, () => {});
  return () => { stopped = true; animations.forEach(a => a.cancel()); };
};

const RollingTitle = ({ text }) => {
  const boxRef = useRef(null);
  const shownRef = useRef(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const from = shownRef.current;
    shownRef.current = text;
    const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (from === null || from === text || isCalm || !box.animate) {
      box.textContent = text;
      return;
    }
    return roll(box, from, text);
  }, [text]);

  return (
    <h1 className="top-bar-title" aria-label={text}>
      <span ref={boxRef} className="top-bar-title-letters" aria-hidden="true" />
    </h1>
  );
};

export default RollingTitle;
