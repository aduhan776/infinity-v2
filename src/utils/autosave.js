// --- 💾 THE RUNNING TEST ON THIS DEVICE ---
// Paused tests and BrainFeed sessions live only on the server. The one thing
// kept on the device is the test that is being written right now, so a reload
// or a lost connection does not cost any answers. It belongs to one account
// (the user id is in the key: phones are shared) and is removed when the test
// is submitted or paused.

const PREFIX = 'infinity_running_test_';
const keyOf = (userId, testId) => `${PREFIX}${userId}_${testId}`;

export function readAutosave(userId, testId) {
  try {
    return JSON.parse(localStorage.getItem(keyOf(userId, testId)));
  } catch (err) {
    console.error('Could not read the saved test:', err);
    return null;
  }
}

export function writeAutosave(userId, testId, snapshot) {
  try {
    localStorage.setItem(keyOf(userId, testId), JSON.stringify(snapshot));
  } catch (err) {
    console.error('Could not save the test on this device:', err); // storage full or blocked: the server copy remains
  }
}

export function clearAutosave(userId, testId) {
  try { localStorage.removeItem(keyOf(userId, testId)); } catch { /* storage blocked: nothing was saved */ }
}

export const hasAnswers = (answers) => Object.values(answers || {}).some(v => v !== undefined && v !== null && v !== '');

// Which copy goes on? The device copy only when it is the only one or further
// ahead than the server's: same run and less time left on the clock.
//   sameTab: the page was reloaded in the middle of the test.
//   synced:  the server had this run once. If it has it no longer, the test was
//            submitted or deleted elsewhere and the device copy is out of date.
export function pickSavedRun(device, server, sameTab) {
  if (!device) return server;
  if (!server) return sameTab || (!device.synced && hasAnswers(device.answers)) ? device : null;
  return device.attemptId === server.attemptId && device.rawSeconds < server.rawSeconds ? device : server;
}

// The account was deleted: removes what this device keeps for it (the running
// test, the list of chosen exams, the open BrainFeed session).
export function clearAccountFromDevice(userId) {
  try {
    Object.keys(localStorage).filter(key => key.includes(userId)).forEach(key => localStorage.removeItem(key));
    Object.keys(sessionStorage).filter(key => key.startsWith('infinity_')).forEach(key => sessionStorage.removeItem(key));
  } catch { /* storage blocked: nothing was saved */ }
}

// Until 31 Dec 2026 paused tests and BrainFeed sessions were kept on the device
// too, without the account they belong to. Removes what is left of that.
export function removeOldDeviceCopies() {
  try {
    Object.keys(localStorage)
      .filter(key => key.startsWith('infinity_autosave_') || ['infinity_saved_for_later', 'infinity_brainfeed_session', 'infinity_test_history'].includes(key))
      .forEach(key => localStorage.removeItem(key));
    indexedDB.deleteDatabase('InfinityLocalDB');
  } catch { /* storage blocked: nothing to remove */ }
}
