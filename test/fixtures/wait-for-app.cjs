'use strict';

// Relay's getState() is asynchronous. Playwright checks the truthiness of
// the returned Promise before it resolves, so poll the resolved value here.
module.exports = async function waitForApp(page, predicate, arg, { timeout = 30000, polling = 50 } = {}) {
  const deadline = Date.now() + timeout;
  while (!await page.evaluate(predicate, arg)) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for Relay: ' + predicate);
    await new Promise(resolve => setTimeout(resolve, polling));
  }
};
