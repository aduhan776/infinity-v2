import { useRef } from 'react';

// --- 🔒 ONE AT A TIME ---
// const once = useOnce();
// onClick={once(save)}   -> a press while `save` is still running does nothing.
// A disabled button is not enough: it is only disabled after the next redraw.
// One `once` locks everything it wraps, so use one per group of buttons.
const useOnce = () => {
  const runningRef = useRef(false);
  return (action) => async (...args) => {
    if (runningRef.current) return;
    runningRef.current = true;
    try {
      return await action(...args);
    } finally {
      runningRef.current = false;
    }
  };
};

export default useOnce;
