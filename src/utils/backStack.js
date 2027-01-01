// --- 🔙 SHARED BACK STACK ---
// One back press must close exactly ONE thing: the topmost open popup /
// drawer / sub-screen if there is one, otherwise normal page navigation.
//
// How it works: every overlay that opens pushes a marker history entry
// (same URL, state = { infinityBackClose: <id> }) and remembers its close
// callback here. A real back press therefore lands on the entry *below* the
// topmost marker, and the popstate handler closes that one overlay instead
// of letting the router navigate away.
//
// Two complications this handles:
//  * An overlay closed by its own ✕ / cancel button leaves its marker sitting
//    on top of the history stack. If that marker is still the current entry we
//    quietly consume it with history.back() (counted in `pendingBacks` so the
//    resulting popstate is ignored). If the same click also navigated, the
//    marker is buried and is skipped later by rule 2 instead.
//  * Landing on a marker whose overlay is already gone (a stale marker) would
//    otherwise cost the user a second back press, so we immediately go back
//    once more (`skipping`), and that skip landing never closes an overlay.
//
// A third complication — the "swap": one click closes overlay A and opens
// overlay B in the same React commit (AI Labs config -> confirm, for example).
// history.back() is ASYNCHRONOUS but the browser resolves its target entry at
// call time, so a pushState issued before that traversal lands inserts B's
// marker after A's while the traversal still goes to the entry *before* A.
// The user would end up on the base page with B's marker stranded ahead of
// them, and the next real back press would leave the page a press early.
// So while one of our own programmatic backs is in flight we do NOT push the
// new marker yet: it is queued in `deferredIds` and pushed once that back has
// landed. `failsafeTimer` releases the queue if the popstate never arrives, so
// a lost traversal can never leave registration permanently stuck.
//
// A fourth complication — page loads: history.state SURVIVES a reload, but our
// ids restart at 1 on every load. A marker written before a reload can end up
// being this load's own base entry (or simply sit below it), and its id can
// collide with a live overlay's id. Both would be misread — the first as a dead
// marker to skip past, the second as the live overlay itself. So every marker
// also carries `infinityBackSession`, a value minted once per page load: only
// markers from THIS load count, and a foreign marker on the entry we are about
// to push from is stripped back to an ordinary entry first.
//
// Never push a marker in response to a Back press. Chromium skips (on its Back
// button) any entry from which a page pushed without user activation, and a
// Back press is not user activation. So a screen that goes back to a previous
// screen must NOT re-register it; nest overlays instead (the lower one stays
// registered while the upper one is open).
//
// Never push before the page has had a user interaction. After a reload the page
// has no activation; Chromium marks the entry a no-activation push was made from
// as skippable and the next Back jumps past it (confirmed: reload + Back left the
// site). Markers registered before the first interaction wait in
// awaitingActivationIds and are pushed on the first pointer/key event. A Back
// press before that still closes the top overlay via rule 4, with nothing pushed.
//
// A marker entry keeps the router's own state (idx, key) of the page it belongs
// to. Without it react-router loses count of the entries, and everything opened
// from a screen with a marker looks like the first page of the app: Back then
// went to the Dashboard instead of the previous screen (fixed 1 Jan 2027).
//
// Coming back to a sub-screen: an overlay may have a name. expectReturn(name)
// says that the screen reopens this overlay when the user comes back to it. Its
// old marker is then not skipped but taken over by the reopened overlay, so
// nothing has to be pushed in response to a Back press.
//
// Plain JS on purpose — no React — so a future Capacitor Android back-button
// listener can call closeTopOverlay() directly.

const MARKER_KEY = 'infinityBackClose';
const SESSION_KEY = 'infinityBackSession';
const NAME_KEY = 'infinityBackName';
const SESSION = Math.random().toString(36).slice(2) + Date.now().toString(36);
const FAILSAFE_MS = 1000;

let stack = [];
let nextId = 1;
let pendingBacks = 0;
let skipping = false;
let listenerAttached = false;
let deferredIds = [];
let failsafeTimer = null;
let returningTo = null; // name of the overlay that is going to be reopened

// Sticky user activation: true once the user has clicked/tapped/typed on this page load.
// navigator.userActivation is missing in very old browsers -> treat as active (old behaviour).
const pageHasActivation = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
let awaitingActivationIds = [];   // registered overlays whose marker waits for the first interaction
let activationListenersAttached = false;
const ACTIVATION_EVENTS = ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click'];

// One of our own programmatic backs is still travelling.
const isBackInFlight = () => pendingBacks > 0 || skipping;

const hasMarker = (s) => s?.[MARKER_KEY] != null;

// Attached lazily on first use and never removed — stale markers can still
// arrive while the stack is empty, and rule 2 needs to see them.
const ensureListener = () => {
  if (!listenerAttached) {
    window.addEventListener('popstate', handlePopState);
    listenerAttached = true;
  }
};

// The marker id only if it belongs to THIS page load; otherwise null.
const liveMarkerId = (s) => (hasMarker(s) && s[SESSION_KEY] === SESSION ? s[MARKER_KEY] : null);

// The router's part of a history state, without any marker.
const withoutMarker = (s) => {
  const rest = { ...s };
  delete rest[MARKER_KEY];
  delete rest[SESSION_KEY];
  delete rest[NAME_KEY];
  return rest;
};

const markerFor = (id, s) => {
  const name = stack.find(o => o.id === id)?.name;
  return { ...withoutMarker(s), [MARKER_KEY]: id, [SESSION_KEY]: SESSION, ...(name ? { [NAME_KEY]: name } : {}) };
};

// A marker of this page load whose overlay is gone, but is about to be reopened.
const isAwaited = (s) => hasMarker(s) && s[SESSION_KEY] === SESSION && !!returningTo && s[NAME_KEY] === returningTo;

const pushMarker = (id) => {
  const s = window.history.state;
  // A marker left by an earlier page load can be this page's own base entry:
  // make it an ordinary entry again so it is never skipped as a dead marker.
  if (hasMarker(s) && s[SESSION_KEY] !== SESSION) {
    window.history.replaceState(withoutMarker(s), '');
  }
  window.history.pushState(markerFor(id, s), '');
};

const flushAwaitingActivation = () => {
  if (!pageHasActivation()) return;
  detachActivationListeners();
  const ids = awaitingActivationIds;
  awaitingActivationIds = [];
  ids.forEach(id => { if (stack.some(o => o.id === id)) schedulePush(id); }); // keeps stack order
};

const onActivationEvent = () => {
  if (pageHasActivation()) flushAwaitingActivation();
  else setTimeout(flushAwaitingActivation, 0); // some engines set activation just after dispatch
};

function attachActivationListeners() {
  if (activationListenersAttached) return;
  activationListenersAttached = true;
  ACTIVATION_EVENTS.forEach(e => window.addEventListener(e, onActivationEvent, { capture: true, passive: true }));
}

function detachActivationListeners() {
  if (!activationListenersAttached) return;
  activationListenersAttached = false;
  ACTIVATION_EVENTS.forEach(e => window.removeEventListener(e, onActivationEvent, { capture: true }));
}

// Single place that decides WHEN a marker may be pushed.
function schedulePush(id) {
  if (!pageHasActivation()) { awaitingActivationIds.push(id); attachActivationListeners(); return; }
  if (isBackInFlight()) { deferredIds.push(id); return; }
  pushMarker(id);
}

const clearFailsafe = () => {
  if (failsafeTimer !== null) {
    clearTimeout(failsafeTimer);
    failsafeTimer = null;
  }
};

// Push the markers that were queued while a programmatic back was in flight.
const flushDeferred = () => {
  clearFailsafe();
  while (deferredIds.length > 0) {
    const id = deferredIds.shift();
    // Skip overlays that were closed again before their marker was pushed.
    if (stack.some(o => o.id === id)) {
      if (pageHasActivation()) pushMarker(id);
      else { awaitingActivationIds.push(id); attachActivationListeners(); }
    }
  }
};

// The popstate we are waiting for may never arrive (a dropped or swallowed
// traversal). Release the queue rather than deferring registrations forever.
const armFailsafe = () => {
  clearFailsafe();
  failsafeTimer = setTimeout(() => {
    failsafeTimer = null;
    pendingBacks = 0;
    skipping = false;
    flushDeferred();
  }, FAILSAFE_MS);
};

const handlePopState = () => {
  const wasSkipping = skipping;
  skipping = false;

  // 1. Our own programmatic back (an overlay closed itself via the UI).
  if (pendingBacks > 0) {
    pendingBacks--;
    if (pendingBacks === 0) flushDeferred();
    return;
  }

  // 2. Stale marker: its overlay is already closed (or it belongs to an earlier
  //    page load), so skip straight past it rather than making the user press
  //    back twice.
  const s = window.history.state;
  const live = liveMarkerId(s);
  if (hasMarker(s) && !(live != null && stack.some(o => o.id === live))) {
    if (isAwaited(s)) { // registerOverlay takes this marker over in a moment
      flushDeferred();
      return;
    }
    skipping = true;
    armFailsafe();
    window.history.back();
    return;
  }

  // 3. A landing caused by our own skip is never a user back press.
  if (wasSkipping) {
    flushDeferred();
    return;
  }

  // 4. Real back press: close exactly the topmost overlay.
  //    A foreign marker never matches, so it can never suppress the close.
  const landed = liveMarkerId(s);
  const top = stack[stack.length - 1];
  if (top && landed !== top.id) {
    stack.pop();
    // Its marker may never have been pushed (registered before the page had any
    // interaction). Drop the pending push: the overlay is closing now, and this
    // is what lets a Back press with no prior click still close it.
    const awaitingIdx = awaitingActivationIds.indexOf(top.id);
    if (awaitingIdx !== -1) awaitingActivationIds.splice(awaitingIdx, 1);
    top.close();
  }
};

// Registers an open overlay and pushes its marker history entry.
export const registerOverlay = (close, name) => {
  const id = nextId++;
  stack.push({ id, close, name });

  ensureListener();

  if (name && name === returningTo) {
    const s = window.history.state;
    const awaited = isAwaited(s);
    returningTo = null;
    if (awaited) {
      window.history.replaceState(markerFor(id, s), '');
      return id;
    }
  }

  // No URL argument when it is eventually pushed: same URL, marker entry only.
  // schedulePush decides whether that is now, after the first interaction, or
  // after an in-flight programmatic back has landed.
  schedulePush(id);
  return id;
};

// The overlay was closed by the UI (or unmounted) rather than by a back press.
export const unregisterOverlay = (id) => {
  const index = stack.findIndex(o => o.id === id);
  // Already removed — a real back press closed it, and history is correct.
  if (index === -1) return;
  stack.splice(index, 1);

  const aIdx = awaitingActivationIds.indexOf(id);
  if (aIdx !== -1) {
    // Its marker was never pushed (still waiting for the first interaction).
    awaitingActivationIds.splice(aIdx, 1);
    return;
  }

  const deferredIndex = deferredIds.indexOf(id);
  if (deferredIndex !== -1) {
    // Its marker was never pushed, so there is nothing to consume.
    deferredIds.splice(deferredIndex, 1);
    return;
  }

  if (liveMarkerId(window.history.state) === id) {
    // The marker is the current entry — consume it so the next back press
    // goes to the previous page instead of a dead entry.
    pendingBacks++;
    armFailsafe();
    window.history.back();
  }
  // Otherwise the marker is buried (the same click also navigated); leave it
  // alone, rule 2 skips it when the user eventually lands on it.
};

// The screen will reopen the overlay with this name when the user comes back to it.
export const expectReturn = (name) => { returningTo = name; };

// Exported for a future Capacitor Android hardware-back listener.
// Not wired anywhere yet.
export const closeTopOverlay = () => {
  if (stack.length === 0) return false;
  window.history.back();
  return true;
};
