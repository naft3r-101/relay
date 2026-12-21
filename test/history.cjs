'use strict';

// The Browser tab's history panel and last page, with sample pages and a restart: the button and
// Ctrl+H, the page making room, search, opening, removing, clearing after a question, and a last
// page that no longer answers.
const { _electron } = require('playwright-core');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const errors = [];
let profile, app, page;

async function launch() {
  app = await _electron.launch({ executablePath: require('electron'),
    args: [path.join(__dirname, 'fixtures', 'browser-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }, colorScheme: null });
  await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(1180, 760);
  });
  page = app.windows().find(w => w.url().endsWith('/index.html')) ||
    await app.waitForEvent('window', w => w.url().endsWith('/index.html'));
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await waitForApp(page, async () => !!(await window.duo?.getState())?.accounts.length);
}
const at = (href) => waitForApp(page, async (href) => { const s = await window.duo.getState(); return s.browse?.address === href && !s.accounts.find(a => a.id === 'browser').loading; }, href, { timeout: 10000 });
const go = async (text) => { await page.fill('#address', text); await page.press('#address', 'Enter'); };
const rows = () => page.locator('.history-item .history-name').allTextContents();
const seen = (names) => page.waitForFunction((names) => JSON.stringify([...document.querySelectorAll('.history-item .history-name')].map(e => e.textContent)) === names, JSON.stringify(names));
const siteWidth = () => app.evaluate(({ BrowserWindow, session }) => BrowserWindow.getAllWindows()[0].contentView.children
  .find(view => view.webContents.session === session.fromPartition('persist:browser')).getBounds().width);
const pressInSite = (keyCode) => app.evaluate(({ session, webContents }, keyCode) => {
  const contents = webContents.getAllWebContents().find(c => c.session === session.fromPartition('persist:browser'));
  contents.focus();
  for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode, modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] });
}, keyCode);
const saved = async () => JSON.parse(await fs.readFile(path.join(profile, 'browser-history.json'), 'utf8'));

(async () => {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-history-'));
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ claudeAccess: false, activeId: 'browser', theme: 'light', notifications: false, memorySaver: true }));
  try {
    await launch();
    // A new profile starts on Google, with nothing in its history.
    await at('https://www.google.com/');
    const full = await siteWidth();
    await page.click('#history-button');
    await page.waitForSelector('#history:not([hidden])');
    assert.equal(await page.textContent('#history-empty'), 'Pages you visit in Browser show up here.');
    assert.equal(await page.isDisabled('#history-clear'), true);
    assert.equal(await siteWidth(), full - 320, 'the page makes room for the panel');
    // Pages appear while it is open, by title, newest first.
    await go('example.org/one');
    await at('https://example.org/one');
    await go('example.net/two');
    await at('https://example.net/two');
    await go('example.org/three');
    await at('https://example.org/three');
    await seen(['example.org/three', 'example.net/two', 'example.org/one']);
    assert.deepEqual(await page.locator('#history-list h3').allTextContents(), ['Today']);
    // Search, open from the keyboard, and the opened page becomes the newest.
    await page.fill('#history-search', 'example.org one');
    await seen(['example.org/one']);
    await page.fill('#history-search', 'nothing like it');
    await page.waitForFunction(() => document.getElementById('history-empty').textContent === 'No pages match your search.');
    await page.press('#history-search', 'Escape');
    await seen(['example.org/three', 'example.net/two', 'example.org/one']);
    await page.press('#history-search', 'ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await at('https://example.net/two');
    await seen(['example.net/two', 'example.org/three', 'example.net/two', 'example.org/one']);
    // Remove one.
    await page.hover('.history-item >> nth=1');
    await page.click('.history-item >> nth=1 >> .history-remove');
    await seen(['example.net/two', 'example.net/two', 'example.org/one']);
    // Ctrl+H from the page closes and opens it; Escape closes it and the page gets its width back.
    await pressInSite(process.platform === 'darwin' ? 'Y' : 'H');
    await page.waitForSelector('#history', { state: 'hidden' });
    assert.equal(await siteWidth(), full);
    await pressInSite(process.platform === 'darwin' ? 'Y' : 'H');
    await page.waitForSelector('#history:not([hidden])');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'history-search');
    // It belongs to Browser: another tab and Settings don't show it, and coming back does.
    await page.click('#tab-personal');
    await page.waitForSelector('#history', { state: 'hidden' });
    assert.equal(await page.isVisible('#history-button'), false);
    assert.equal(await page.evaluate(() => window.duo.history('list')), undefined);
    await page.click('#tab-browser');
    await page.waitForSelector('#history:not([hidden])');
    await page.press('#history-search', 'Escape');
    await page.waitForSelector('#history', { state: 'hidden' });
    await go('example.org/last');
    await at('https://example.org/last');
    await app.close();

    // After a restart the tab is on the last page, with its history, and the panel closed.
    await launch();
    await at('https://example.org/last');
    assert.equal(await page.isVisible('#history'), false);
    await page.click('#history-button');
    await seen(['example.org/last', 'example.net/two', 'example.net/two', 'example.org/one']);
    // Clearing asks first.
    await page.click('#history-clear');
    await page.waitForSelector('#relay-dialog[open]');
    assert.equal(await page.textContent('#dialog-title'), 'Clear Browser history?');
    await page.click('#dialog-cancel');
    assert.equal((await rows()).length, 4);
    await page.click('#history-clear');
    await page.waitForSelector('#relay-dialog[open]');
    await page.click('#dialog-accept');
    await seen([]);
    assert.deepEqual(await saved(), { last: '', visits: [] });
    await app.close();

    // Cleared: back to Google.
    await launch();
    await at('https://www.google.com/');
    await app.close();

    // A last page that no longer answers says so, and the address field still goes elsewhere.
    await fs.writeFile(path.join(profile, 'browser-history.json'), JSON.stringify({ last: 'https://down.example/', visits: [] }));
    await launch();
    await waitForApp(page, async () => !!(await window.duo.getState()).accounts.find(a => a.id === 'browser').error);
    await go('example.org/works');
    await at('https://example.org/works');
    assert.equal(await page.evaluate(async () => (await window.duo.getState()).accounts.find(a => a.id === 'browser').error), '');
    assert.deepEqual(errors.filter(e => !/ERR_FAILED/.test(e)), []);
    console.log('PASS Browser history: button and Ctrl+H, room beside the page, live titles, search, keyboard, open, remove, clear after a question, last page after a restart, and a last page that is gone');
  } finally {
    await app.close().catch(() => {});
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error, errors); process.exitCode = 1; });
