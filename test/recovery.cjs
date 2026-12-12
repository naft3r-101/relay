'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

test('recovery preserves the profile and turning off its PIN requires confirmation', async t => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-recovery-'));
  const results = path.resolve(__dirname, '../test-results');
  await fs.mkdir(results, { recursive: true });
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
  const dialog = page.locator('#pin-dialog');
  const filled = dialog.locator('.pin-dots i.filled');
  async function openConfirmation(button) {
    await page.click(button);
    await page.waitForSelector('#pin-dialog:modal #verify-pin:focus');
    assert.equal(await page.getAttribute('#verify-pin', 'type'), 'password');
    assert.equal(await page.inputValue('#verify-pin'), '');
    assert.equal(await dialog.locator('.pin-dots i').count(), 4);
    assert.equal(await filled.count(), 0);
  }
  async function checkDismissed() {
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.inputValue('#verify-pin'), '');
    assert.equal(await filled.count(), 0);
    assert.ok(await page.isVisible('#disable-pin'));
    assert.equal(await page.evaluate(async () => (await window.duo.getState()).sessions.people.length), 1);
  }
  async function preview(theme) {
    await page.mouse.move(2, 2);
    await page.waitForTimeout(350);
    assert.ok(await dialog.evaluate(d => d.scrollHeight <= d.clientHeight && d.scrollWidth <= d.clientWidth));
    await dialog.screenshot({ path: path.join(results, 'pin-off-' + theme + '.png') });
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
  await openConfirmation('#issue-recovery');
  await page.keyboard.type('0123');
  assert.equal(await filled.count(), 4);
  await page.click('#pin-submit');
  await page.waitForSelector('#recovery-code:read-only');
  assert.equal(await page.inputValue('#verify-pin'), '');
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

  await page.evaluate(() => window.duo.setTheme('light'));
  await page.click('#edit');
  await page.click('#sessions-page');
  await openConfirmation('#disable-pin');
  await preview('light');
  await page.keyboard.type('84');
  assert.equal(await filled.count(), 2);
  await page.keyboard.press('Escape');
  await checkDismissed();
  await openConfirmation('#disable-pin');
  await page.keyboard.type('8426');
  await page.click('#pin-cancel');
  await checkDismissed();
  await openConfirmation('#disable-pin');
  await page.keyboard.type('8');
  await page.click('#pin-dismiss');
  await checkDismissed();

  await page.evaluate(() => window.duo.setTheme('dark'));
  await openConfirmation('#disable-pin');
  await page.keyboard.type('0123');
  await page.click('#pin-submit');
  await page.waitForSelector('#pin-feedback:not(:empty)');
  await page.waitForSelector('#verify-pin:focus');
  assert.equal(await page.inputValue('#verify-pin'), '');
  assert.equal(await filled.count(), 0);
  await page.keyboard.type('8426');
  assert.equal(await filled.count(), 4);
  await preview('dark');
  assert.ok(await dialog.isVisible());
  assert.equal(await page.evaluate(async () => (await window.duo.getState()).sessions.people.length), 1);
  await page.click('#pin-submit');
  await dialog.waitFor({ state: 'hidden' });
  await page.waitForSelector('#person-name');
  assert.equal(await page.inputValue('#verify-pin'), '');
  assert.equal(await page.evaluate(async () => (await window.duo.getState()).sessions.people.length), 0);
});
