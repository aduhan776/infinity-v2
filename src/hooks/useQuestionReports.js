import { useCallback, useEffect, useRef, useState } from 'react';
import useBackClose from './useBackClose';
import { loadMyReportedKeys } from '../utils/questionReports';

// --- 🚩 REPORT WINDOW + "ALREADY REPORTED" FLAGS FOR ONE SCREEN ---
//   active   questions are on screen: load what this student reported before
//   blocked  the screen is busy (e.g. submitting the test): keep the window shut
// Returns:
//   isReported(key)   key from reportKey() in utils/questionReports.js
//   target            what the open window is about, or null when it is closed
//   open(target) / close()   Back closes the window too
//   markReported(key)
const useQuestionReports = (active, blocked = false) => {
  const [reportedKeys, setReportedKeys] = useState(() => new Set());
  const [chosen, setChosen] = useState(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    if (!active || loadedRef.current) return;
    loadedRef.current = true;
    loadMyReportedKeys()
      .then(keys => setReportedKeys(prev => new Set([...prev, ...keys])))
      // Not shown to the student: the server refuses a second report anyway.
      .catch(err => { loadedRef.current = false; console.warn('Could not load reported questions:', err); });
  }, [active]);

  const target = blocked ? null : chosen;
  const close = useCallback(() => setChosen(null), []);
  useBackClose(!!target, close);

  const markReported = useCallback((key) => setReportedKeys(prev => new Set(prev).add(key)), []);

  return { isReported: (key) => reportedKeys.has(key), target, open: setChosen, close, markReported };
};

export default useQuestionReports;
