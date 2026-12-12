'use strict';

// Chromium batches writes. Do not depend on a normal window close: Windows may
// terminate the app without running Electron's usual quit events.
function createSessionPersistence({ intervalMs = 15000, cookieDelayMs = 250, onError = console.error } = {}) {
  const sessions = new Map();
  let interval;
  let cookieTimer;

  function reportError(error) {
    onError('Could not save the local session:', error.message);
    return false;
  }

  function flush() {
    const writes = [];
    for (const ses of sessions.keys()) {
      try {
        // Dispatch both writes immediately, including during query-session-end.
        ses.flushStorageData();
        writes.push(ses.cookies.flushStore().then(() => true, reportError));
      } catch (error) {
        reportError(error);
        writes.push(Promise.resolve(false));
      }
    }
    return Promise.all(writes).then((results) => results.every(Boolean));
  }

  function track(ses) {
    if (sessions.has(ses)) return;
    const onCookieChanged = () => {
      clearTimeout(cookieTimer);
      cookieTimer = setTimeout(() => { void flush(); }, cookieDelayMs);
      cookieTimer.unref();
    };
    sessions.set(ses, onCookieChanged);
    ses.cookies.on('changed', onCookieChanged);
  }

  function start() {
    if (interval) return;
    interval = setInterval(() => { void flush(); }, intervalMs);
    interval.unref();
  }

  function stop() {
    clearInterval(interval);
    clearTimeout(cookieTimer);
    interval = undefined;
    for (const [ses, listener] of sessions) ses.cookies.removeListener('changed', listener);
    sessions.clear();
  }

  return { track, start, flush, stop };
}

module.exports = { createSessionPersistence };
