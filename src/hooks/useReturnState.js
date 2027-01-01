import { useState } from 'react';
import { useNavigationType } from 'react-router-dom';

// 🔙 WHERE THE STUDENT WAS
// Opening a test or an analysis leaves the page, and with it everything that
// was opened on it. keep(state) remembers that right before leaving; when the
// student comes back with Back, the page starts with it again. Opened any other
// way (menu, link), the page starts fresh: `saved` is then null.
const kept = new Map();

export default function useReturnState(page) {
  const cameBack = useNavigationType() === 'POP';
  const [saved] = useState(() => (cameBack && kept.get(page)) || null);
  return { saved, keep: (state) => kept.set(page, state) };
}
