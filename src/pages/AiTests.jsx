import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient'; 
import { authFetch } from '../utils/apiClient';
import { useUserData } from '../context/UserDataContext';
import useBackClose from '../hooks/useBackClose';
import TopicMatcher from '../components/TopicMatcher';
import ExamPicker from '../components/ExamPicker';
import SubjectPicker from '../components/SubjectPicker';

const ConfirmRow = ({ label, value }) => (
  <div className="ai-confirm-row" style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '10px 0', borderBottom: '1px solid #f1f5f9' }}>
    <span className="ai-confirm-label" style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.3px' }}>{label}</span>
    <span className="ai-confirm-value" style={{ fontSize: '0.9rem', color: '#0f172a', fontWeight: '700', textAlign: 'right' }}>{value}</span>
  </div>
);

// --- BRAND ACCENT (same indigo used across the app — single source of truth) ---
const ACCENT = '#7065BA';

// Error text when /api/pool/get-questions answers { insufficientCredits: true }.
const neuxShortMessage = (data) => (
  typeof data.required === 'number' && typeof data.available === 'number'
    ? `This test needs ${data.required} NEUX and you have ${data.available}.`
    : "You do not have enough NEUX for this test."
);

// 🆕 Shown whenever a Subjective question type is picked. Subjective questions
// cost twice as much quota as Objective ones (generation plus image evaluation
// and written feedback), and that has to be stated before the student commits
// to the run rather than discovered afterwards on the balance.
const SubjectiveCostNote = () => (
  <div style={{
    display: 'flex', alignItems: 'center', gap: '7px',
    background: '#fef3c7', border: '1px solid #fde68a',
    borderRadius: '8px', padding: '8px 11px', marginTop: '6px', marginBottom: '10px'
  }}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#92400e" strokeWidth="2.5" strokeLinecap="round" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
    <span style={{ color: '#92400e', fontSize: '0.76rem', fontWeight: '600', lineHeight: '1.4' }}>
      Subjective questions use 2 NEUX each (Objective use 1).
    </span>
  </div>
);

// Language note for the Topic Wise and Customized Test forms (there is no
// language picker: the engine serves English, and the Hindi subject in Hindi).
const LanguageNote = () => (
  <p style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: '500', margin: '0 0 12px 0', lineHeight: '1.4' }}>
    Questions are in English (Hindi subject in Hindi). Hindi-medium is coming soon.
  </p>
);

const AiTests = ({ onStartTest }) => {
  const [view, setView] = useState('selection'); // selection, config-full, config-topic, confirm-full, confirm-topic, ai-summary
  const [aiTestDetails, setAiTestDetails] = useState(null);
  const [loading, setLoading] = useState(false); 
  const [loadingMessage, setLoadingMessage] = useState(''); 
  const [cooldown, setCooldown] = useState(0); 

  // 🚨 SYNCHRONOUS MUTEX LOCK REF TO CUT-OFF MULTI-TAP CLICK FLOODS
  const processingRef = useRef(false);

  // --- COMMON METADATA STATES ---
  const [testTitle, setTestTitle] = useState('');
  const [globalTime, setGlobalTime] = useState('');

  // --- NEW QUESTION ENGINE: exam, subject and topic choices ---
  // Exams come from ExamPicker ({ id, displayName } | null; id is null for a
  // typed exam that is not in our list). Topics come from TopicMatcher (a
  // match-topic option or an off-syllabus { kind: 'offSyllabus', subject, text }).
  const [topicExam, setTopicExam] = useState(null);
  const [topicSubject, setTopicSubject] = useState(''); // '' = any subject
  const [topicOption, setTopicOption] = useState(null);
  const [fullExam, setFullExam] = useState(null);       // optional for the Customized Test
  const [fullTopicOption, setFullTopicOption] = useState(null); // Single Flat Paper
  const [secTopicOption, setSecTopicOption] = useState(null);   // section being added / edited
  const [secFormKey, setSecFormKey] = useState(0);      // remounts the section TopicMatcher on save / edit / cancel
  // Subjects from GET /api/pool/taxonomy (loaded once, when a Topic or Customized form opens).
  const [poolSubjects, setPoolSubjects] = useState([]);
  const [poolTaxonomy, setPoolTaxonomy] = useState([]); // full taxonomy subjects (with aliases) for SubjectPicker
  const [poolSubjectsError, setPoolSubjectsError] = useState('');
  const poolTaxonomyLoadedRef = useRef(false);

  // --- SWITCH TO ENABLE/DISABLE SECTIONS INSIDE FULL TEST MODE ---
  const [fullHasSections, setFullHasSections] = useState(false); 

  // --- FULL TEST FLOW: FLAT SINGLE PAPER CONFIG STATES ---
  const [fullQCount, setFullQCount] = useState('');
  const [fullDuration, setFullDuration] = useState('');
  const [fullType, setFullType] = useState('Objective');
  const [fullMarks, setFullMarks] = useState('2.0');
  const [fullNeg, setFullNeg] = useState('0.5');

  // --- FULL TEST FLOW: MULTI-SECTIONS ACCUMULATOR ---
  const [aiSections, setAiSections] = useState([]); 
  const [editingSecIdx, setEditingSecIdx] = useState(null); 
  const [secName, setSecName] = useState('');
  const [secTime, setSecTime] = useState('');
  const [secQCount, setSecQCount] = useState('');
  const [secMarks, setSecMarks] = useState('2.0');
  const [secNeg, setSecNeg] = useState('0.5');
  const [secType, setSecType] = useState('Objective');
  const [hasSectionalTiming, setHasSectionalTiming] = useState(true);

  // --- TOPIC TEST FLOW: DIRECT CONFIG STATES ---
  const [topicQCount, setTopicQCount] = useState('');
  const [topicMarks, setTopicMarks] = useState('2.0');
  const [topicNeg, setTopicNeg] = useState('0.5');
  const [topicType, setTopicType] = useState('Objective');

  // --- STANDARD MOCK TEST (official exam-pattern presets) ---
  // Its own state only: it never reads or writes the Customized Test form
  // (testTitle, full*, aiSections, sec*, ...). A loaded pattern is shown as an
  // editable summary and handed to handleGenerateFullTest as a blueprint.
  const [qsQuery, setQsQuery] = useState('');
  const [qsMatch, setQsMatch] = useState(''); // '', 'single', 'multiple', 'none'
  const [qsResults, setQsResults] = useState([]);
  const [qsSearching, setQsSearching] = useState(false);
  const [qsError, setQsError] = useState('');
  const [qsList, setQsList] = useState([]);
  const [qsListLoading, setQsListLoading] = useState(false);
  const [qsListError, setQsListError] = useState('');
  const [qsPatternLoading, setQsPatternLoading] = useState(false);
  const [presetPattern, setPresetPattern] = useState(null);
  const [presetEdits, setPresetEdits] = useState([]); // per section: { questions, timeMin, marks, neg } as strings
  // Choice groups (e.g. SSC GD Part D: English OR Hindi): { [choiceGroup]: chosen section key, '' = not chosen yet }
  const [presetChoices, setPresetChoices] = useState({});
  const [presetCreditsAvailable, setPresetCreditsAvailable] = useState(null);
  const [presetCreditsRequired, setPresetCreditsRequired] = useState(null); // NEUX the official pattern costs (from the backend)
  const [presetTotalDuration, setPresetTotalDuration] = useState(''); // whole-paper time, used when the pattern has no sectional timing
  const [stdTitle, setStdTitle] = useState('');
  const qsDebounceRef = useRef(null);
  const qsSearchReqRef = useRef(0);   // only the latest search response is used
  const qsPatternReqRef = useRef(0);  // only the latest pattern load is used
  const qsListLoadedRef = useRef(false);
  // AI lookup for exams the table doesn't have (POST /api/exam-patterns/ai-lookup).
  const [qsResultsSource, setQsResultsSource] = useState('table'); // who produced qsResults: 'table' | 'ai'
  const [qsAiLoading, setQsAiLoading] = useState(false);
  const [qsAiQuery, setQsAiQuery] = useState('');     // the query the AI lookup ran for (shown in messages)
  const [qsAiOptions, setQsAiOptions] = useState([]); // round-1 "Which one do you mean?" options
  const [qsAiStatus, setQsAiStatus] = useState('');   // '' | 'not_found' | 'limit' | 'error'
  const qsAiTimerRef = useRef(null);  // pending automatic lookup (1000 ms after a table 'none')
  const qsAiReqRef = useRef(0);       // only the latest AI lookup response is used
  const qsAiLastRef = useRef(null);   // last lookup sent: { key, q, round, skipTable, data }
  const qsViewRef = useRef(view);     // current view, for the delayed automatic lookup
  const qsFormTopRef = useRef(null);      // top of the Standard Mock form (scroll target after Clear)
  const qsSearchInputRef = useRef(null);  // "Search exam" input (focused after Clear)
  useEffect(() => { qsViewRef.current = view; }, [view]);

  // --- 🆕 NEUX BALANCE (AI Labs bills per question: Objective = 1 NEUX, Subjective = 2 NEUX) ---
  // The balance comes from the shared user data
  // context, which calls /api/credits once per authenticated user instead of
  // on every visit to this page. Deductions below push the new balance straight
  // into that context, so the badge still updates instantly, with no re-fetch.
  const {
    neux_balance: neuxBalance, // null = not loaded yet
    updateNeuxBalance
  } = useUserData();

  // 🆕 Charge for a finished generation run. Called only after everything
  // generated successfully — a run that fails partway through costs nothing.
  // Counts come from the questions actually produced, and Subjective
  // questions count double (see the backend route for the reasoning).
  const chargeForGeneratedTest = async (testId, testTitle, objectiveCount, subjectiveCount) => {
    try {
      const response = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/ailabs/deduct-credit`, {
        method: 'POST',
        body: JSON.stringify({ testId, testTitle, objectiveCount, subjectiveCount })
      });
      const data = await response.json();
      if (data.success && typeof data.neuxBalance === 'number') {
        // Local-only update — the backend already charged the account, so the
        // shared context just takes the authoritative new balance it returned.
        updateNeuxBalance(data.neuxBalance);
      }
    } catch (err) {
      // Non-blocking: never block the student from using a test they've already been given.
      console.warn("Could not deduct AI Labs NEUX (non-blocking):", err);
    }
  };

  // 🧭 Persist the generated test server-side as an unattempted placeholder,
  // so it's reachable from any device and the ledger's `reference` always
  // resolves to a real row. This is now the ONLY copy of the test's
  // structure (IndexedDB was removed), so a failure here must stop the
  // flow — it is NOT caught/swallowed, it propagates to the caller so the
  // generation run is treated as failed and the student isn't charged for
  // a test that has nowhere to live.
  const saveGeneratedTestToCloud = async (testId, title, questionIds, testStructure) => {
    const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/ailabs/save-generated-test`, {
      method: 'POST',
      body: JSON.stringify({ testId, title, questionIds, testStructure })
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.error || "Could not save the generated test. Please try again.");
    }
  };

  // 🆕 Ask the server whether the whole paper is affordable before building
  // any of it. get-questions also gates each batch, but a long paper would then
  // fail partway through — this makes it all-or-nothing, and tells the
  // student up front. Returns true if generation should proceed.
  const ensureEnoughCredits = async (objectiveCount, subjectiveCount) => {
    try {
      const res = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/ailabs/check-credits`, {
        method: 'POST',
        body: JSON.stringify({ objectiveCount, subjectiveCount })
      });
      const data = await res.json();
      if (!data.success) return true; // check itself failed — let get-questions be the gate

      if (!data.sufficient) {
        updateNeuxBalance(data.available);
        alert(
          `You do not have enough NEUX.\n\n` +
          `This test needs ${data.required} NEUX and you have ${data.available}.\n\n` +
          `Subjective questions use 2 NEUX each, Objective use 1.`
        );
        return false;
      }
      return true;
    } catch (err) {
      console.warn("NEUX pre-check failed (non-blocking):", err);
      return true; // get-questions still enforces server-side
    }
  };

  // 🆕 Counts questions by type across both flat and sectional structures.
  const countQuestionsByType = (structure) => {
    let objectiveCount = 0;
    let subjectiveCount = 0;

    const tally = (list) => {
      (list || []).forEach(q => {
        if (q.type === 'Subjective') subjectiveCount += 1;
        else objectiveCount += 1;
      });
    };

    if (Array.isArray(structure.sections)) {
      structure.sections.forEach(sec => tally(sec.questions));
    } else {
      tally(structure.questions_list);
    }

    return { objectiveCount, subjectiveCount };
  };

  // 🆕 Flattens every question id out of a structure, for the placeholder row.
  const collectQuestionIds = (structure) => {
    if (Array.isArray(structure.sections)) {
      return structure.sections.flatMap(sec => (sec.questions || []).map(q => q.id).filter(Boolean));
    }
    return (structure.questions_list || []).map(q => q.id).filter(Boolean);
  };

  useEffect(() => {
    if (cooldown <= 0) return;
    const intervalInstance = setInterval(() => {
      setCooldown(prev => prev - 1);
    }, 1000);
    return () => clearInterval(intervalInstance);
  }, [cooldown]);

  // Subject list for the Topic Wise subject dropdown and the off-syllabus
  // subject pickers. Loaded once, the first time either form opens; a failed
  // load is retried the next time one opens.
  useEffect(() => {
    if (view !== 'config-topic' && view !== 'config-full') return;
    if (poolTaxonomyLoadedRef.current) return;
    poolTaxonomyLoadedRef.current = true;
    authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/taxonomy`)
      .then(res => res.json())
      .then(data => {
        if (data && data.success && Array.isArray(data.subjects)) {
          setPoolSubjects(data.subjects.map(s => s.subject).filter(Boolean));
          setPoolTaxonomy(data.subjects);
          setPoolSubjectsError('');
        } else {
          poolTaxonomyLoadedRef.current = false;
          setPoolSubjectsError((data && data.error) || 'Could not load the subject list.');
        }
      })
      .catch(() => {
        poolTaxonomyLoadedRef.current = false;
        setPoolSubjectsError('Could not load the subject list.');
      });
  }, [view]);

  // Reads a backend JSON response. Never executes response text. Valid JSON
  // can fail the backslash cleanup (e.g. LaTeX like "\\alpha"), so it retries
  // with plain JSON.parse: the whole text, then only the {...} part, then the
  // {...} part with the same cleanup.
  const readJsonResponse = async (response) => {
    const rawText = await response.text();
    const fixSlashes = (t) => t.replace(/\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})/g, "\\\\");
    const isolated = rawText.substring(rawText.indexOf('{'), rawText.lastIndexOf('}') + 1);
    for (const candidate of [fixSlashes(rawText), rawText, isolated, fixSlashes(isolated)]) {
      try { return JSON.parse(candidate); } catch { /* try the next candidate */ }
    }
    console.log("🚨 --- INFINITY CRIME SCENE INSPECTION --- 🚨");
    console.log("Raw Response Dump:", rawText);
    throw new Error(`Data format corrupted. Backend response can't be parsed.`);
  };

  // ======================================================================
  // 🧭 STANDARD MOCK: one section from the new question engine
  // POST /api/pool/get-questions { source: 'mock', examPatternId, sectionKey }
  // The backend picks the subjects, chapters and level from the exam's
  // syllabus — the frontend only says which section and how many.
  // Up to 25 per call, so a GA section's subject weights split cleanly.
  // servedIds is shared across the whole paper (no repeats between batches).
  // Returns { questions, notAvailable }.
  // ======================================================================
  const fetchMockSectionQuestions = async (sec, sectionNo, sectionTotal, servedIds) => {
    const target = parseInt(sec.qCount);
    const collected = [];
    let calls = 0;
    const maxCalls = Math.ceil(target / 25) + 2; // a little room if a batch comes back short

    while (collected.length < target && calls < maxCalls) {
      calls += 1;
      const batch = Math.min(25, target - collected.length);
      setLoadingMessage(`Section ${sectionNo} of ${sectionTotal} · ${sec.name}: questions ${collected.length + 1}–${collected.length + batch}... Please wait`);

      const response = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/get-questions`, {
        method: 'POST',
        body: JSON.stringify({
          source: 'mock',
          examPatternId: sec.presetPatternId,
          sectionKey: sec.sectionKey,
          count: batch,
          type: 'Objective',
          origin: 'ailabs',
          excludeIds: servedIds.slice(-600)
        })
      });
      const data = await readJsonResponse(response);

      if (data && data.notAvailable) return { questions: [], notAvailable: true };
      if (data && data.insufficientCredits) {
        updateNeuxBalance(data.available ?? 0);
        throw new Error(neuxShortMessage(data));
      }
      if (!data || !data.success) throw new Error((data && data.error) || `Could not build the "${sec.name}" section.`);
      const got = Array.isArray(data.questions) ? data.questions : [];
      if (got.length === 0) break;

      for (const q of got) {
        servedIds.push(q.id);
        collected.push({
          id: q.id,
          type: 'Objective',
          question: q.question,
          options: q.options || ["Option A", "Option B", "Option C", "Option D"],
          correct: null,
          marks: `+${parseFloat(sec.marks || 2.0).toFixed(1)}`,
          neg: `-${parseFloat(sec.neg || 0.5).toFixed(2)}`,
          explanation: null,
          subject: q.subject || null,
          topic: q.topic || null
        });
      }
    }

    if (collected.length === 0) throw new Error(`Could not build the "${sec.name}" section. Please try again.`);
    return { questions: collected, notAvailable: false };
  };

  // Where practice questions come from, as get-questions fields: the chapters
  // of a match-topic option, or a topic outside our syllabus list.
  const practiceTarget = (option) => (
    option && option.kind === 'offSyllabus'
      ? { offSyllabus: { subject: option.subject, text: option.text } }
      : { subtopicIds: (option && option.subtopicIds) || [] }
  );

  // ======================================================================
  // 🧭 TOPIC WISE / CUSTOMIZED TEST: practice questions from the new engine
  // POST /api/pool/get-questions { source: 'practice', subtopicIds | offSyllabus, examPatternId? }
  // The exam (if one was picked from our list) decides the syllabus level on
  // the backend; the frontend never sends a level.
  // Up to 25 per call. servedIds can be shared across a whole paper so
  // sections never repeat each other's questions.
  // progressLabel: shown before the question range in the loading message.
  // ======================================================================
  const fetchPracticeQuestions = async ({ subtopicIds, offSyllabus, examPatternId, count, type, marks, neg, progressLabel = '', servedIds = [] }) => {
    const target = parseInt(count);
    const collected = [];
    let calls = 0;
    const maxCalls = Math.ceil(target / 25) + 2; // a little room if a batch comes back short

    while (collected.length < target && calls < maxCalls) {
      calls += 1;
      const batch = Math.min(25, target - collected.length);
      const range = `${collected.length + 1}–${collected.length + batch}`;
      setLoadingMessage(progressLabel
        ? `${progressLabel}: questions ${range}... Please wait`
        : `Generating Questions ${range}... Please wait`);

      const body = {
        source: 'practice',
        ...(offSyllabus ? { offSyllabus } : { subtopicIds }),
        count: batch,
        type,
        origin: 'ailabs',
        excludeIds: servedIds.slice(-600)
      };
      if (examPatternId) body.examPatternId = examPatternId;

      const response = await authFetch(`${import.meta.env.VITE_API_BASE_URL}/api/pool/get-questions`, {
        method: 'POST',
        body: JSON.stringify(body)
      });
      const data = await readJsonResponse(response);

      if (data && data.insufficientCredits) {
        // The pre-check should normally catch this before any batch runs;
        // reaching it here means the balance changed mid-generation.
        updateNeuxBalance(data.available ?? 0);
        throw new Error(neuxShortMessage(data));
      }
      if (data && data.upstreamBusy) throw new Error(data.error || "The question service is busy. Please try again in a minute.");
      if (!data || !data.success) throw new Error((data && data.error) || "Could not get questions for this topic.");
      const got = Array.isArray(data.questions) ? data.questions : [];
      if (got.length === 0) break;

      for (const q of got) {
        servedIds.push(q.id);
        // 🔒 Secure Test Delivery: 'correct'/'explanation' are unknown here —
        // the backend never sends them at generation time; TestPortal fills
        // them in after grading.
        if ((q.type || type) === 'Subjective') {
          collected.push({
            id: q.id,
            type: 'Subjective',
            question: q.question,
            marks: `+${parseFloat(marks || 10.0).toFixed(1)}`,
            neg: "0",
            explanation: q.explanation || "Model marking structure synced.",
            subject: q.subject || null,
            topic: q.topic || null
          });
        } else {
          collected.push({
            id: q.id,
            type: 'Objective',
            question: q.question,
            options: q.options || ["Option A", "Option B", "Option C", "Option D"],
            correct: null,
            marks: `+${parseFloat(marks || 2.0).toFixed(1)}`,
            neg: `-${parseFloat(neg || 0.5).toFixed(2)}`,
            explanation: null,
            subject: q.subject || null,
            topic: q.topic || null
          });
        }
      }
    }

    if (collected.length === 0) throw new Error("No questions could be found for this topic. Please try a different topic.");
    return collected;
  };

  const openFullConfirm = () => {
    if (!testTitle.trim()) { alert("Please enter a test title to continue."); return; }
    if (fullHasSections) {
      if (aiSections.length === 0) { alert("Please add at least one section to build the test blueprint."); return; }
      if (aiSections.some(sec => !sec.topicOption)) { alert("Every section needs a subject or topic. Please edit the sections that are missing one."); return; }
    } else {
      if (!fullTopicOption) { alert("Please enter a subject or topic and pick it from the list (press Check)."); return; }
      if (!fullQCount || !fullDuration) { alert("Please enter the question count and duration."); return; }
    }
    setView('confirm-full');
  };

  const openTopicConfirm = () => {
    if (!topicExam || !topicExam.displayName.trim()) { alert("Target exam name is mandatory."); return; }
    if (!topicOption) { alert("Please enter a topic and pick it from the list (press Check) to continue."); return; }
    if (!topicQCount || !globalTime) { alert("Please enter the question count and duration."); return; }
    setView('confirm-topic');
  };

  const handleGenerateFullTest = async (blueprint) => {
    // Customized Test calls this with NO argument and uses its form state, exactly as before.
    // Standard Mock Test passes its own blueprint, so it never touches the Customized Test form.
    const bp = blueprint && blueprint.isStandardMock ? blueprint : null;
    const title = bp ? bp.title : testTitle;
    // No difficulty on either path: the level comes from the exam's syllabus
    // (Customized Test: the optional exam picked in ExamPicker).
    const examPatternId = bp ? null : (fullExam && fullExam.id) || null;
    const hasSections = bp ? true : fullHasSections;
    const sections = bp ? bp.sections : aiSections;
    const sectionalTiming = bp ? bp.hasSectionalTiming : hasSectionalTiming;
    const titleLabel = bp ? 'AI Standard Mock' : 'AI Full Mock';

    if (processingRef.current) return;
    if (!title.trim()) { alert("Please enter a test title to continue."); return; }
    if (cooldown > 0) { alert(`Server cooldown active. Please wait ${cooldown} seconds.`); return; }
    
    processingRef.current = true; 
    setLoading(true);
    setLoadingMessage("Initializing Project Infinity Mock Pipeline...");
    
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert("Your session expired. Please log in again to continue.");
        setLoading(false); processingRef.current = false; return;
      }

      const generatedTestId = "AI-FULL-" + Date.now();
      let finalStructure = {
        id: generatedTestId,
        title: `${titleLabel}: ${title}`,
      };

      // 💳 Price the whole paper up front — Subjective questions cost double,
      // and in a sectional paper each section carries its own type.
      let plannedObjective = 0;
      let plannedSubjective = 0;
      if (hasSections) {
        sections.forEach(sec => {
          const n = parseInt(sec.qCount) || 0;
          if (sec.type === 'Subjective') plannedSubjective += n;
          else plannedObjective += n;
        });
      } else {
        const n = parseInt(fullQCount) || 0;
        if (fullType === 'Subjective') plannedSubjective += n;
        else plannedObjective += n;
      }

      if (!(await ensureEnoughCredits(plannedObjective, plannedSubjective))) {
        setLoading(false); processingRef.current = false; return;
      }

      if (hasSections) {
        if (sections.length === 0) { alert("Please add at least one section to build the test blueprint."); setLoading(false); processingRef.current = false; return; }
        
        const compiledSections = [];
        const skippedSections = [];  // Standard Mock: sections we can't practise yet (typing, physical...)
        const shortSections = [];    // sections that came back with fewer questions
        const mockServedIds = [];    // Standard Mock: every id served so far in this paper
        const practiceServedIds = []; // Customized Test: every id served so far in this paper

        for (const [secIdx, sec] of sections.entries()) {
          // Standard Mock sections go to the new engine with just the exam
          // pattern + section key; the backend picks subjects, chapters and level.
          if (bp) {
            const { questions: mockQuestions, notAvailable } = await fetchMockSectionQuestions(sec, secIdx + 1, sections.length, mockServedIds);
            if (notAvailable) { skippedSections.push(sec.name); continue; }
            if (mockQuestions.length < parseInt(sec.qCount)) shortSections.push(`${sec.name} (${mockQuestions.length} of ${parseInt(sec.qCount)})`);
            compiledSections.push({
              name: sec.name,
              time: parseInt(sec.time),
              language: sec.language,
              questions: mockQuestions
            });
            continue;
          }

          // Customized Test sections: practice questions for the section's
          // chosen subject / topic (the section name is only its heading).
          if (!sec.topicOption) throw new Error(`Section "${sec.name}" has no subject or topic. Please edit it and pick one.`);
          const sectionalQuestions = await fetchPracticeQuestions({
            ...practiceTarget(sec.topicOption),
            examPatternId,
            count: parseInt(sec.qCount),
            type: sec.type,
            marks: sec.marks,
            neg: sec.neg,
            progressLabel: `Section ${secIdx + 1} of ${sections.length} · ${sec.name}`,
            servedIds: practiceServedIds
          });
          if (sectionalQuestions.length < parseInt(sec.qCount)) shortSections.push(`${sec.name} (${sectionalQuestions.length} of ${parseInt(sec.qCount)})`);
          compiledSections.push({
            name: sec.name,
            time: parseInt(sec.time),
            questions: sectionalQuestions
          });
        }

        if (compiledSections.length === 0) {
          throw new Error("None of this exam's sections can be practised yet, so no test was created. You were not charged.");
        }

        // Totals come from what was actually built (a skipped or short section
        // must not inflate the paper's question count or timer).
        finalStructure.time = compiledSections.reduce((acc, s) => acc + s.time, 0);
        finalStructure.questions = compiledSections.reduce((acc, s) => acc + s.questions.length, 0);
        finalStructure.hasSectionalTiming = sectionalTiming;
        finalStructure.sections = compiledSections;
        finalStructure.mode = bp ? 'Standard Mock (exam pattern)' : 'Mixed / Sectional';

        if (skippedSections.length || shortSections.length) {
          const notes = [];
          if (skippedSections.length) notes.push(`Left out (practice not available yet): ${skippedSections.join(', ')}.`);
          if (shortSections.length) notes.push(`Fewer questions than asked: ${shortSections.join(', ')}.`);
          alert(`${notes.join('\n')}\n\nYou are only charged for the questions in your test.`);
        }

      } else {
        if (!fullQCount || !fullDuration) { alert("Please enter the question count and duration."); setLoading(false); processingRef.current = false; return; }
        
        const targetQCount = parseInt(fullQCount);
        const targetDuration = parseInt(fullDuration);

        if (!Number.isFinite(targetQCount) || targetQCount <= 0) {
          alert("Question count must be a positive number greater than 0.");
          setLoading(false); processingRef.current = false; return;
        }
        if (!Number.isFinite(targetDuration) || targetDuration <= 0) {
          alert("Duration must be a positive number greater than 0.");
          setLoading(false); processingRef.current = false; return;
        }
        if (targetQCount > 100) { alert("Maximum limit is 100 questions for a single paper flat configuration."); setLoading(false); processingRef.current = false; return; }
        
        if (!fullTopicOption) { alert("Please enter a subject or topic and pick it from the list (press Check)."); setLoading(false); processingRef.current = false; return; }

        const flatPaperQuestionsList = await fetchPracticeQuestions({
          ...practiceTarget(fullTopicOption),
          examPatternId,
          count: targetQCount,
          type: fullType,
          marks: fullMarks,
          neg: fullNeg
        });
        if (flatPaperQuestionsList.length < targetQCount) {
          alert(`Only ${flatPaperQuestionsList.length} of ${targetQCount} questions were available for "${fullTopicOption.label}".\n\nYou are only charged for the questions in your test.`);
        }

        finalStructure.time = parseInt(fullDuration);
        finalStructure.questions = flatPaperQuestionsList.length;
        finalStructure.hasSectionalTiming = false;
        finalStructure.questions_list = flatPaperQuestionsList;
        finalStructure.mode = `${fullType} - Custom paper`;
      }

      setAiTestDetails(finalStructure);

      // 🧭 Supabase (ai_generated_tests) is now the ONLY place this test's
      // structure is persisted — IndexedDB was removed because it couldn't
      // survive a different device/browser, and inconsistent per-page store
      // definitions had already caused it to silently fail for some users.
      // This save must succeed before we charge credits or show the summary:
      // if it fails, there is no fallback copy anywhere, so the run has to
      // be treated as failed (and the student not charged) rather than
      // silently producing a test that can never be opened again.
      const { objectiveCount, subjectiveCount } = countQuestionsByType(finalStructure);
      await saveGeneratedTestToCloud(
        generatedTestId,
        finalStructure.title,
        collectQuestionIds(finalStructure),
        finalStructure
      );
      await chargeForGeneratedTest(generatedTestId, finalStructure.title, objectiveCount, subjectiveCount);

      setView('ai-summary');
    } catch (error) {
      console.error("Full Test Compilation Error:", error);
      alert(`Full Test Compilation Error:\n${error.message}`);
      setCooldown(15);
    } finally {
      setLoading(false);
      setLoadingMessage('');
      processingRef.current = false; 
    }
  };

  const handleGenerateTopicTest = async () => {
    if (processingRef.current) return;
    if (!topicExam || !topicExam.displayName.trim()) { alert("Target exam name is mandatory."); return; }
    if (!topicOption) { alert("Please enter a topic and pick it from the list (press Check) to continue."); return; }
    if (!topicQCount || !globalTime) { alert("Please enter the question count and duration."); return; }
    
    const targetQCount = parseInt(topicQCount);
    const targetDuration = parseInt(globalTime);

    if (!Number.isFinite(targetQCount) || targetQCount <= 0) {
      alert("Question count must be a positive number greater than 0.");
      return;
    }
    if (!Number.isFinite(targetDuration) || targetDuration <= 0) {
      alert("Duration must be a positive number greater than 0.");
      return;
    }
    if (cooldown > 0) { alert(`Server cooldown active. Please wait ${cooldown} seconds.`); return; }
    
    if (targetQCount > 100) {
      alert("Maximum limit is 100 questions for topic drill modes execution.");
      return;
    }
    
    processingRef.current = true;
    setLoading(true);
    setLoadingMessage("Assembling Drill Tracks Layout...");

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert("Your session expired. Please log in again to continue.");
        setLoading(false); processingRef.current = false; return;
      }

      // 💳 Price the drill up front — all questions share one type here.
      const plannedObjective = topicType === 'Subjective' ? 0 : targetQCount;
      const plannedSubjective = topicType === 'Subjective' ? targetQCount : 0;
      if (!(await ensureEnoughCredits(plannedObjective, plannedSubjective))) {
        setLoading(false); processingRef.current = false; return;
      }

      const topicQuestionsList = await fetchPracticeQuestions({
        ...practiceTarget(topicOption),
        examPatternId: topicExam.id || null, // only an exam picked from our list has an id
        count: targetQCount,
        type: topicType,
        marks: topicMarks,
        neg: topicNeg
      });
      if (topicQuestionsList.length < targetQCount) {
        alert(`Only ${topicQuestionsList.length} of ${targetQCount} questions were available for "${topicOption.label}".\n\nYou are only charged for the questions in your test.`);
      }

      const generatedTestId = "AI-TOPIC-" + Date.now();
      const topicStructure = {
        id: generatedTestId,
        title: `AI Drill: ${topicOption.label} (${topicExam.displayName.trim()})`,
        time: targetDuration,
        questions: topicQuestionsList.length,
        hasSectionalTiming: false,
        questions_list: topicQuestionsList,
        mode: `${topicType} - Topic practice`
      };

      setAiTestDetails(topicStructure);

      // 🧭 Same as the Full Mock path — Supabase is the only persistence,
      // and it must succeed before the student is charged.
      const { objectiveCount, subjectiveCount } = countQuestionsByType(topicStructure);
      await saveGeneratedTestToCloud(
        generatedTestId,
        topicStructure.title,
        collectQuestionIds(topicStructure),
        topicStructure
      );
      await chargeForGeneratedTest(generatedTestId, topicStructure.title, objectiveCount, subjectiveCount);

      setView('ai-summary');
    } catch (error) {
      console.error("AI Generation Error:", error);
      alert(`AI Topic Test Generation Error:\n${error.message}`);
      setCooldown(15);
    } finally {
      setLoading(false);
      setLoadingMessage('');
      processingRef.current = false; 
    }
  };

  const handleAddSectionToBlueprint = () => {
    if (!secName.trim() || !secTime || !secQCount) {
      alert("Please fill out section name, duration, and question count.");
      return;
    }
    if (!secTopicOption) {
      alert("Please enter the section's subject or topic and pick it from the list (press Check).");
      return;
    }
    const parsedSecTime = parseInt(secTime);
    const parsedSecQCount = parseInt(secQCount);
    if (!Number.isFinite(parsedSecTime) || parsedSecTime <= 0) {
      alert("Duration must be a positive number greater than 0.");
      return;
    }
    if (!Number.isFinite(parsedSecQCount) || parsedSecQCount <= 0) {
      alert("Question count must be a positive number greater than 0.");
      return;
    }
    if (editingSecIdx === null && aiSections.length >= 5) {
      alert("Maximum limit is 5 sections per test blueprint.");
      return;
    }
    if (parsedSecQCount > 50) {
      alert("Maximum limit is 50 questions per individual section bundle.");
      return;
    }

    const newSecObj = {
      name: secName.trim(),
      time: secTime,
      qCount: secQCount,
      marks: secMarks,
      neg: secType === 'Subjective' ? '0' : secNeg,
      type: secType,
      topicOption: secTopicOption
    };

    if (editingSecIdx !== null) {
      const updated = [...aiSections];
      updated[editingSecIdx] = newSecObj;
      setAiSections(updated);
      setEditingSecIdx(null);
    } else {
      setAiSections([...aiSections, newSecObj]);
    }

    setSecName('');
    setSecTime('');
    setSecQCount('');
    setSecTopicOption(null);
    setSecFormKey(k => k + 1);
  };

  // ======================================================================
  // STANDARD MOCK TEST: official exam-pattern presets
  // ======================================================================
  const QS_API = `${import.meta.env.VITE_API_BASE_URL}/api/exam-patterns`;

  // Editable copy of a pattern's sections (strings, so inputs can be cleared while typing).
  // A section without its own time gets a share of the paper's total duration.
  const makePresetEdits = (pattern) => {
    const sections = pattern.sections || [];
    const totalQ = sections.reduce((acc, s) => acc + (Number(s.questions) || 0), 0) || 1;
    return sections.map(s => {
      const ownTime = Number(s.timeMin);
      const time = Number.isFinite(ownTime) && ownTime > 0
        ? ownTime
        : Math.max(1, Math.round((Number(pattern.totalDurationMin) || 0) * (Number(s.questions) || 0) / totalQ));
      return {
        questions: String(s.questions ?? ''),
        timeMin: String(time),
        marks: String(s.marksPerQuestion ?? 0),
        neg: String(s.negativePerQuestion ?? 0)
      };
    });
  };

  // The official whole-paper time (falls back to the sum of section times if the pattern has none).
  const officialTotalDuration = (pattern) => {
    const total = Number(pattern.totalDurationMin);
    if (Number.isFinite(total) && total > 0) return String(total);
    return String(makePresetEdits(pattern).reduce((acc, e) => acc + Number(e.timeMin), 0));
  };

  // Splits a whole-paper time across sections in proportion to their question
  // counts: every section gets at least 1 minute and the parts add up to exactly
  // `total` (largest-remainder rounding). TestPortal times a non-sectional paper
  // as the sum of its section times, so the sum is what matters here.
  const splitDurationByQuestions = (total, counts) => {
    const n = counts.length;
    if (n === 0) return [];
    const spare = total - n; // validation guarantees total >= n
    const weights = counts.map(c => Math.max(0, Number(c) || 0));
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const exact = weights.map(w => (weightSum > 0 ? (spare * w) / weightSum : spare / n));
    const parts = exact.map(x => Math.floor(x));
    let left = spare - parts.reduce((a, b) => a + b, 0);
    const byRemainder = exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
    for (let k = 0; left > 0; k = (k + 1) % n, left--) parts[byRemainder[k].i] += 1;
    return parts.map(p => p + 1);
  };

  const isIntInRange = (v, min, max) => /^\d+$/.test(String(v).trim()) && Number(v) >= min && Number(v) <= max;
  const isNonNegNumber = (v) => String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
  const presetFieldValid = {
    questions: (v) => isIntInRange(v, 1, 200),
    timeMin: (v) => isIntInRange(v, 1, 300),
    marks: isNonNegNumber,
    neg: isNonNegNumber
  };

  // Choice groups: the student's last pick per exam + group is remembered on
  // this device, so the next mock of the same exam starts with it selected.
  const CHOICE_STORE_PREFIX = 'neux-section-choice';
  const loadRememberedChoices = (pattern) => {
    const sections = pattern.sections || [];
    const choices = {};
    for (const s of sections) {
      if (!s.choiceGroup || choices[s.choiceGroup] !== undefined) continue;
      let saved = null;
      try { saved = localStorage.getItem(`${CHOICE_STORE_PREFIX}:${pattern.id}:${s.choiceGroup}`); } catch { /* storage unavailable */ }
      const stillValid = saved && sections.some(x => x.choiceGroup === s.choiceGroup && x.key === saved);
      choices[s.choiceGroup] = stillValid ? saved : '';
    }
    return choices;
  };
  const choosePresetSection = (group, key) => {
    setPresetChoices(prev => ({ ...prev, [group]: key }));
    if (!presetPattern) return;
    try {
      if (key) localStorage.setItem(`${CHOICE_STORE_PREFIX}:${presetPattern.id}:${group}`, key);
    } catch { /* storage unavailable: the choice still works for this test */ }
  };

  const loadExamList = async () => {
    if (qsListLoadedRef.current) return;
    qsListLoadedRef.current = true;
    setQsListLoading(true);
    setQsListError('');
    try {
      const res = await authFetch(QS_API);
      const data = await res.json();
      if (data.success && Array.isArray(data.patterns)) {
        setQsList(data.patterns);
      } else {
        qsListLoadedRef.current = false; // try again next time the Standard Mock is opened
        setQsListError(data.error || 'Could not load the exam list.');
      }
    } catch {
      qsListLoadedRef.current = false;
      setQsListError('Could not load the exam list.');
    } finally {
      setQsListLoading(false);
    }
  };

  const loadPresetPattern = async (id) => {
    if (!id) return;
    const reqId = ++qsPatternReqRef.current;
    setQsPatternLoading(true);
    setQsError('');
    try {
      const res = await authFetch(`${QS_API}/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (reqId !== qsPatternReqRef.current) return;
      if (!data.success || !data.pattern || !Array.isArray(data.pattern.sections)) {
        setQsError(data.error || 'Could not load this exam pattern.');
        return;
      }
      setPresetPattern(data.pattern);
      setPresetChoices(loadRememberedChoices(data.pattern));
      setPresetEdits(makePresetEdits(data.pattern));
      setPresetTotalDuration(officialTotalDuration(data.pattern));
      const available = data.credits && typeof data.credits.available === 'number' ? data.credits.available : null;
      const required = data.credits && typeof data.credits.required === 'number' ? data.credits.required : null;
      setPresetCreditsAvailable(available);
      setPresetCreditsRequired(required);
      if (available !== null) updateNeuxBalance(available);
    } catch {
      if (reqId !== qsPatternReqRef.current) return;
      setQsError('Could not load this exam pattern.');
    } finally {
      if (reqId === qsPatternReqRef.current) setQsPatternLoading(false);
    }
  };

  // Drops any pending or in-flight AI lookup and clears what it showed.
  const cancelAiLookup = () => {
    clearTimeout(qsAiTimerRef.current);
    qsAiReqRef.current += 1;
    setQsAiLoading(false);
    setQsAiOptions([]);
    setQsAiStatus('');
  };

  // Shows an ai-lookup response. Round 2 is the last round, so options there count as not found.
  const applyAiResult = (data, round, fromCache) => {
    const results = Array.isArray(data.results) ? data.results : [];
    const options = Array.isArray(data.options) ? data.options : [];
    setQsMatch('');
    setQsResults([]);
    setQsAiOptions([]);
    setQsAiStatus('');
    if (data.match === 'single' && results[0]) {
      loadPresetPattern(results[0].id);
      if (!fromCache) {
        // The AI may have just created this exam: refresh the dropdown so it shows up there.
        qsListLoadedRef.current = false;
        loadExamList();
      }
    } else if (data.match === 'multiple' && results.length > 0) {
      setQsResultsSource('ai');
      setQsResults(results);
      setQsMatch('multiple');
    } else if (data.match === 'options' && round < 2 && options.length > 0) {
      setQsAiOptions(options);
    } else if (data.match === 'limit') {
      setQsAiStatus('limit');
    } else {
      setQsAiStatus('not_found');
    }
  };

  // force: repeat the lookup even if it is the same as the last one (the "Try again" button).
  const runAiLookup = async ({ q, round = 1, skipTable = false }, force = false) => {
    clearTimeout(qsAiTimerRef.current);
    const query = String(q || '').trim().slice(0, 80);
    if (query.length < 3) return;
    const key = `${query.toLowerCase()}|${round}|${skipTable ? 1 : 0}`;
    const last = qsAiLastRef.current;
    if (!force && last && last.key === key && last.data) {
      // Same lookup as last time: show its answer again instead of sending it twice.
      setQsAiQuery(query);
      applyAiResult(last.data, round, true);
      return;
    }
    const reqId = ++qsAiReqRef.current;
    qsAiLastRef.current = { key, q: query, round, skipTable, data: null };
    setQsAiQuery(query);
    setQsAiLoading(true);
    setQsAiStatus('');
    setQsAiOptions([]);
    setQsError('');
    try {
      const res = await authFetch(`${QS_API}/ai-lookup`, {
        method: 'POST',
        body: JSON.stringify(skipTable ? { q: query, round, skipTable: true } : { q: query, round })
      });
      let data = null;
      try { data = await res.json(); } catch { /* non-JSON error page: handled below */ }
      if (reqId !== qsAiReqRef.current) return;
      if (data && data.match === 'limit') {
        qsAiLastRef.current.data = data;
        applyAiResult(data, round, false);
        return;
      }
      if (!res.ok || !data || !data.success) {
        setQsMatch('');
        setQsAiStatus('error'); // 429 / 500 / 503: not remembered, so it can be retried
        return;
      }
      qsAiLastRef.current.data = data;
      applyAiResult(data, round, false);
    } catch {
      if (reqId !== qsAiReqRef.current) return;
      setQsMatch('');
      setQsAiStatus('error');
    } finally {
      if (reqId === qsAiReqRef.current) setQsAiLoading(false);
    }
  };

  const retryAiLookup = () => {
    const last = qsAiLastRef.current;
    if (last) runAiLookup({ q: last.q, round: last.round, skipTable: last.skipTable }, true);
  };

  // An AI option without a pattern: search for exactly that exam (round 2, the last round).
  const pickAiOption = (opt) => {
    if (opt.patternId) { loadPresetPattern(opt.patternId); return; }
    const label = String(opt.label || '').slice(0, 80);
    clearTimeout(qsDebounceRef.current);
    qsSearchReqRef.current += 1;
    setQsSearching(false);
    setQsQuery(label);
    runAiLookup({ q: label, round: 2 });
  };

  // Picking from the dropdown wins over any search or AI lookup still running.
  const pickFromExamList = (id) => {
    clearTimeout(qsDebounceRef.current);
    qsSearchReqRef.current += 1;
    setQsSearching(false);
    setQsMatch('');
    setQsResults([]);
    cancelAiLookup();
    loadPresetPattern(id);
  };

  // aiNow: Enter was pressed, so a table 'none' goes to the AI straight away
  // instead of after the extra 1000 ms wait.
  const runExamSearch = async (q, aiNow = false) => {
    const reqId = ++qsSearchReqRef.current;
    clearTimeout(qsAiTimerRef.current);
    setQsSearching(true);
    setQsError('');
    try {
      const res = await authFetch(`${QS_API}/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (reqId !== qsSearchReqRef.current) return;
      if (!data.success) {
        setQsMatch('');
        setQsResults([]);
        setQsError(data.error || 'Search failed. Please try again.');
        return;
      }
      const results = Array.isArray(data.results) ? data.results : [];
      const match = data.match || (results.length ? 'multiple' : 'none');
      setQsResultsSource('table');
      setQsMatch(match);
      setQsResults(results);
      if (data.match === 'single' && results[0]) loadPresetPattern(results[0].id);
      if (match === 'none' && q.length >= 3) {
        if (aiNow) {
          runAiLookup({ q, round: 1 });
        } else {
          // Only if nothing new was typed or searched in the meantime, and the
          // student is still on this screen (a lookup uses one of their daily ones).
          qsAiTimerRef.current = setTimeout(() => {
            if (reqId === qsSearchReqRef.current && qsViewRef.current === 'config-standard') runAiLookup({ q, round: 1 });
          }, 1000);
        }
      }
    } catch {
      if (reqId !== qsSearchReqRef.current) return;
      setQsMatch('');
      setQsResults([]);
      setQsError('Search failed. Please try again.');
    } finally {
      if (reqId === qsSearchReqRef.current) setQsSearching(false);
    }
  };

  // ~400 ms debounce; anything typed later invalidates an in-flight search.
  // Typing also cancels a pending AI lookup and makes an in-flight one stale.
  const handleQsQueryChange = (value) => {
    setQsQuery(value);
    clearTimeout(qsDebounceRef.current);
    qsSearchReqRef.current += 1;
    cancelAiLookup();
    const q = value.trim();
    if (q.length < 2) {
      setQsSearching(false);
      setQsMatch('');
      setQsResults([]);
      setQsError('');
      return;
    }
    qsDebounceRef.current = setTimeout(() => runExamSearch(q.slice(0, 80)), 400);
  };

  // Enter: search now (no debounce) and, if the table has nothing, ask the AI right away.
  const handleQsKeyDown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = qsQuery.trim();
    if (q.length < 2) return;
    clearTimeout(qsDebounceRef.current);
    cancelAiLookup();
    runExamSearch(q.slice(0, 80), true);
  };

  useEffect(() => () => { clearTimeout(qsDebounceRef.current); clearTimeout(qsAiTimerRef.current); }, []);

  // Clears every piece of Standard Mock state (search, pattern, edits, choices, title).
  const resetQuickSetup = () => {
    clearTimeout(qsDebounceRef.current);
    clearTimeout(qsAiTimerRef.current);
    qsSearchReqRef.current += 1;
    qsPatternReqRef.current += 1;
    qsAiReqRef.current += 1;
    qsAiLastRef.current = null;
    setQsResultsSource('table');
    setQsAiLoading(false);
    setQsAiQuery('');
    setQsAiOptions([]);
    setQsAiStatus('');
    setQsQuery('');
    setQsMatch('');
    setQsResults([]);
    setQsSearching(false);
    setQsError('');
    setQsPatternLoading(false);
    setPresetPattern(null);
    setPresetEdits([]);
    setPresetChoices({});
    setPresetCreditsAvailable(null);
    setPresetCreditsRequired(null);
    setPresetTotalDuration('');
    setStdTitle('');
  };

  // "Clear" on the summary: start the Standard Mock screen over. The exam
  // dropdown list (qsList / qsListLoadedRef) stays loaded.
  const clearStandardMock = () => {
    resetQuickSetup();
    if (qsFormTopRef.current) qsFormTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (qsSearchInputRef.current) qsSearchInputRef.current.focus({ preventScroll: true });
  };

  // Same as the Customized Test card's onClick on the selection screen.
  const openCustomizedTest = () => { setView('config-full'); setAiSections([]); setFullHasSections(false); setEditingSecIdx(null); };

  const updatePresetEdit = (idx, field, value) => {
    setPresetEdits(prev => prev.map((e, i) => (i === idx ? { ...e, [field]: value } : e)));
  };

  // Without sectional timing the paper has ONE timer: the per-section time is
  // ignored and the whole-paper presetTotalDuration is edited instead. It must
  // leave at least 1 minute per section, since it is split across them later.
  const presetIsSectional = Boolean(presetPattern && presetPattern.hasSectionalTiming);

  // Sections that are in the paper: every normal section, plus only the chosen
  // one of each choice group. Totals, checks and the blueprint use only these.
  const presetSections = presetPattern ? presetPattern.sections : [];
  const presetActiveIdx = presetSections
    .map((sec, i) => (!sec.choiceGroup || presetChoices[sec.choiceGroup] === sec.key ? i : -1))
    .filter(i => i >= 0);
  const presetChoicesComplete = presetSections.every(sec => !sec.choiceGroup || Boolean(presetChoices[sec.choiceGroup]));
  const presetActiveEdits = presetActiveIdx.map(i => presetEdits[i]).filter(Boolean);

  const presetTotalDurationValid = isIntInRange(presetTotalDuration, Math.max(1, presetActiveIdx.length), 300);
  const presetSectionFields = presetIsSectional ? ['questions', 'timeMin', 'marks', 'neg'] : ['questions', 'marks', 'neg'];

  // Live totals from the edited values (invalid entries count as 0).
  const presetSums = presetActiveEdits.reduce((acc, e) => {
    const q = presetFieldValid.questions(e.questions) ? Number(e.questions) : 0;
    const t = presetFieldValid.timeMin(e.timeMin) ? Number(e.timeMin) : 0;
    const m = presetFieldValid.marks(e.marks) ? Number(e.marks) : 0;
    return { questions: acc.questions + q, marks: acc.marks + q * m, duration: acc.duration + t };
  }, { questions: 0, marks: 0, duration: 0 });
  const presetTotals = {
    ...presetSums,
    duration: presetIsSectional ? presetSums.duration : (presetTotalDurationValid ? Number(presetTotalDuration) : 0)
  };
  const presetEditsValid = presetActiveEdits.length > 0
    && presetActiveEdits.every(e => presetSectionFields.every(f => presetFieldValid[f](e[f])))
    && (presetIsSectional || presetTotalDurationValid);
  const presetCreditsHave = neuxBalance ?? presetCreditsAvailable;
  // NEUX this mock costs. The backend's credits.required prices the official
  // pattern; once the student changes question counts that figure no longer
  // applies, so fall back to the edited count (mock questions are Objective, 1 NEUX each).
  const presetOfficialQuestions = presetActiveIdx.reduce((acc, i) => acc + (Number(presetSections[i].questions) || 0), 0);
  const presetNeuxNeeded = typeof presetCreditsRequired === 'number' && presetTotals.questions === presetOfficialQuestions
    ? presetCreditsRequired
    : presetTotals.questions;
  const presetNotEnoughCredits = typeof presetCreditsHave === 'number' && presetCreditsHave < presetNeuxNeeded;
  const presetCanContinue = Boolean(presetPattern) && presetChoicesComplete && presetEditsValid && !presetNotEnoughCredits;

  const openStandardConfirm = () => {
    if (!presetCanContinue) return;
    setView('confirm-standard');
  };

  // The Standard Mock's own blueprint for handleGenerateFullTest: ordinary
  // section entries plus the exam pattern id + section key the engine needs.
  // Only the sections in the paper (chosen alternative of each choice group).
  // Non-sectional patterns split the one whole-paper time across sections so
  // the section times add up to it exactly (TestPortal's single timer is that sum).
  const buildStandardBlueprint = () => {
    const sectionTimes = presetIsSectional
      ? presetActiveEdits.map(e => Number(e.timeMin))
      : splitDurationByQuestions(Number(presetTotalDuration), presetActiveEdits.map(e => Number(e.questions)));
    return {
      isStandardMock: true,
      title: stdTitle.trim() || presetPattern.displayName,
      hasSectionalTiming: Boolean(presetPattern.hasSectionalTiming),
      sections: presetActiveIdx.map((secIdx, n) => {
        const section = presetPattern.sections[secIdx];
        const e = presetEdits[secIdx];
        return {
          name: section.name,
          time: String(sectionTimes[n]),
          qCount: String(Number(e.questions)),
          marks: String(Number(e.marks)),
          neg: String(Number(e.neg)),
          type: 'Objective',
          language: 'English',
          sectionKey: section.key,
          presetPatternId: presetPattern.id
        };
      })
    };
  };

  const singleFrameLock = ['selection', 'config-topic', 'confirm-topic'].includes(view) || (view === 'config-full' && !fullHasSections);

  // --- 🔙 BACK PRESS: ONE STEP AT A TIME, NESTED (never re-register on back) ---
  // The base hook stays open on EVERY screen except `selection`, so its marker sits
  // at the bottom. The confirm screens stack a second marker on top of it.
  // Back from confirm only closes the confirm marker (config is still registered, no new push);
  // Back from config / summary closes the base marker -> selection.
  // Nothing is pushed during a Back press (Chromium would otherwise skip this page on the next Back).
  // Not gated on `loading`: toggling hooks when loading starts/ends would unregister and re-push markers.
  useBackClose(view !== 'selection', () => setView('selection'));
  useBackClose(view === 'confirm-full',  () => setView('config-full'));
  useBackClose(view === 'confirm-topic', () => setView('config-topic'));
  useBackClose(view === 'confirm-standard', () => setView('config-standard'));

  return (
    <div style={containerStyle} className="ai-container">
      <style>{`
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        /* Tablet / small laptop: three selection cards side by side stay readable */
        @media (min-width: 769px) and (max-width: 1100px) {
          .ai-selection-grid { gap: 14px !important; }
          .ai-mock-card { padding: 18px !important; }
          .ai-card-title { font-size: 1.2rem !important; }
          .ai-bullet-item { font-size: 0.85rem !important; }
          .ai-card-btn { padding: 11px 12px !important; font-size: 0.86rem !important; }
        }
        @media (max-width: 768px) {
          .content-view { padding-left: 0 !important; padding-right: 0 !important; }
          .ai-container { padding: 16px 0px !important; }
          .ai-selection-grid { grid-template-columns: 1fr !important; gap: 8px !important; margin-top: 12px !important; }
          .ai-flex-row { gap: 8px !important; flex-wrap: wrap !important; }
          .ai-flex-row > div { flex: 1 1 calc(50% - 4px) !important; min-width: calc(50% - 4px) !important; box-sizing: border-box !important; }
          .ai-form-wrapper { padding: 0 !important; min-height: auto !important; align-items: stretch !important; }
          .ai-form-card { width: 100% !important; max-width: 100% !important; border-radius: 0 !important; border: none !important; padding: 4px !important; box-shadow: none !important; box-sizing: border-box !important; background: transparent !important; }
          .ai-form-wrapper { background: transparent !important; }
          .ai-container { background: transparent !important; }

          /* 📱 Selection screen: shrink everything so all three cards fit in one frame without scrolling */
          .ai-select-header { margin-bottom: 6px !important; }
          .ai-select-title { font-size: 1.2rem !important; letter-spacing: -0.3px !important; }
          .ai-select-subtitle { font-size: 0.7rem !important; margin-top: 2px !important; }
          .ai-mock-card { padding: 10px 12px !important; border-radius: 14px !important; }
          .ai-card-header-row { margin-bottom: 4px !important; }
          .ai-icon-frame { width: 24px !important; height: 24px !important; border-radius: 7px !important; }
          .ai-icon-frame svg { width: 13px !important; height: 13px !important; }
          .ai-badge { font-size: 0.6rem !important; padding: 2px 6px !important; border-radius: 6px !important; }
          .ai-card-title { font-size: 0.92rem !important; margin: 0 0 3px 0 !important; }
          .ai-bullet-list { gap: 2px !important; margin: 0 0 6px 0 !important; }
          .ai-bullet-item { font-size: 0.66rem !important; gap: 5px !important; line-height: 1.2 !important; }
          .ai-bullet-item svg { width: 10px !important; height: 10px !important; }
          .ai-card-btn { padding: 6px !important; font-size: 0.72rem !important; border-radius: 8px !important; }

          /* 📱 Config forms (Topic Drill / Full Mock): compact so everything fits one frame.
             NOTE: input/select font-size stays at 1rem (16px) on purpose — anything smaller
             triggers the mobile browser's auto-zoom-on-focus bug we fixed earlier. */
          .ai-form-title { font-size: 1.05rem !important; margin-bottom: 2px !important; }
          .ai-form-subtitle { font-size: 0.68rem !important; margin-bottom: 10px !important; line-height: 1.3 !important; }
          .ai-form-card label { font-size: 0.6rem !important; margin-bottom: 2px !important; }
          .ai-form-card input, .ai-form-card select { padding: 9px !important; margin-bottom: 8px !important; border-radius: 8px !important; }

          /* 📱 Confirm screens: shrink so the summary isn't oversized */
          .ai-form-card h2 { font-size: 1.15rem !important; }
          .ai-confirm-row { padding: 6px 0 !important; }
          .ai-confirm-label { font-size: 0.65rem !important; }
          .ai-confirm-value { font-size: 0.78rem !important; }

          /* Standard Mock summary: two inputs per row, nothing wider than the screen */
          .ai-qs-box, .ai-qs-summary { padding: 10px !important; border-radius: 12px !important; max-width: 100% !important; box-sizing: border-box !important; overflow-wrap: anywhere; }
          .ai-qs-edit-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 6px !important; }
          .ai-qs-edit-grid input { width: 100% !important; min-width: 0 !important; }
          ${singleFrameLock ? `
          .content-view { padding: 8px !important; overflow: hidden !important; height: calc(100dvh - 65px) !important; }
          .ai-container { height: 100% !important; overflow-y: auto !important; }
          ` : ''}
        }
      `}</style>

      {/* 🚨 UNBREAKABLE INTERCEPTOR OVERLAY: Screen freeze logic locked at the global root window layer */}
      {loading && (
        <div style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(255, 255, 255, 0.85)',
          backdropFilter: 'blur(8px)',
          zIndex: 999999,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          fontFamily: 'Inter, sans-serif'
        }}>
          <div style={{ background: '#fff', padding: '40px', borderRadius: '24px', border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(0,0,0,0.06)', width: '90%', maxWidth: '460px', textAlign: 'center' }}>
            <div style={{ width: '50px', height: '50px', border: '5px solid #f1f5f9', borderTop: `5px solid ${ACCENT}`, borderRadius: '50%', margin: '0 auto 20px auto', animation: 'spin 1s linear infinite' }}></div>
            <h3 style={{ color: '#1e293b', fontWeight: '900', fontSize: '1.4rem', margin: 0 }}>Project Infinity AI Lab</h3>
            <p style={{ color: '#64748b', fontSize: '0.92rem', marginTop: '12px', lineHeight: '1.6', fontWeight: '600' }}>
              {loadingMessage || "Assembling questions datasets layers..."}
            </p>
          </div>
        </div>
      )}

      {view === 'selection' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginBottom: '10px' }}>
            <Link to="/recharge" style={{ display: 'inline-flex', alignItems: 'center', marginRight: '10px', padding: '6px 12px', borderRadius: '8px', background: '#0f172a', color: '#ffffff', fontSize: '0.78rem', fontWeight: '700', textDecoration: 'none' }}>+ Recharge</Link>
            <div style={quotaBadgeStyle}>
              {neuxBalance === null ? 'Loading...' : `${neuxBalance} NEUX`}
            </div>
          </div>
          <header className="ai-select-header" style={{ textAlign: 'center', marginBottom: '30px' }}>
            <h1 className="ai-select-title" style={{ fontSize: '2.4rem', fontWeight: '900', color: '#0f172a', margin: 0, letterSpacing: '-0.8px' }}>AI Test Lab</h1>
            <p className="ai-select-subtitle" style={{ color: '#64748b', marginTop: '6px', fontSize: '0.95rem', fontWeight: '500' }}>Choose how you want to practice and prepare with AI</p>
          </header>
                   
          <div style={selectionGrid} className="ai-selection-grid">
            <div className="ai-mock-card" style={topicMockCardStyle} onClick={() => setView('config-topic')}>
              <div className="ai-card-header-row" style={cardHeaderRow}>
                <div className="ai-icon-frame" style={emeraldIconFrame}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"></circle>
                    <circle cx="12" cy="12" r="6"></circle>
                    <circle cx="12" cy="12" r="2"></circle>
                  </svg>
                </div>
                <span className="ai-badge" style={emeraldBadge}>Targeted Drills</span>
              </div>
              <h3 className="ai-card-title" style={leftCardTitle}>Topic Wise Test</h3>
              <ul className="ai-bullet-list" style={cleanBulletList}>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Practice specific weak topics</span>
                </li>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Set custom question limits</span>
                </li>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#10b981" strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Instant step-by-step solutions</span>
                </li>
              </ul>
              <button className="ai-card-btn" style={emeraldActionBtn}>Start Topic Test</button>
            </div>
            <div className="ai-mock-card" style={standardMockCardStyle} onClick={() => { setView('config-standard'); resetQuickSetup(); loadExamList(); }}>
              <div className="ai-card-header-row" style={cardHeaderRow}>
                <div className="ai-icon-frame" style={standardIconFrame}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path>
                    <rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect>
                    <polyline points="9 14 11 16 15 12"></polyline>
                  </svg>
                </div>
                <span className="ai-badge" style={standardBadge}>Official Pattern</span>
              </div>
              <h3 className="ai-card-title" style={leftCardTitle}>Standard Mock Test</h3>
              <ul className="ai-bullet-list" style={cleanBulletList}>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Just pick your exam</span>
                </li>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Official sections, timing and marking</span>
                </li>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={ACCENT} strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Real exam interface and timer</span>
                </li>
              </ul>
              <button className="ai-card-btn" style={standardActionBtn}>Start Standard Mock</button>
            </div>
            <div className="ai-mock-card" style={fullMockCardStyle} onClick={() => { setView('config-full'); setAiSections([]); setFullHasSections(false); setEditingSecIdx(null); }}>
              <div className="ai-card-header-row" style={cardHeaderRow}>
                <div className="ai-icon-frame" style={indigoIconFrame}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#4f46e5" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                    <polyline points="14 2 14 8 20 8"></polyline>
                    <line x1="16" y1="13" x2="8" y2="13"></line>
                    <line x1="16" y1="17" x2="8" y2="17"></line>
                    <polyline points="10 9 9 9 8 9"></polyline>
                  </svg>
                </div>
                <span className="ai-badge" style={indigoBadge}>Syllabus-wide</span>
              </div>
              <h3 className="ai-card-title" style={leftCardTitle}>Customized Test</h3>
              <ul className="ai-bullet-list" style={cleanBulletList}>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4f46e5" strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Complete exam syllabus coverage</span>
                </li>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4f46e5" strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Real exam interface and timer</span>
                </li>
                <li className="ai-bullet-item" style={bulletItemRow}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4f46e5" strokeWidth="3" style={{ marginTop: '2px', flexShrink: 0 }}>
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                  <span>Section-wise practice available</span>
                </li>
              </ul>
              <button className="ai-card-btn" style={indigoActionBtn}>Start Customized Test</button>
            </div>
          </div>
        </>
      )}

      {view === 'config-full' && (
        <div style={formWrapper} className="ai-form-wrapper">
          <div style={formCard} className="ai-form-card">
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '10px' }}>
              <div style={quotaBadgeStyle}>
                {neuxBalance === null ? 'Loading...' : `${neuxBalance} NEUX`}
              </div>
            </div>
            <h2 className="ai-form-title" style={{ color: '#1e293b', marginBottom: '5px', fontWeight: '900' }}>Full Scale Exam Blueprint</h2>
            <p className="ai-form-subtitle" style={{ color: '#64748b', marginBottom: '16px', fontSize: '0.9rem', fontWeight: '500' }}>Configure structure evaluation parameters and let AI model the questions.</p>
                       
            <div style={{ marginBottom: '2px' }}>
              <label style={labelStyle}>Exam / Paper Reference Title</label>
              <input style={inputStyle} placeholder="e.g. UPSC Prelims Mock" value={testTitle} onChange={e => setTestTitle(e.target.value)} />
            </div>
            <ExamPicker
              label="Exam you're preparing for (optional)"
              value={fullExam}
              onChange={setFullExam}
            />
            <LanguageNote />

            <div style={{ marginBottom: '20px' }}>
              <label style={labelStyle}>Paper Architecture Structure</label>
              <div style={modeToggleRow}>
                <button type="button" onClick={() => setFullHasSections(false)} style={{ ...modeBtn, background: !fullHasSections ? ACCENT : '#F1EFFA', color: !fullHasSections ? 'white' : ACCENT }}>
                  Single Flat Paper
                </button>
                <button type="button" onClick={() => setFullHasSections(true)} style={{ ...modeBtn, background: fullHasSections ? ACCENT : '#F1EFFA', color: fullHasSections ? 'white' : ACCENT }}>
                  Multi-Section Paper
                </button>
              </div>
            </div>

            {fullHasSections && aiSections.length > 0 && (
              <div style={{ marginBottom: '16px' }}>
                <label style={labelStyle}>Added Sections ({aiSections.length}/5):</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {aiSections.map((sec, i) => (
                    <div key={i} style={{ background: '#fff', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1' }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '0.85rem', fontWeight: '800', color: '#0f172a' }}>{sec.name}</div>
                          <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: '600', marginTop: '2px' }}>{sec.type} · {sec.topicOption ? sec.topicOption.label : 'No subject / topic'}</div>
                        </div>
                        <div style={{ display: 'flex', gap: '5px', flexShrink: 0 }}>
                          <button 
                            type="button" 
                            onClick={() => {
                              setEditingSecIdx(i);
                              setSecName(sec.name);
                              setSecTime(sec.time);
                              setSecQCount(sec.qCount);
                              setSecMarks(sec.marks);
                              setSecNeg(sec.neg);
                              setSecType(sec.type);
                              setSecTopicOption(sec.topicOption || null);
                              setSecFormKey(k => k + 1);
                            }}
                            style={{ ...miniSectionActionControlBtn, padding: '5px 8px', fontSize: '0.75rem' }}
                            title="Edit"
                          >
                            ✏️
                          </button>
                          <button 
                            type="button" 
                            onClick={() => {
                              setAiSections(aiSections.filter((_, idx) => idx !== i));
                              if (editingSecIdx === i) setEditingSecIdx(null);
                            }} 
                            style={{ ...miniSectionActionControlBtn, color: '#ef4444', borderColor: '#fee2e2', padding: '5px 8px', fontSize: '0.75rem' }}
                            title="Delete"
                          >
                            ❌
                          </button>
                        </div>
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#475569', fontWeight: '700', marginTop: '6px' }}>
                        {sec.qCount} Qs &nbsp;·&nbsp; {sec.time} Mins &nbsp;·&nbsp; +{sec.marks} / -{sec.neg}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!fullHasSections ? (
              <div style={nestedBox}>
                <h4 style={{ margin: '0 0 15px 0', color: '#1e293b', fontWeight: '800' }}>Configure Full Paper Metrics</h4>
                <label style={miniLabel}>Subject or topic <span style={mandatoryStar}>*</span></label>
                <TopicMatcher
                  value={fullTopicOption}
                  onChange={setFullTopicOption}
                  allowOffSyllabus
                  subjectList={poolSubjects}
                  placeholder="e.g. Polity, Percentage, Modern History"
                />
                <div style={flexRow} className="ai-flex-row">
                  <div style={{ flex: 1 }}><label style={miniLabel}>Total Questions (Max 100)</label><input style={inputStyle} type="number" min="1" placeholder="e.g. 100" value={fullQCount} onChange={e => setFullQCount(e.target.value)} /></div>
                  <div style={{ flex: 1 }}><label style={miniLabel}>Total Duration (Mins)</label><input style={inputStyle} type="number" min="1" placeholder="e.g. 120" value={fullDuration} onChange={e => setFullDuration(e.target.value)} /></div>
                </div>
                <div style={flexRow} className="ai-flex-row">
                  <div style={{ flex: 1 }}><label style={miniLabel}>Question Format Type</label>
                    <select style={{ ...inputStyle, padding: '11px' }} value={fullType} onChange={e => setFullType(e.target.value)}>
                      <option value="Objective">Objective (MCQ)</option>
                      <option value="Subjective">Subjective (Theory)</option>
                    </select>
                  </div>
                  <div style={{ flex: 1 }}><label style={miniLabel}>Correct Mark (+)</label><input style={inputStyle} type="number" step="0.5" value={fullMarks} onChange={e => setFullMarks(e.target.value)} /></div>
                  <div style={{ flex: 1 }}><label style={{ ...miniLabel, ...(fullType === 'Subjective' ? dimmedLabel : {}) }}>Negative Mark (-)</label><input style={{ ...inputStyle, ...(fullType === 'Subjective' ? dimmedInput : {}) }} type="number" step="0.01" value={fullNeg} onChange={e => setFullNeg(e.target.value)} disabled={fullType === 'Subjective'} /></div>
                </div>
                {fullType === 'Subjective' && <SubjectiveCostNote />}
              </div>
            ) : (
              <div style={nestedBox}>
                <h4 style={{ margin: '0 0 15px 0', color: '#1e293b', fontWeight: '800' }}>
                  {editingSecIdx !== null ? `Modify Section Component #${editingSecIdx + 1}` : "Configure Section Module (Maximum 5)"}
                </h4>
                <div style={{ marginBottom: '2px' }}>
                  <label style={miniLabel}>Section Name</label>
                  <input style={inputStyle} placeholder="e.g. History & Culture" value={secName} onChange={e => setSecName(e.target.value)} />
                </div>
                <label style={miniLabel}>Subject or topic <span style={mandatoryStar}>*</span></label>
                <TopicMatcher
                  key={secFormKey}
                  value={secTopicOption}
                  onChange={setSecTopicOption}
                  allowOffSyllabus
                  subjectList={poolSubjects}
                  placeholder="e.g. Ancient History, Algebra, Grammar"
                />
                <div style={flexRow} className="ai-flex-row">
                  <div style={{ flex: 0.6 }}><label style={miniLabel}>Duration (Mins)</label><input style={inputStyle} type="number" min="1" placeholder="20" value={secTime} onChange={e => setSecTime(e.target.value)} /></div>
                  <div style={{ flex: 0.6 }}><label style={miniLabel}>Questions (Max 50)</label><input style={inputStyle} type="number" min="1" placeholder="50" value={secQCount} onChange={e => setSecQCount(e.target.value)} /></div>
                </div>
                <div style={flexRow} className="ai-flex-row">
                  <div style={{ flex: 1 }}><label style={miniLabel}>Question Type</label>
                    <select style={{ ...inputStyle, padding: '11px' }} value={secType} onChange={e => setSecType(e.target.value)}>
                      <option value="Objective">Objective (MCQ)</option>
                      <option value="Subjective">Subjective (Theory)</option>
                    </select>
                  </div>
                </div>
                <div style={flexRow} className="ai-flex-row">
                  <div style={{ flex: 1 }}><label style={miniLabel}>Correct Mark (+)</label><input style={inputStyle} type="number" step="0.5" value={secMarks} onChange={e => setSecMarks(e.target.value)} /></div>
                  <div style={{ flex: 1 }}><label style={{ ...miniLabel, ...(secType === 'Subjective' ? dimmedLabel : {}) }}>Negative Mark (-)</label><input style={{ ...inputStyle, ...(secType === 'Subjective' ? dimmedInput : {}) }} type="number" step="0.01" value={secNeg} onChange={e => setSecNeg(e.target.value)} disabled={secType === 'Subjective'} /></div>
                </div>
                {secType === 'Subjective' && <SubjectiveCostNote />}
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button onClick={handleAddSectionToBlueprint} style={{ ...addSecBtn, flex: 2 }}>
                    {editingSecIdx !== null ? "Update Section Configuration" : "Save Section Component"}
                  </button>
                  {editingSecIdx !== null && (
                    <button 
                      type="button" 
                      onClick={() => { setEditingSecIdx(null); setSecName(''); setSecTime(''); setSecQCount(''); setSecTopicOption(null); setSecFormKey(k => k + 1); }}
                      style={{ ...cancelBtn, padding: '10px', fontSize: '0.85rem' }}
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
              </div>
            )}
            
            {fullHasSections && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: '20px 0', cursor: 'pointer', fontSize: '0.88rem', fontWeight: 'bold', color: '#1e293b' }}>
                <input type="checkbox" checked={hasSectionalTiming} onChange={e => setHasSectionalTiming(e.target.checked)} style={{ width: '18px', height: '18px', accentColor: ACCENT }} />
                Enforce Strict Sectional Timing Rules?
              </label>
            )}
            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '20px' }}>
              <button onClick={() => setView('selection')} style={cancelBtn}>Back</button>
                           
              <button 
                 onClick={openFullConfirm}
                style={{ 
                   ...actionBtn, 
                   padding: '14px', 
                   borderRadius: '12px', 
                   background: ACCENT,
                  cursor: 'pointer'
                }}
              >
                Review & Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'config-topic' && (
        <div style={formWrapper} className="ai-form-wrapper">
          <div style={formCard} className="ai-form-card">
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '10px' }}>
              <div style={quotaBadgeStyle}>
                {neuxBalance === null ? 'Loading...' : `${neuxBalance} NEUX`}
              </div>
            </div>
            <h2 className="ai-form-title" style={{ color: '#1e293b', marginBottom: '5px', fontWeight: '900' }}>Targeted Topic Drill</h2>
            <p className="ai-form-subtitle" style={{ color: '#64748b', marginBottom: '16px', fontSize: '0.9rem', fontWeight: '500' }}>Specify single concepts and set direct evaluation criteria.</p>
                       
            <ExamPicker
              required
              label="Target Exam / Class"
              value={topicExam}
              onChange={setTopicExam}
            />

            <SubjectPicker
              label="Subject"
              subjects={poolTaxonomy}
              value={topicSubject}
              error={poolSubjectsError}
              onChange={next => {
                if (next === topicSubject) return; // same subject again: keep the topic
                setTopicSubject(next);
                // A different subject (or Any subject): the topic must be chosen again.
                setTopicOption(null);
              }}
            />

            <div>
              <label style={labelStyle}>Topic <span style={mandatoryStar}>*</span></label>
              <TopicMatcher
                key={'topic-' + (topicSubject || 'any')} // remounts empty when the subject changes
                subjects={topicSubject ? [topicSubject] : undefined}
                value={topicOption}
                onChange={setTopicOption}
                allowOffSyllabus
                subjectList={poolSubjects}
              />
            </div>
                       
            <div style={flexRow} className="ai-flex-row">
              <div style={{ flex: 1 }}><label style={labelStyle}>Question Count (Max 100) <span style={mandatoryStar}>*</span></label><input style={inputStyle} type="number" min="1" placeholder="e.g. 15" value={topicQCount} onChange={e => setTopicQCount(e.target.value)} /></div>
              <div style={{ flex: 1 }}><label style={labelStyle}>Total Duration (Mins) <span style={mandatoryStar}>*</span></label><input style={inputStyle} type="number" min="1" placeholder="e.g. 15" value={globalTime} onChange={e => setGlobalTime(e.target.value)} /></div>
            </div>

            <div>
              <label style={labelStyle}>Format Type <span style={mandatoryStar}>*</span></label>
              <select style={{ ...inputStyle, padding: '11px' }} value={topicType} onChange={e => setTopicType(e.target.value)}>
                <option value="Objective">Objective (MCQ)</option>
                <option value="Subjective">Subjective (Theory)</option>
              </select>
            </div>
            {topicType === 'Subjective' && <SubjectiveCostNote />}
                       
            <div style={flexRow} className="ai-flex-row">
              <div style={{ flex: 1 }}><label style={labelStyle}>Positive Marks <span style={mandatoryStar}>*</span></label><input style={inputStyle} type="number" step="0.5" min="0" value={topicMarks} onChange={e => setTopicMarks(e.target.value)} /></div>
              <div style={{ flex: 1 }}><label style={{ ...labelStyle, ...(topicType === 'Subjective' ? dimmedLabel : {}) }}>Negative Penalty <span style={mandatoryStar}>*</span></label><input style={{ ...inputStyle, ...(topicType === 'Subjective' ? dimmedInput : {}) }} type="number" step="0.01" min="0" value={topicNeg} onChange={e => setTopicNeg(e.target.value)} disabled={topicType === 'Subjective'} /></div>
            </div>
            <LanguageNote />
            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '20px', marginTop: '10px' }}>
              <button onClick={() => setView('selection')} style={cancelBtn}>Back</button>
                           
              <button 
                 onClick={openTopicConfirm}
                style={{ 
                   ...actionBtn, 
                   padding: '14px', 
                   borderRadius: '12px', 
                   background: ACCENT,
                  cursor: 'pointer'
                }}
              >
                Review & Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'confirm-full' && (
        <div style={formWrapper} className="ai-form-wrapper">
          <div style={formCard} className="ai-form-card">
            <h2 style={{ color: '#1e293b', marginBottom: '5px', fontWeight: '900' }}>Confirm Your Test</h2>
            <p style={{ color: '#64748b', marginBottom: '20px', fontSize: '0.9rem', fontWeight: '500' }}>Double-check everything below before we generate the questions.</p>

            <ConfirmRow label="Test Title" value={testTitle || '—'} />
            <ConfirmRow label="Exam" value={fullExam ? `${fullExam.displayName}${fullExam.id ? '' : ' (standard level)'}` : 'Not set (standard level)'} />
            <ConfirmRow label="Structure" value={fullHasSections ? 'Multi-Section Paper' : 'Single Flat Paper'} />

            {!fullHasSections && (
              <>
                <ConfirmRow label="Subject / Topic" value={fullTopicOption ? fullTopicOption.label : '—'} />
                <ConfirmRow label="Question Type" value={fullType} />
                <ConfirmRow label="Question Count" value={fullQCount || '—'} />
                <ConfirmRow label="Duration" value={fullDuration ? `${fullDuration} mins` : '—'} />
                <ConfirmRow label="Correct Mark" value={`+${fullMarks}`} />
                <ConfirmRow label="Negative Mark" value={`-${fullNeg}`} />
              </>
            )}

            {fullHasSections && (
              <>
                <ConfirmRow label="Strict Sectional Timing" value={hasSectionalTiming ? 'Yes' : 'No'} />
                <ConfirmRow label="Total Sections" value={aiSections.length} />
                <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {aiSections.map((sec, idx) => (
                    <div key={idx} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px' }}>
                      <div style={{ fontWeight: '900', color: '#0f172a', marginBottom: '6px', fontSize: '0.95rem' }}>{idx + 1}. {sec.name}</div>
                      <ConfirmRow label="Duration" value={`${sec.time} mins`} />
                      <ConfirmRow label="Questions" value={sec.qCount} />
                      <ConfirmRow label="Subject / Topic" value={sec.topicOption ? sec.topicOption.label : '—'} />
                      <ConfirmRow label="Type" value={sec.type} />
                      <ConfirmRow label="Marks (+/-)" value={`+${sec.marks} / -${sec.neg}`} />
                    </div>
                  ))}
                </div>
              </>
            )}

            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '20px', marginTop: '20px' }}>
              <button onClick={() => setView('config-full')} style={cancelBtn}>Edit</button>
              <button
                onClick={() => handleGenerateFullTest()}
                style={{ ...actionBtn, padding: '14px', borderRadius: '12px', background: ACCENT, cursor: 'pointer' }}
              >
                Proceed & Generate
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'confirm-topic' && (
        <div style={formWrapper} className="ai-form-wrapper">
          <div style={formCard} className="ai-form-card">
            <h2 style={{ color: '#1e293b', marginBottom: '5px', fontWeight: '900' }}>Confirm Your Drill</h2>
            <p style={{ color: '#64748b', marginBottom: '20px', fontSize: '0.9rem', fontWeight: '500' }}>Double-check everything below before we generate the questions.</p>

            <ConfirmRow label="Target Exam" value={topicExam ? `${topicExam.displayName}${topicExam.id ? '' : ' (standard level)'}` : '—'} />
            <ConfirmRow label="Subject" value={topicOption && topicOption.subject ? topicOption.subject : (topicSubject || 'Any subject')} />
            <ConfirmRow label="Topic" value={topicOption ? topicOption.label : '—'} />
            <ConfirmRow label="Question Count" value={topicQCount || '—'} />
            <ConfirmRow label="Duration" value={globalTime ? `${globalTime} mins` : '—'} />
            <ConfirmRow label="Format Type" value={topicType} />
            <ConfirmRow label="Positive Marks" value={`+${topicMarks}`} />
            <ConfirmRow label="Negative Penalty" value={topicType === 'Subjective' ? 'N/A' : `-${topicNeg}`} />

            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '20px', marginTop: '20px' }}>
              <button onClick={() => setView('config-topic')} style={cancelBtn}>Edit</button>
              <button
                onClick={handleGenerateTopicTest}
                style={{ ...actionBtn, padding: '14px', borderRadius: '12px', background: ACCENT, cursor: 'pointer' }}
              >
                Proceed & Generate
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'config-standard' && (
        <div style={formWrapper} className="ai-form-wrapper">
          <div style={formCard} className="ai-form-card" ref={qsFormTopRef}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '10px' }}>
              <div style={quotaBadgeStyle}>
                {neuxBalance === null ? 'Loading...' : `${neuxBalance} NEUX`}
              </div>
            </div>
            <h2 className="ai-form-title" style={{ color: '#1e293b', marginBottom: '5px', fontWeight: '900' }}>Standard Mock Test</h2>
            <p className="ai-form-subtitle" style={{ color: '#64748b', marginBottom: '16px', fontSize: '0.9rem', fontWeight: '500' }}>Pick your exam. The official pattern fills itself in.</p>

            {/* Exam picker: type (debounced search) or choose from the list */}
            <div style={nestedBox} className="ai-qs-box">
              <label style={miniLabel}>Search exam</label>
              <input
                ref={qsSearchInputRef}
                style={inputStyle}
                placeholder="Type your exam, e.g. SSC CGL Tier 1"
                value={qsQuery}
                maxLength={80}
                onChange={e => handleQsQueryChange(e.target.value)}
                onKeyDown={handleQsKeyDown}
                enterKeyHint="search"
              />
              <label style={miniLabel}>Or pick from the list</label>
              <select
                style={{ ...inputStyle, padding: '11px' }}
                value={presetPattern ? presetPattern.id : ''}
                onChange={e => pickFromExamList(e.target.value)}
                disabled={qsListLoading && qsList.length === 0}
              >
                <option value="">{qsListLoading ? 'Loading exams...' : 'Select an exam'}</option>
                {qsList.map(p => (
                  <option key={p.id} value={p.id}>{p.displayName}</option>
                ))}
              </select>

              {qsSearching && <div style={qsMutedText}>Searching...</div>}
              {qsPatternLoading && <div style={qsMutedText}>Loading exam pattern...</div>}
              {qsListError && <div style={qsErrorText}>{qsListError}</div>}
              {qsError && <div style={qsErrorText}>{qsError}</div>}

              {!qsSearching && qsMatch === 'multiple' && qsResults.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' }}>
                  {qsResults.map(r => {
                    const active = presetPattern && presetPattern.id === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => loadPresetPattern(r.id)}
                        style={{ ...qsChipStyle, background: active ? ACCENT : '#fff', color: active ? '#fff' : ACCENT }}
                      >
                        {r.displayName}
                      </button>
                    );
                  })}
                  {qsResultsSource === 'table' && qsQuery.trim().length >= 3 && !qsAiLoading && (
                    <button
                      type="button"
                      onClick={() => { const q = qsQuery.trim(); setQsMatch(''); setQsResults([]); runAiLookup({ q, round: 1, skipTable: true }); }}
                      style={qsChipSecondary}
                    >
                      None of these — search all exams
                    </button>
                  )}
                </div>
              )}

              {qsAiLoading && (
                <div style={{ ...qsMutedText, marginTop: '4px' }}>
                  Finding the official pattern for "{qsAiQuery}"… this can take up to 30 seconds.
                </div>
              )}
              {!qsAiLoading && qsAiOptions.length > 0 && (
                <div style={{ marginTop: '4px' }}>
                  <div style={{ ...qsMutedText, color: '#475569', fontWeight: '700', marginBottom: '6px' }}>Which one do you mean?</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {qsAiOptions.map((opt, i) => {
                      const active = Boolean(opt.patternId) && presetPattern && presetPattern.id === opt.patternId;
                      return (
                        <button
                          key={`${opt.patternId || 'new'}-${i}`}
                          type="button"
                          onClick={() => pickAiOption(opt)}
                          style={{ ...qsChipStyle, background: active ? ACCENT : '#fff', color: active ? '#fff' : ACCENT }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {!qsAiLoading && qsAiStatus === 'not_found' && (
                <div style={{ ...qsMutedText, color: '#475569', marginTop: '4px' }}>
                  We couldn't find an exam called "{qsAiQuery}". Check the spelling or build it yourself in Customized Test.{' '}
                  <button type="button" onClick={openCustomizedTest} style={qsLinkBtn}>Open Customized Test</button>
                </div>
              )}
              {!qsAiLoading && qsAiStatus === 'limit' && (
                <div style={{ ...qsMutedText, color: '#475569', marginTop: '4px' }}>
                  You've used today's 10 new-exam lookups. Pick an exam from the list, try again tomorrow, or use Customized Test.{' '}
                  <button type="button" onClick={openCustomizedTest} style={qsLinkBtn}>Open Customized Test</button>
                </div>
              )}
              {!qsAiLoading && qsAiStatus === 'error' && (
                <div style={{ ...qsErrorText, marginTop: '4px' }}>
                  Couldn't fetch the exam pattern right now. Please try again in a minute.{' '}
                  <button type="button" onClick={retryAiLookup} style={qsLinkBtn}>Try again</button>
                </div>
              )}

              {/* Short queries (2 characters) never go to the AI, so they keep the plain message. */}
              {!qsSearching && qsMatch === 'none' && qsQuery.trim().length < 3 && (
                <div style={{ ...qsMutedText, color: '#475569', marginTop: '4px' }}>
                  This exam isn't available yet. You can build it yourself in Customized Test.{' '}
                  <button type="button" onClick={openCustomizedTest} style={qsLinkBtn}>Open Customized Test</button>
                </div>
              )}
            </div>

            {presetPattern && (
              <>
                <div style={nestedBox} className="ai-qs-summary">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                    <h4 style={{ margin: 0, color: '#1e293b', fontWeight: '800', overflowWrap: 'anywhere' }}>{presetPattern.displayName}</h4>
                    <span style={presetPattern.origin === 'ai_generated' && presetPattern.status !== 'verified' ? qsBadgeWarn : qsBadge}>
                      {presetPattern.origin === 'ai_generated'
                        ? (presetPattern.status === 'verified' ? 'Verified pattern' : 'AI-generated — check the official notification')
                        : presetPattern.status === 'verified' ? 'Official pattern' : 'Official pattern · verification pending'}
                    </span>
                    <button type="button" onClick={clearStandardMock} style={qsClearBtnSmall}>Clear</button>
                  </div>
                  {presetPattern.origin === 'ai_generated' && presetPattern.status !== 'verified' && (
                    <p style={qsMutedText}>This pattern was prepared by AI from public information. Section counts and marking may differ from the latest notification — edit them below if needed.</p>
                  )}
                  {presetPattern.sourceNote && <p style={{ ...qsMutedText, overflowWrap: 'anywhere' }}>{presetPattern.sourceNote}</p>}

                  {!presetIsSectional && (
                    <div style={{ marginTop: '10px' }}>
                      <label style={miniLabel}>Total Duration (Mins) — one timer for the whole paper</label>
                      <input style={{ ...inputStyle, ...(presetTotalDurationValid ? {} : qsInvalidInput) }} type="number" min={Math.max(1, presetActiveIdx.length)} max="300" step="1" value={presetTotalDuration} onChange={ev => setPresetTotalDuration(ev.target.value)} />
                    </div>
                  )}

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', margin: '10px 0' }}>
                    {presetPattern.sections.map((sec, i) => {
                      // Editable values of one section (used for normal sections
                      // and for the chosen section inside a choice group).
                      const renderSectionBody = (secX, idx) => {
                        const e = presetEdits[idx] || {};
                        const bad = (f) => (presetFieldValid[f](e[f] ?? '') ? {} : qsInvalidInput);
                        return (
                          <>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                              <span style={{ fontSize: '0.88rem', fontWeight: '800', color: '#0f172a', overflowWrap: 'anywhere' }}>{secX.name}</span>
                              {secX.qualifying && <span style={qsQualifyingTag}>Qualifying</span>}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: '600', marginBottom: '8px' }}>
                              {secX.group ? `${secX.group} · ` : ''}{e.questions} Qs{presetIsSectional ? ` · ${e.timeMin} min` : ''} · +{e.marks} / -{e.neg}
                            </div>
                            <div className="ai-qs-edit-grid" style={presetIsSectional ? qsEditGrid : qsEditGrid3}>
                              <div><label style={miniLabel}>Questions</label><input style={{ ...inputStyle, ...bad('questions') }} type="number" min="1" max="200" step="1" value={e.questions ?? ''} onChange={ev => updatePresetEdit(idx, 'questions', ev.target.value)} /></div>
                              {presetIsSectional && (
                                <div><label style={miniLabel}>Time (Mins)</label><input style={{ ...inputStyle, ...bad('timeMin') }} type="number" min="1" max="300" step="1" value={e.timeMin ?? ''} onChange={ev => updatePresetEdit(idx, 'timeMin', ev.target.value)} /></div>
                              )}
                              <div><label style={miniLabel}>Correct (+)</label><input style={{ ...inputStyle, ...bad('marks') }} type="number" min="0" step="0.5" value={e.marks ?? ''} onChange={ev => updatePresetEdit(idx, 'marks', ev.target.value)} /></div>
                              <div><label style={miniLabel}>Negative (-)</label><input style={{ ...inputStyle, ...bad('neg') }} type="number" min="0" step="0.25" value={e.neg ?? ''} onChange={ev => updatePresetEdit(idx, 'neg', ev.target.value)} /></div>
                            </div>
                          </>
                        );
                      };

                      if (!sec.choiceGroup) {
                        return <div key={sec.key || i} style={qsSectionCard}>{renderSectionBody(sec, i)}</div>;
                      }

                      // Choice group: one card with a compulsory dropdown, shown
                      // where the group's first section is; the others are skipped.
                      const firstOfGroup = presetPattern.sections.findIndex(x => x.choiceGroup === sec.choiceGroup);
                      if (firstOfGroup !== i) return null;
                      const groupSections = presetPattern.sections
                        .map((x, idx) => ({ x, idx }))
                        .filter(({ x }) => x.choiceGroup === sec.choiceGroup);
                      const chosenKey = presetChoices[sec.choiceGroup] || '';
                      const chosen = groupSections.find(({ x }) => x.key === chosenKey);
                      return (
                        <div key={`choice-${sec.choiceGroup}`} style={{ ...qsSectionCard, ...(chosen ? {} : qsChoiceMissing) }}>
                          <label style={miniLabel}>
                            {sec.group ? `${sec.group} — choose one` : 'Choose one section'} <span style={mandatoryStar}>*</span>
                          </label>
                          <select
                            style={{ ...inputStyle, padding: '11px', ...(chosen ? {} : qsInvalidInput) }}
                            value={chosenKey}
                            onChange={ev => choosePresetSection(sec.choiceGroup, ev.target.value)}
                          >
                            <option value="">Select one</option>
                            {groupSections.map(({ x }) => (
                              <option key={x.key} value={x.key}>{x.name}</option>
                            ))}
                          </select>
                          {chosen
                            ? renderSectionBody(chosen.x, chosen.idx)
                            : <div style={{ ...qsMutedText, margin: 0 }}>You attempt only one of these in the real exam. Pick yours to continue.</div>}
                        </div>
                      );
                    })}
                  </div>
                  {!presetChoicesComplete && (
                    <div style={qsErrorText}>Choose one option in the section marked * to continue.</div>
                  )}
                  {!presetEditsValid && (
                    <div style={qsErrorText}>
                      {presetIsSectional
                        ? 'Fix the highlighted values: questions 1–200, time 1–300 minutes, marks 0 or more.'
                        : `Fix the highlighted values: questions 1–200, total duration ${Math.max(1, presetActiveIdx.length)}–300 minutes, marks 0 or more.`}
                    </div>
                  )}

                  <div style={qsTotalsRow}>
                    <span>Questions: <b>{presetTotals.questions}</b></span>
                    <span>Marks: <b>{Math.round(presetTotals.marks * 100) / 100}</b></span>
                    <span>Duration: <b>{presetTotals.duration} min</b></span>
                    <span>Sectional timing: <b>{presetPattern.hasSectionalTiming ? 'Yes' : 'No'}</b></span>
                  </div>

                  <p style={{ ...qsMutedText, marginTop: '12px' }}>
                    Questions are in English (the Hindi section is in Hindi). Hindi-medium papers are coming soon.
                  </p>

                  <div style={{ fontSize: '0.85rem', fontWeight: '700', color: presetNotEnoughCredits ? '#b91c1c' : '#1e293b', lineHeight: '1.5' }}>
                    This mock needs {presetNeuxNeeded} NEUX.
                    {typeof presetCreditsHave === 'number' ? ` You have ${presetCreditsHave}.` : ''}
                    {presetNotEnoughCredits && (
                      <div style={{ color: '#b45309', fontWeight: '600', fontSize: '0.8rem', marginTop: '2px' }}>
                        Not enough NEUX for this mock.
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', marginTop: '12px' }}>
                    <button type="button" onClick={() => { setPresetEdits(makePresetEdits(presetPattern)); setPresetTotalDuration(officialTotalDuration(presetPattern)); }} style={qsLinkBtn}>Reset to official pattern</button>
                    <button type="button" onClick={openCustomizedTest} style={qsLinkBtn}>Open Customized Test</button>
                  </div>
                </div>

                <div style={{ marginBottom: '2px' }}>
                  <label style={labelStyle}>Test Title (optional)</label>
                  <input style={inputStyle} placeholder={presetPattern.displayName} value={stdTitle} onChange={e => setStdTitle(e.target.value)} />
                </div>
              </>
            )}

            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '20px', marginTop: '10px' }}>
              <button onClick={() => setView('selection')} style={cancelBtn}>Back</button>
              {presetPattern && (
                <button type="button" onClick={clearStandardMock} style={{ ...cancelBtn, flexShrink: 0 }}>Clear</button>
              )}
              <button
                onClick={openStandardConfirm}
                disabled={!presetCanContinue}
                style={{
                  ...actionBtn,
                  padding: '14px',
                  borderRadius: '12px',
                  background: ACCENT,
                  cursor: 'pointer',
                  ...(!presetCanContinue ? { background: '#cbd5e1', color: '#64748b', cursor: 'not-allowed' } : {})
                }}
              >
                Review & Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'confirm-standard' && presetPattern && (
        <div style={formWrapper} className="ai-form-wrapper">
          <div style={formCard} className="ai-form-card">
            <h2 style={{ color: '#1e293b', marginBottom: '5px', fontWeight: '900' }}>Confirm Your Test</h2>
            <p style={{ color: '#64748b', marginBottom: '20px', fontSize: '0.9rem', fontWeight: '500' }}>Double-check everything below before we generate the questions.</p>

            <ConfirmRow label="Exam Pattern" value={presetPattern.displayName} />
            <ConfirmRow label="Test Title" value={stdTitle.trim() || presetPattern.displayName} />
            <ConfirmRow label="Language" value="English (Hindi section in Hindi)" />
            <ConfirmRow label="Strict Sectional Timing" value={presetPattern.hasSectionalTiming ? 'Yes' : 'No'} />
            <ConfirmRow label="Total Questions" value={presetTotals.questions} />
            <ConfirmRow label="Total Marks" value={Math.round(presetTotals.marks * 100) / 100} />
            <ConfirmRow label={presetIsSectional ? 'Duration' : 'Duration (whole paper)'} value={`${presetTotals.duration} mins`} />
            <ConfirmRow label="NEUX Needed" value={presetNeuxNeeded} />

            <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {presetActiveIdx.map((secIdx, n) => {
                const sec = presetPattern.sections[secIdx];
                const e = presetEdits[secIdx] || {};
                return (
                  <div key={sec.key || secIdx} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px' }}>
                    <div style={{ fontWeight: '900', color: '#0f172a', marginBottom: '6px', fontSize: '0.95rem', overflowWrap: 'anywhere' }}>{n + 1}. {sec.name}</div>
                    {presetIsSectional && <ConfirmRow label="Duration" value={`${e.timeMin} mins`} />}
                    <ConfirmRow label="Questions" value={e.questions} />
                    <ConfirmRow label="Marks (+/-)" value={`+${e.marks} / -${e.neg}`} />
                    {sec.qualifying && <ConfirmRow label="Note" value="Qualifying section" />}
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', gap: '12px', borderTop: '1px solid #e2e8f0', paddingTop: '20px', marginTop: '20px' }}>
              <button onClick={() => setView('config-standard')} style={cancelBtn}>Edit</button>
              <button
                onClick={() => { if (presetCanContinue) handleGenerateFullTest(buildStandardBlueprint()); }}
                disabled={!presetCanContinue}
                style={{ ...actionBtn, padding: '14px', borderRadius: '12px', background: ACCENT, cursor: 'pointer', ...(!presetCanContinue ? { background: '#cbd5e1', color: '#64748b', cursor: 'not-allowed' } : {}) }}
              >
                Proceed & Generate
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'ai-summary' && (
        <div style={formWrapper} className="ai-form-wrapper">
          <div style={{ ...formCard, maxWidth: '460px', textAlign: 'center' }}>
            <h2 style={{ color: '#1e293b', margin: 0, fontWeight: '900' }}>AI Compilation Successful</h2>
            <p style={{ fontSize: '0.82rem', color: ACCENT, fontWeight: 'bold', letterSpacing: '0.5px', marginTop: '4px' }}>ROOM ID: {aiTestDetails.id}</p>
            <div style={summaryVaultBox}>
              <div style={sumLine}><span>Blueprint Title:</span> <strong>{aiTestDetails.title}</strong></div>
              <div style={sumLine}><span>Evaluation Format:</span> <strong>{aiTestDetails.mode}</strong></div>
              <div style={sumLine}><span>Total Test Scale:</span> <b>{aiTestDetails.questions} Compiled Questions</b></div>
              <div style={sumLine}><span>Cumulative Timer:</span> <strong>{aiTestDetails.time} Allotted Mins</strong></div>
            </div>
                       
            <button onClick={() => onStartTest(aiTestDetails)} style={{ ...actionBtn, background: ACCENT, padding: '14px', fontSize: '1rem', marginBottom: '12px', width: '100%', borderRadius: '12px' }}>
              Launch AI Engine Test Portal 
            </button>
            <button onClick={() => setView('selection')} style={{ ...cancelBtn, width: '100%', marginTop: '12px' }}>Discard Configuration</button>
          </div>
        </div>
      )}
    </div>
  );
};

// --- STYLES SCHEMA ---
const containerStyle = { padding: '40px 20px', maxWidth: '1050px', margin: '0 auto', fontFamily: 'Inter, system-ui, sans-serif' }; 
const selectionGrid = { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '20px', marginTop: '35px' }; 
// 🆕 Same rectangular-with-rounded-corners quota badge BrainFeed uses, so the
// two pages read as one product even though their units differ (questions here,
// sessions there).
const quotaBadgeStyle = { background: '#e0e7ff', color: ACCENT, padding: '8px 18px', borderRadius: '10px', fontSize: '0.82rem', fontWeight: '700', whiteSpace: 'nowrap', border: '1px solid #c7d2fe' };
const cardHeaderRow = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', marginBottom: '14px' }; const leftCardTitle = { margin: '0 0 8px 0', fontSize: '1.4rem', color: '#0f172a', fontWeight: '800', letterSpacing: '-0.5px' }; const cleanBulletList = { listStyleType: 'none', padding: 0, margin: '0 0 20px 0', display: 'flex', flexDirection: 'column', gap: '10px', width: '100%', flex: 1 }; const bulletItemRow = { display: 'flex', alignItems: 'flex-start', gap: '10px', fontSize: '0.92rem', color: '#475569', fontWeight: '500', lineHeight: '1.5' }; const fullMockCardStyle = { background: '#ffffff', padding: '26px', borderRadius: '24px', border: '1px solid #e2e8f0', cursor: 'pointer', transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', boxShadow: '0 6px 24px rgba(79, 70, 229, 0.14)' }; const indigoIconFrame = { width: '48px', height: '48px', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#e0e7ff', border: '1px solid #c7d2fe' }; const indigoBadge = { background: '#e0e7ff', color: '#4f46e5', padding: '4px 10px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '700', letterSpacing: '0.2px' }; const indigoActionBtn = { border: 'none', color: '#fff', padding: '12px 24px', borderRadius: '12px', fontWeight: '700', fontSize: '0.92rem', cursor: 'pointer', transition: '0.2s', width: '100%', background: '#4f46e5', boxShadow: '0 4px 12px rgba(79, 70, 229, 0.15)' }; const topicMockCardStyle = { background: '#ffffff', padding: '26px', borderRadius: '24px', border: '1px solid #e2e8f0', cursor: 'pointer', transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', boxShadow: '0 6px 24px rgba(16, 185, 129, 0.14)' }; const emeraldIconFrame = { width: '48px', height: '48px', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#d1fae5', border: '1px solid #a7f3d0' }; const emeraldBadge = { background: '#d1fae5', color: '#065f46', padding: '4px 10px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '700', letterSpacing: '0.2px' }; const emeraldActionBtn = { border: 'none', color: '#fff', padding: '12px 24px', borderRadius: '12px', fontWeight: '700', fontSize: '0.92rem', cursor: 'pointer', transition: '0.2s', width: '100%', background: '#10b981', boxShadow: '0 4px 12px rgba(16, 185, 129, 0.15)' }; const actionBtn = { border: 'none', color: '#fff', padding: '11px 24px', borderRadius: '10px', fontWeight: '800', cursor: 'pointer', transition: '0.2s', width: '100%' }; const formWrapper = { display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', padding: '20px', background: '#ffffff', fontFamily: 'Inter, sans-serif' }; const formCard = { background: '#fff', padding: '26px', borderRadius: '24px', border: '1px solid #EDEBF5', width: '100%', maxWidth: '600px', boxShadow: '0 10px 30px rgba(112, 101, 186, 0.08)' }; const labelStyle = { display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#475569', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }; const mandatoryStar = { color: '#ef4444', fontWeight: '900' }; const miniLabel = { display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#475569', marginBottom: '4px', textTransform: 'uppercase' }; const inputStyle = { width: '100%', padding: '11px', borderRadius: '10px', border: '1px solid #E4E1F5', fontSize: '1rem', outline: 'none', marginBottom: '12px', background: '#F8F7FC', fontWeight: '600', color: '#1e293b', boxSizing: 'border-box' }; const flexRow = { display: 'flex', gap: '14px', alignItems: 'center', marginBottom: '2px' }; const nestedBox = { background: '#F8F7FC', padding: '14px', borderRadius: '16px', border: '1px solid #E4E1F5', marginBottom: '16px' }; const addSecBtn = { width: '100%', padding: '10px', background: ACCENT, color: '#fff', border: 'none', borderRadius: '10px', fontWeight: '700', cursor: 'pointer', fontSize: '0.85rem' }; const secBadgeRow = { display: 'flex', justifyContent: 'space-between', background: '#fff', padding: '10px 15px', borderRadius: '10px', border: '1px solid #E4E1F5', fontSize: '0.85rem', fontWeight: '600' }; const cancelBtn = { padding: '12px 24px', background: '#F1EFFA', color: '#475569', border: 'none', borderRadius: '12px', fontWeight: '700', cursor: 'pointer' }; const summaryVaultBox = { background: '#F8F7FC', border: '1px solid #E4E1F5', padding: '20px', borderRadius: '16px', textAlign: 'left', margin: '20px 0 30px 0' }; const sumLine = { display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #f1f5f9', fontSize: '0.9rem', fontWeight: '500' }; const modeToggleRow = { display: 'flex', gap: '10px', background: '#F1EFFA', padding: '5px', borderRadius: '12px', marginBottom: '15px' }; const modeBtn = { flex: 1, padding: '10px', border: 'none', borderRadius: '10px', cursor: 'pointer', fontWeight: '700', fontSize: '0.85rem', transition: '0.3s' }; 

const miniSectionActionControlBtn = {
  padding: '4px 10px',
  borderRadius: '6px',
  border: '1px solid #cbd5e1',
  background: '#ffffff',
  color: '#334155',
  fontSize: '0.75rem',
  fontWeight: '700',
  cursor: 'pointer',
  transition: 'all 0.15s ease'
};

// Look of the Negative Mark field while it is disabled (Subjective question type).
const dimmedLabel = { opacity: 0.45 };
const dimmedInput = { background: '#ECEBF3', color: '#94a3b8', WebkitTextFillColor: '#94a3b8', cursor: 'not-allowed', opacity: 0.6 };

// Standard Mock Test card on the selection screen (app accent theme).
const standardMockCardStyle = { background: '#ffffff', padding: '26px', borderRadius: '24px', border: '1px solid #e2e8f0', cursor: 'pointer', transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', textAlign: 'left', boxShadow: '0 6px 24px rgba(112, 101, 186, 0.16)' };
const standardIconFrame = { width: '48px', height: '48px', borderRadius: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#EDEBF7', border: '1px solid #D9D5F0' };
const standardBadge = { background: '#EDEBF7', color: ACCENT, padding: '4px 10px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '700', letterSpacing: '0.2px' };
const standardActionBtn = { border: 'none', color: '#fff', padding: '12px 24px', borderRadius: '12px', fontWeight: '700', fontSize: '0.92rem', cursor: 'pointer', transition: '0.2s', width: '100%', background: ACCENT, boxShadow: '0 4px 12px rgba(112, 101, 186, 0.18)' };

// Standard Mock Test form (exam picker and pattern summary).
const qsMutedText = { fontSize: '0.78rem', color: '#64748b', fontWeight: '500', margin: '0 0 10px 0', lineHeight: '1.4' };
const qsErrorText = { fontSize: '0.78rem', color: '#b91c1c', fontWeight: '600', margin: '0 0 8px 0', lineHeight: '1.4' };
const qsChipStyle = { padding: '7px 12px', borderRadius: '999px', border: `1px solid ${ACCENT}`, fontSize: '0.8rem', fontWeight: '700', cursor: 'pointer', maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'left' };
const qsChipSecondary = { ...qsChipStyle, border: '1px solid #64748b', background: '#fff', color: '#64748b' };
const qsBadge = { background: '#e0e7ff', color: '#4f46e5', padding: '3px 8px', borderRadius: '8px', fontSize: '0.7rem', fontWeight: '700' };
const qsBadgeWarn = { ...qsBadge, background: '#fef3c7', color: '#92400e' };
const qsQualifyingTag = { background: '#fef3c7', color: '#92400e', padding: '2px 7px', borderRadius: '6px', fontSize: '0.65rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.3px' };
const qsSectionCard = { background: '#fff', padding: '10px 12px', borderRadius: '10px', border: '1px solid #E4E1F5', minWidth: 0 };
const qsEditGrid = { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '8px' };
const qsEditGrid3 = { ...qsEditGrid, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }; // no per-section time (one combined timer)
const qsInvalidInput = { border: '1px solid #ef4444', background: '#fef2f2' };
const qsChoiceMissing = { border: '1px solid #fca5a5', background: '#fffafa' };
const qsTotalsRow = { display: 'flex', flexWrap: 'wrap', gap: '6px 16px', fontSize: '0.82rem', color: '#334155', fontWeight: '600', padding: '10px 0', borderTop: '1px solid #E4E1F5', borderBottom: '1px solid #E4E1F5' };
const qsClearBtnSmall = { marginLeft: 'auto', padding: '4px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', flexShrink: 0 };
const qsLinkBtn = { background: 'none', border: 'none', padding: 0, color: ACCENT, fontWeight: '700', fontSize: '0.82rem', cursor: 'pointer', textDecoration: 'underline' };

export default AiTests;
