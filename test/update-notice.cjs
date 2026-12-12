'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

test('the update notice survives Later and requires confirmation to download and restart', async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-notice-'));
  let app;
  t.after(async () => {
    if (app) await app.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ theme: 'light', claudeAccess: false, notifications: false }));
  app = await _electron.launch({
    executablePath: require('electron'), args: [path.join(__dirname, 'fixtures/update-notice-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await app.firstWindow();
  const shell = page => page.url().endsWith('/index.html');
  const page = app.windows().find(shell) || await app.waitForEvent('window', shell);
  page.setDefaultTimeout(10000);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw Error('Expected hidden test window');
    win.on('show', () => { throw Error('Test window became visible'); });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(960, 680);
  });
  const notice = page.locator('#update-notice');
  const log = () => app.evaluate(() => globalThis.updateLog);
  const approve = answer => app.evaluate((_, value) => { globalThis.approveUpdate = value; }, answer);
  async function checkNotice(label) {
    await notice.filter({ hasText: label }).waitFor();
    assert.ok(await notice.evaluate(button => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      const lock = box('#toolbar-lock');
      const controls = navigator.windowControlsOverlay?.getTitlebarAreaRect();
      const right = controls?.width ? controls.right : innerWidth - 138;
      return rect.top >= 0 && rect.bottom <= box('.toolbar').top && rect.right < lock.left && lock.right <= right &&
        rect.left >= box('#workspaces').right && button.scrollWidth <= button.clientWidth;
    }), 'Notice fits between workspaces and native window controls');
  }

  await page.waitForFunction(async () => (await window.duo.getState()).update.phase === 'checking');
  assert.ok(await notice.isHidden());
  await app.evaluate(() => globalThis.offerUpdate());
  await checkNotice('Update available');
  await notice.click();
  await page.click('#edit');
  await checkNotice('Update available');
  assert.deepEqual(await log(), ['Download']);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(350);
  const results = path.resolve(__dirname, '../test-results');
  await fs.mkdir(results, { recursive: true });
  await page.screenshot({ path: path.join(results, 'update-notice.png') });
  await page.locator('.app-header').screenshot({ path: path.join(results, 'update-header.png') });
  await approve(true);
  await notice.click();
  await checkNotice('Restart to update');
  await page.evaluate(() => window.duo.setTheme('dark'));
  await page.mouse.move(2, 2);
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(results, 'update-ready.png') });
  await approve(false);
  await notice.click();
  await checkNotice('Restart to update');
  assert.deepEqual(await log(), ['Download', 'Download', 'download', 'Restart and update']);
  await approve(true);
  await notice.click();
  await page.waitForFunction(async () => (await window.duo.getState()).update.phase === 'installing');
  assert.deepEqual((await log()).slice(-2), ['Restart and update', [true, true]]);
});
