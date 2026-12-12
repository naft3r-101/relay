'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

test('Relay prompts cover native views, keep the safe default and give focus back', async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-prompts-'));
  const results = path.resolve(__dirname, '../test-results');
  await fs.mkdir(results, { recursive: true });
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  });
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ theme: 'light', notifications: false, claudeAccess: false }));
  app = await _electron.launch({
    executablePath: require('electron'), args: [path.join(__dirname, 'fixtures/prompts-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await app.firstWindow();
  const shell = p => p.url().endsWith('/index.html');
  const page = app.windows().find(shell) || await app.waitForEvent('window', shell);
  page.setDefaultTimeout(12000);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw Error('Expected hidden test window');
    win.on('show', () => { throw Error('Test became visible'); });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(960, 680);
    // A media request would normally bring Relay out of the tray.
    win.show = win.focus = () => {};
  });
  const visibleSites = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
    .filter(v => v.getVisible() && v.webContents.getURL().startsWith('https://')).length);
  const dialog = page.locator('#relay-dialog');
  async function check(kind) {
    await page.waitForSelector('#relay-dialog[open][data-kind=' + kind + ']');
    assert.equal(await visibleSites(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.id), kind === 'help' ? 'dialog-accept' : 'dialog-cancel');
    assert.ok(await dialog.evaluate(d => d.matches(':modal') && d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight));
    await page.mouse.move(2, 2);
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(results, 'prompt-' + kind + '.png') });
  }

  await page.waitForSelector('#placeholder', { state: 'hidden' });
  await page.click('#help');
  await check('help');
  await page.getByText('Telegram and Discord', { exact: true }).click();
  assert.equal(await page.locator('#dialog-help details[open]').count(), 1);
  await page.click('#dialog-accept');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await visibleSites(), 1);

  await app.evaluate(({ Menu }) => {
    const popup = Menu.prototype.popup;
    Menu.prototype.popup = function () {
      Menu.prototype.popup = popup;
      this.items.find(item => item.label.startsWith('Reset ')).click();
    };
  });
  await page.click('#menu');
  await check('reset');
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await visibleSites(), 1);
  await page.evaluate(() => window.duo.setTheme('dark'));

  const permission = app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const contents = win.contentView.children.find(v => v.getVisible() && v.webContents.getURL().startsWith('https://web.whatsapp.com/')).webContents;
    const request = globalThis.mediaHandlers.get(contents.session);
    return new Promise(resolve => request(contents, 'media', resolve, { mediaTypes: ['audio', 'video'] }));
  });
  await check('media');
  assert.match(await page.textContent('#dialog-title'), /microphone and camera/);
  await page.keyboard.press('Escape');
  assert.equal(await permission, false);
  assert.equal(await visibleSites(), 1);
  await page.click('#edit');
  await page.click('#help');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await page.isVisible('#settings'));
});
