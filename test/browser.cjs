'use strict';

// The Browser tab with sample pages: the address field, searches, links and new windows staying in
// the tab, Back and Forward, reload keeping the page, no camera or notifications, and a bar that fits.
const { _electron } = require('playwright-core');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const dir = path.resolve(__dirname, '..');
const errors = [];

(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-browser-'));
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({
    claudeAccess: false, activeId: 'browser', theme: 'light', notifications: false, groupApps: true
  }));
  const app = await _electron.launch({ executablePath: require('electron'),
    args: [path.join(__dirname, 'fixtures', 'browser-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }, colorScheme: null });
  try {
    await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isVisible()) throw Error('Expected a hidden test window');
      win.webContents.setBackgroundThrottling(false);
      win.webContents.beginFrameSubscription(() => {});
    });
    const page = app.windows().find(w => w.url().endsWith('/index.html')) ||
      await app.waitForEvent('window', w => w.url().endsWith('/index.html'));
    page.setDefaultTimeout(7000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    const browserState = () => page.evaluate(async () => (await window.duo.getState()).accounts.find(a => a.id === 'browser'));
    // The tab's page, read through the main process, so it works whichever address it is on.
    const site = (code) => app.evaluate(({ session, webContents }, code) => webContents.getAllWebContents()
      .find(c => c.session === session.fromPartition('persist:browser')).executeJavaScript(code), code);
    const at = (href) => page.waitForFunction(async (href) => (await window.duo.getState()).browse?.address === href &&
      document.getElementById('address').value === href, href);
    const go = async (text) => {
      await page.fill('#address', text);
      await page.press('#address', 'Enter');
    };

    await page.waitForSelector('#tab-browser[aria-selected=true]');
    await page.waitForFunction(async () => (await window.duo.getState()).accounts.find(a => a.id === 'browser').ready);
    await at('https://www.google.com/');
    // The tab's own page; Playwright follows it from one address to the next.
    const view = app.windows().find(w => w.url() === 'https://www.google.com/');
    view.setDefaultTimeout(7000);
    assert.equal(await page.isVisible('#address'), true);
    assert.equal(await page.getAttribute('#address', 'placeholder'), 'Search Google or type an address');
    assert.equal(await page.isDisabled('#site-back'), true);
    assert.equal(await page.textContent('#active-title'), 'Browser');
    assert.equal(await page.textContent('#status-text'), 'Browser');

    // An address without https://, then a search.
    await go('example.org/start');
    await at('https://example.org/start');
    assert.equal(await site('document.getElementById("where").textContent'), 'https://example.org/start');
    await page.waitForSelector('#site-back:enabled');
    await go('pizza near me');
    await at('https://www.google.com/search?q=pizza%20near%20me');
    await go('http://neverssl.com/');
    await at('http://neverssl.com/');

    // A link and a new window both open in the tab.
    const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    const before = await windows();
    await view.click('#next');
    await at('https://example.org/next');
    await view.click('#popup');
    await at('https://example.net/popup');
    assert.equal(await windows(), before, 'The new window opened in the tab, not a window of its own');

    // Back and Forward, then a reload stays on the page.
    await page.click('#site-back');
    await at('https://example.org/next');
    await page.click('#site-forward');
    await at('https://example.net/popup');
    await page.click('#reload');
    await page.waitForFunction(async () => !(await window.duo.getState()).accounts.find(a => a.id === 'browser').loading);
    await at('https://example.net/popup');

    // A title with a number in it isn't unread messages, and no site gets the camera or notifications.
    await site('document.title = "(3) Inbox"');
    await page.waitForTimeout(300);
    assert.equal((await browserState()).unread, 0);
    assert.equal(await page.isVisible('#unread-browser'), false);
    assert.equal(await site('navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "allowed", e => e.name)'), 'NotAllowedError');
    assert.equal(await site('Notification.requestPermission()'), 'denied');
    assert.equal(await page.evaluate(() => document.getElementById('relay-dialog').open), false);

    // Ctrl+L in the page goes to the address field; Escape puts the address back.
    await app.evaluate(({ session, webContents }) => {
      const contents = webContents.getAllWebContents().find(c => c.session === session.fromPartition('persist:browser'));
      contents.focus();
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'L', modifiers: ['control'] });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'L', modifiers: ['control'] });
    });
    await page.waitForFunction(() => document.activeElement?.id === 'address');
    await page.keyboard.type('half typed');
    await page.press('#address', 'Escape');
    await at('https://example.net/popup');

    // Nothing that isn't a web page.
    await go('file:///C:/Windows/win.ini');
    await page.waitForTimeout(300);
    assert.match((await page.evaluate(async () => (await window.duo.getState()).browse.address)), /^https:\/\/www\.google\.com\/search\?q=file/);

    // The bar and the footer fit at the narrowest window and wider.
    for (const w of [960, 1100, 1180, 1380]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 680), w);
      await page.waitForFunction(w => innerWidth === w, w);
      const fits = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        return box('#tab-kick').right < box('#edit').left && box('#tab-browser').right < box('#edit').left &&
          box('#menu').right < innerWidth && box('#site-nav').right <= box('#address').left &&
          box('#address').right < box('#status-text').left && box('.status-left').right <= box('.status-right').left &&
          box('#address').width >= 140;
      });
      assert.ok(fits, 'Controls at ' + w);
    }
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 760));
    await page.waitForTimeout(460);
    await page.screenshot({ path: path.join(dir, 'test-results', 'browser-tab.png') });

    // Settings groups Browser with Amazon, and other tabs show no address field.
    await page.click('#edit');
    await page.waitForSelector('#category-Web #app-browser');
    assert.equal(await page.isVisible('#address'), false);
    await page.click('#done');
    await page.click('#tab-personal');
    await page.waitForSelector('#address', { state: 'hidden' });
    await page.click('#tab-browser');
    await at('https://www.google.com/search?q=file%3A%2F%2F%2FC%3A%2FWindows%2Fwin.ini');
    assert.deepEqual(errors, []);
    console.log('PASS Browser address field, search, links and new windows in the tab, back/forward, reload in place, no unread, camera or notifications, Ctrl+L and Escape, fit at four widths');
  } finally {
    await app.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error, errors); process.exitCode = 1; });
