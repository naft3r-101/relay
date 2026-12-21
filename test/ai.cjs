'use strict';

// Only disposable, offline pages. Never start a real assistant or touch its configuration.
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const results = path.resolve(__dirname, '../test-results');
let app, page, profile;
const errors = [];

async function call(args, name = 'list_tabs', input = {}) {
  const messages = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'offline-test', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 'ping', method: 'ping' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name, arguments: input } }
  ];
  assert.ok(args.includes('--dev'));
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, args, {
      timeout: 18000, windowsHide: true, env: { ...process.env, DUO_DOOR_FILE: '', DUO_TEST_USER_DATA: profile }
    }, (error, out) => error ? reject(error) : resolve(out));
    child.stdin.end(messages.map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n');
  });
  const replies = new Map(stdout.trim().split('\n').map(line => {
    const { id, result } = JSON.parse(line);
    return [id, result];
  }));
  assert.equal(replies.get(1).protocolVersion, '2025-11-25');
  assert.deepEqual(replies.get('ping'), {});
  assert.deepEqual(replies.get(2).tools.map(t => t.name), ['list_tabs', 'read_tab', 'open_chat', 'browser_snapshot', 'browser_screenshot', 'browser_click', 'browser_type', 'browser_select', 'browser_press', 'browser_scroll', 'browser_fill_form', 'browser_hover', 'browser_drag', 'browser_wait_for', 'browser_navigate', 'send_message']);
  const result = replies.get(3);
  return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
}

async function start() {
  app = await _electron.launch({
    executablePath: require('electron'), colorScheme: null,
    args: [path.resolve(__dirname, 'fixtures/people-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await app.firstWindow();
  const shell = view => /\/(index|locked)\.html$/.test(view.url());
  page = app.windows().find(shell) || await app.waitForEvent('window', shell);
  page.setDefaultTimeout(12000);
  page.on('pageerror', e => errors.push(e.message));
  await app.evaluate(({ BrowserWindow, clipboard }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw Error('Test must stay hidden');
    win.on('show', () => { throw Error('Test became visible'); });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(960, 680);
    clipboard.writeText = text => { globalThis.copied = text; };
  });
}
const state = () => page.evaluate(() => window.duo.getState());
async function expectDialog(title, detail) {
  await page.waitForSelector('#relay-dialog[open]');
  assert.equal(await page.textContent('#dialog-title'), title);
  if (detail !== undefined) assert.equal(await page.textContent('#dialog-detail'), detail);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'dialog-cancel');
}
async function answerSend(action) {
  await expectDialog('Send a message to Sample on Personal WhatsApp?', 'Test');
  if (action === 'cancel') await screenshot('send-prompt');
  if (action === 'lock') return page.evaluate(() => window.duo.lock());
  await page.click('#dialog-' + action);
}
async function openAI() {
  await page.waitForURL('**/index.html');
  await page.waitForFunction(async () => (await window.duo.getState()).accounts.some(a => a.ready && a.id === 'personal'));
  await page.click('#edit');
  await page.click('#ai-page');
  await page.waitForSelector('#ai');
  return (await state()).ai;
}
async function pickClient(client) {
  await page.click('#ai-client .picker-button');
  await page.click(`#ai-client [role=option][data-value="${client}"]`);
  assert.equal(await page.locator('#ai-client').evaluate(el => el.value), client);
}
async function select(mode) {
  await page.click('#ai-modes [data-mode=' + mode + ']');
  await page.waitForFunction(async expected => {
    const { ai } = await window.duo.getState();
    return ai.mode === expected && ai.status === (expected === 'off' ? 'off' : 'ready');
  }, mode);
}
async function screenshot(file) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(results, 'ai-' + file + '.png') });
}
async function unlock(name, pin) {
  await page.waitForURL('**/locked.html');
  const button = page.locator('#choices button[aria-label=' + name + ']');
  if (await button.isVisible()) await button.click();
  await page.fill('#unlock-pin', pin);
  return openAI();
}
(async () => {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-ai-'));
  await fs.mkdir(results, { recursive: true });
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ theme: 'light', notifications: false }));
  await start();
  const initial = await openAI();
  assert.equal(initial.mode, 'off');
  const { args, codex, claude } = initial.setup;
  assert.match((await call(args)).error, /unlock/);
  assert.equal(await page.locator('#ai-client').evaluate(el => el.value), 'desktop');
  assert.equal(await page.isVisible('#ai-commands'), false);
  assert.equal(await page.evaluate(() => window.duo.connectAI('unknown')), 'failed');
  assert.equal(await page.evaluate(() => window.duo.loginAI('desktop')), 'failed');
  assert.equal(await app.evaluate(() => globalThis.connection), undefined);
  await page.click('#ai-connect');
  await page.waitForSelector('#ai-manual[open]');
  assert.match(await page.textContent('#ai-result'), /Codex CLI/);
  assert.deepEqual(await app.evaluate(() => globalThis.connection), { client: 'codex', args });
  await page.click('#ai-commands button:first-of-type >> nth=0');
  assert.equal(await app.evaluate(() => globalThis.copied), args[0]);
  await select('read');
  await page.waitForSelector('#ai-commands button:text-is("Copy") >> nth=0');
  await screenshot('desktop');
  for (const [client, command] of [['claude', claude], ['codex', codex]]) {
    await pickClient(client);
    await app.evaluate(() => { globalThis.setupResult = 'saved'; });
    await page.click('#ai-connect');
    await page.waitForSelector('#ai-result:text("Setup saved")');
    assert.deepEqual(await app.evaluate(() => globalThis.connection), { client, args });
    assert.equal(await page.isVisible('#ai-commands'), false);
    await page.click('#ai-manual summary');
    await page.click('#ai-commands button');
    assert.equal(await app.evaluate(() => globalThis.copied), command);
  }
  await pickClient('claude');
  await app.evaluate(() => { globalThis.setupResult = 'replace'; });
  await page.click('#ai-connect');
  await expectDialog('Replace the existing Relay connection?');
  await page.click('#dialog-cancel');
  await page.waitForSelector('#ai-result:text("cancelled")');
  await app.evaluate(() => { globalThis.setupResult = 'saved'; });
  await pickClient('desktop');
  await screenshot('connect');
  await page.click('#ai-connect');
  await page.waitForSelector('#ai-result:text("Setup saved")');
  await app.evaluate(() => { globalThis.signedOut = true; });
  for (const client of ['claude', 'codex']) {
    await pickClient(client);
    await page.click('#ai-connect');
    await page.waitForSelector('#ai-connect:text("Sign in")');
    assert.equal(await app.evaluate(() => globalThis.loginClient), undefined);
    if (client === 'claude') await screenshot('login');
    await page.click('#ai-connect');
    await page.waitForSelector('#ai-result:text("Signed in")');
    assert.equal(await app.evaluate(() => globalThis.loginClient), client);
    await app.evaluate(() => { globalThis.loginClient = undefined; });
  }
  await app.evaluate(() => { globalThis.signedOut = false; });
  await pickClient('desktop');
  console.log('PASS fresh install off, automatic and manual setup, cancel replacement, explicit CLI login only');
  await page.click('#ai-apps summary');
  await page.uncheck('#ai-options [value=all]');
  await page.check('#ai-options [value=personal]');
  await screenshot('apps');
  // Read-only requests must never get as far as asking for permission to send.
  await page.evaluate(() => {
    window.promptObserver = new MutationObserver(() => { window.promptOpened = true; });
    window.promptObserver.observe(document.getElementById('relay-dialog'), { attributeFilter: ['open'] });
  });
  const listed = await call(args);
  assert.deepEqual(listed.tabs.map(t => t.id), ['personal']);
  assert.match((await call(args, 'read_tab', { tab: 'personal' })).text, /Offline preview/);
  for (const [method, tab] of [['read_tab', 'business'], ['open_chat', 'personal'], ['send_message', 'personal']]) {
    assert.match((await call(args, method, { tab, name: 'Sample', text: 'Test' })).error, /allowed apps/);
  }
  for (const tab of ['gmail', ...(process.platform === 'win32' ? ['reddit'] : [])]) assert.match((await call(args, 'read_tab', { tab })).error, /Unsupported/);
  assert.equal(await page.evaluate(() => {
    window.promptObserver.disconnect();
    return !!window.promptOpened;
  }), false);
  console.log('PASS MCP handshake, real offline tab read, app filtering and denied read-only actions');
  await page.click('#ai-apps summary');
  await select('full');
  const message = { tab: 'personal', name: 'Sample', text: 'Test' };
  const [cancelled] = await Promise.all([call(args, 'send_message', message), answerSend('cancel')]);
  assert.equal(cancelled.sent, false);
  // Give just the offline personal tab a composer with a fake Send button.
  await page.click('#done');
  await page.waitForSelector('#settings', { state: 'hidden' });
  await app.evaluate(({ BrowserWindow }) => {
    const active = BrowserWindow.getAllWindows()[0].contentView.children.find(v => v.getVisible() && v.webContents.getURL().startsWith('https://web.whatsapp.com/'));
    return active.webContents.executeJavaScript(`(() => {
      if (!document.body.innerText.includes('Offline preview')) throw Error('Expected an offline page');
      document.body.innerHTML = '<div id="pane-side"><div><span title="Sample">Sample</span></div><div><span title="Other">Other</span></div></div><div id="main"><header>Sample</header><div data-pre-plain-text="">Offline</div><footer><textarea></textarea><button>Send</button></footer></div>';
      document.querySelector('button').onclick = () => {
        const input = document.querySelector('textarea');
        document.querySelector('[data-pre-plain-text]').textContent = 'Simulated send ' + input.value;
        input.value = '';
      };
    })()`);
  });
  const [approved] = await Promise.all([call(args, 'send_message', message), answerSend('accept')]);
  assert.equal(approved.sent, true, JSON.stringify(approved));
  assert.match(JSON.stringify(approved.open), /Simulated send Test/);
  await page.click('#ai-indicator');
  await page.evaluate(() => window.duo.setTheme('dark'));
  await screenshot('full');
  await page.click('#done');
  await page.click('#ai-indicator');
  assert.equal((await state()).settingsPage, 'ai');
  console.log('PASS approved send to an offline composer, Cancel prevents a send, footer opens AI settings');
  await page.evaluate(() => window.duo.profile('setup', { name: 'Alex', next: '1234', confirm: '1234' }));
  await page.waitForURL('**/locked.html');
  assert.match((await call(args)).error, /unlock/);
  const owner = await unlock('Alex', '1234');
  assert.equal(owner.mode, 'off');
  assert.ok(owner.setup.args.includes('--profile=owner'));
  await pickClient('claude');
  await page.click('#ai-connect');
  await page.waitForSelector('#ai-result:text("Setup saved")');
  assert.deepEqual(await app.evaluate(() => globalThis.connection), { client: 'claude', args: owner.setup.args });
  assert.equal((await state()).ai.mode, 'off');
  await select('full');
  await screenshot('profile');
  assert.ok((await call(owner.setup.args)).tabs.length);
  assert.match((await call(args)).error, /unlock/);
  const added = await page.evaluate(() => window.duo.profile('add', { name: 'Jamie', pin: '1234', next: '5678', confirm: '5678' }));
  assert.equal(added, undefined);
  const [pending] = await Promise.all([call(owner.setup.args, 'send_message', message), answerSend('lock')]);
  await page.waitForURL('**/locked.html');
  assert.ok(pending.error);
  assert.match((await call(owner.setup.args)).error, /unlock/);
  const guest = await unlock('Jamie', '5678');
  assert.equal(guest.mode, 'off');
  await select('read');
  assert.ok((await call(guest.setup.args)).tabs.length);
  assert.match((await call(owner.setup.args)).error, /unlock/);
  await page.click('#quick-lock');
  await page.waitForURL('**/locked.html');
  assert.equal((await unlock('Alex', '1234')).mode, 'full');
  assert.match((await call(guest.setup.args)).error, /unlock/);
  await select('off');
  assert.match((await call(owner.setup.args)).error, /unlock/);
  assert.deepEqual(errors, []);
  console.log('PASS lock cancels pending approval, profiles stay separate, permissions persist, Off disconnects');
})().catch(error => { console.error(error, errors); process.exitCode = 1; }).finally(async () => {
  if (app) await app.close();
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
