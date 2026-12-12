'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

test('a one-time recovery code resets the PIN without opening or replacing the profile', async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-recovery-'));
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  });
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ notifications: false, claudeAccess: false }));
  app = await _electron.launch({
    executablePath: require('electron'), args: [path.join(__dirname, 'fixtures/people-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await app.firstWindow();
  const shell = view => view.url().endsWith('/index.html');
  const page = app.windows().find(shell) || await app.waitForEvent('window', shell);
  page.setDefaultTimeout(11000);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw Error('Expected hidden test window');
    win.on('show', () => { throw Error('Test window became visible'); });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(960, 680);
  });
  async function unlock(pin) {
    await page.waitForSelector('#unlock-pin:focus');
    await page.keyboard.type(pin);
    await page.waitForURL('**/index.html');
    await page.waitForFunction(async () => (await window.duo.getState()).accounts.some(a => a.id === 'personal' && a.ready));
  }
  const site = script => app.evaluate(({ BrowserWindow }, script) => {
    const view = BrowserWindow.getAllWindows()[0].contentView.children.find(v =>
      v.getVisible() && v.webContents.getURL().startsWith('https://'));
    return view.webContents.executeJavaScript(script);
  }, script);

  await page.click('#toolbar-lock');
  await page.fill('#person-name', 'Alex');
  await page.fill('#new-pin', '0123');
  await page.fill('#confirm-pin', '0123');
  await page.click('#save-profile');
  await unlock('0123');
  await site("localStorage.setItem('sample', 'same account')");
  await page.click('#edit');
  await page.click('#sessions-page');
  await page.click('#issue-recovery');
  await page.fill('#current-pin', '0123');
  await page.click('#save-profile');
  await page.waitForSelector('#recovery-code:read-only');
  const code = await page.inputValue('#recovery-code');
  assert.ok(code.length > 0);
  await page.click('#recovery-done');
  assert.ok(await page.evaluate(() => !document.getElementById('recovery-code')?.value));
  assert.equal(await page.evaluate(async () => (await window.duo.getState()).sessions.hasRecovery), true);
  await page.click('#toolbar-lock');
  await page.click('#forgot-pin');
  await page.waitForSelector('#reset-form');
  await page.focus('#reset-code');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.keyboard.type('1');
  assert.equal(await page.inputValue('#reset-code'), '1');
  await page.click('#reset-cancel');
  await page.click('#forgot-pin');
  assert.equal(await page.inputValue('#reset-code'), '');
  await page.fill('#reset-code', 'sample');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal(await page.inputValue('#reset-code'), '');
  await page.click('#forgot-pin');

  async function reset(value) {
    await page.focus('#reset-code');
    await page.keyboard.insertText(value);
    await page.fill('#reset-pin', '8426');
    await page.fill('#reset-confirm', '8426');
    await page.click('#reset-submit');
  }
  await reset((code[0] === 'A' ? 'B' : 'A') + code.slice(1));
  await page.waitForSelector('#reset-error:not(:empty)');
  assert.equal(await page.evaluate(() => typeof window.duo), 'undefined');
  await page.fill('#reset-code', '');
  await reset(code);
  await page.waitForSelector('#reset-form', { state: 'hidden' });
  assert.ok(page.url().endsWith('/locked.html'));
  await unlock('8426');
  assert.equal(await page.evaluate(async () => (await window.duo.getState()).sessions.hasRecovery), false);
  assert.equal(await site("localStorage.getItem('sample')"), 'same account');
});
