'use strict';

// Run the real window and its views with local fixture pages, never a live login.
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

let application, page, profile;
const errors = [];
const state = () => page.evaluate(() => window.duo.getState());
const ready = id => waitForApp(page, async id =>
  (await window.duo.getState()).accounts.some(a => a.id === id && a.ready), id);

async function launch() {
  application = await _electron.launch({
    executablePath: require('electron'),
    args: [path.join(__dirname, 'fixtures', 'people-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await application.firstWindow();
  const shell = w => w.url().endsWith('/index.html');
  page = application.windows().find(shell) || await application.waitForEvent('window', shell);
  page.on('pageerror', e => errors.push(e.message));
  await application.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw Error('Expected a hidden test window');
    win.setSize(960, 680);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
  });
  await ready('personal');
}

async function checkViews(count) {
  const metrics = await application.evaluate(async ({ BrowserWindow, webContents }, count) => {
    const win = BrowserWindow.getAllWindows()[0];
    // Count unattached pages too, so merely hiding or detaching a view fails.
    const sites = () => webContents.getAllWebContents().filter(c => !c.getURL().startsWith('file:'));
    for (let i = 0; i < 50 && sites().length !== count; i++) await new Promise(resolve => setTimeout(resolve, 50));
    return {
      pages: sites().length, views: win.contentView.children.length,
      throttled: sites().every(c => c.getBackgroundThrottling()),
      tipOnTop: win.contentView.children.at(-1).webContents.getURL().endsWith('/tip.html')
    };
  }, count);
  assert.deepEqual(metrics, { pages: count, views: count + 1, throttled: true, tipOnTop: true });
}

const messenger = script => application.evaluate(({ session, webContents }, script) => {
  const ses = session.fromPartition('persist:messenger');
  const contents = webContents.getAllWebContents().find(c => c.session === ses);
  if (!contents) throw Error('Messenger is missing: ' + webContents.getAllWebContents().map(c => c.getURL()));
  return script ? contents.executeJavaScript(script) : contents.getZoomFactor();
}, script);

(async () => {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-memory-'));
  const file = path.join(profile, 'settings.json');
  await fs.writeFile(file, JSON.stringify({
    claudeAccess: false, themeMotion: false, memorySaver: 'false',
    removed: ['instagram', 'telegram', 'discord', 'yahoo', 'outlook', 'linkedin', 'business']
  }));
  await launch();
  await ready('messenger');
  await checkViews(2);
  await page.evaluate(() => window.duo.setMemorySaver('true'));
  assert.equal((await state()).memorySaver, false);
  await messenger("localStorage.login = 'saved'; window.draft = 'unsent'");
  await application.evaluate(({ session, webContents }) => {
    const ses = session.fromPartition('persist:messenger');
    webContents.getAllWebContents().find(c => c.session === ses).setZoomFactor(1.2);
  });
  await page.click('#edit');
  await page.click('#memory-saver');
  await page.waitForSelector('#memory-saver[aria-checked=true]');
  assert.ok(await page.locator('#settings').evaluate(el =>
    el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
  await page.click('#sleep-background');
  await page.waitForSelector('#relay-dialog[data-kind=sleep][open]');
  assert.match(await page.textContent('#dialog-detail'), /Messenger/);
  await page.click('#dialog-cancel');
  assert.equal(await messenger('window.draft'), 'unsent');
  await checkViews(2);
  await page.click('#sleep-background');
  await page.click('#dialog-accept');
  await page.waitForSelector('#sleep-background:disabled');
  await checkViews(1);
  assert.equal(await page.getAttribute('#tab-messenger', 'aria-label'), 'Messenger, sleeping');
  assert.equal((await state()).accounts.find(a => a.id === 'messenger').ready, false);
  console.log('PASS enabling Memory saver keeps drafts, Cancel keeps both pages, confirmation releases the background page');
  await application.close();
  application = null;
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).memorySaver, true);

  await launch();
  await checkViews(1);
  await page.evaluate(() => window.duo.switchWorkspace('work'));
  await ready('business');
  await checkViews(2);
  await page.evaluate(() => window.duo.switchWorkspace('default'));
  await page.click('#tab-messenger');
  await ready('messenger');
  await checkViews(3);
  assert.equal(await messenger('localStorage.login'), 'saved');
  assert.ok(Math.abs(await messenger() - 1.2) < 0.001);
  await page.click('#edit');
  await page.click('#sleep-background');
  await page.waitForSelector('#relay-dialog[open]');
  assert.match(await page.textContent('#dialog-detail'), /Business WhatsApp/);
  await page.click('#dialog-accept');
  await page.waitForSelector('#sleep-background:disabled');
  await checkViews(1);
  assert.equal(await messenger('localStorage.login'), 'saved');
  await page.click('#memory-saver');
  await ready('personal');
  await checkViews(2);
  assert.deepEqual(errors, []);
  console.log('PASS on-demand startup, workspace changes, saved storage and zoom, and restoring automatic loading');
})().catch(error => {
  console.error(error, errors);
  process.exitCode = 1;
}).finally(async () => {
  await application?.close();
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});
