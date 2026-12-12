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
  const dialog = page.locator('#relay-dialog');
  const log = () => app.evaluate(() => globalThis.updateLog);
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
  const version = await app.evaluate(() => globalThis.offerUpdate());
  const results = path.resolve(__dirname, '../test-results');
  await fs.mkdir(results, { recursive: true });
  async function screenshot(file) {
    await page.mouse.move(2, 2);
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(results, file + '.png') });
    if (file.startsWith('prompt-')) await dialog.screenshot({ path: path.join(results, file + '-card.png') });
  }
  async function openPrompt(action) {
    await notice.click();
    await dialog.waitFor();
    assert.ok(await dialog.evaluate(el => el.matches(':modal')));
    assert.ok((await dialog.locator('#dialog-title').innerText()).includes(version));
    assert.match(await dialog.locator('#dialog-accept').innerText(), action);
    assert.match(await dialog.locator('#dialog-cancel').innerText(), /Later/i);
  }
  async function dismiss(selector) {
    if (selector) await dialog.locator(selector).click();
    else await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }

  await checkNotice('Update available');
  await openPrompt(/Download/i);
  assert.match(await dialog.innerText(), /119\s*MB/i);
  await screenshot('prompt-update');
  await dismiss();
  await openPrompt(/Download/i);
  await dismiss('#dialog-cancel');
  await page.click('#edit');
  await checkNotice('Update available');
  assert.deepEqual(await log(), []);
  await screenshot('update-notice');
  await page.locator('.app-header').screenshot({ path: path.join(results, 'update-header.png') });
  await openPrompt(/Download/i);
  await dialog.locator('#dialog-accept').click();
  await checkNotice('Restart to update');
  await page.evaluate(() => window.duo.setTheme('dark'));
  await screenshot('update-ready');
  await openPrompt(/Restart/i);
  await screenshot('prompt-restart');
  await dismiss('#dialog-close');
  await openPrompt(/Restart/i);
  await dismiss('#dialog-cancel');
  await checkNotice('Restart to update');
  assert.deepEqual(await log(), ['download']);
  await openPrompt(/Restart/i);
  await dialog.locator('#dialog-accept').click();
  await checkNotice('Installing');
  assert.equal((await page.evaluate(() => window.duo.getState())).update.phase, 'installing');
  assert.deepEqual(await log(), ['download', [true, true]]);
});
