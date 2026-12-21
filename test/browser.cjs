'use strict';

// The Browser tab with sample pages: the address field, searches, links and new windows staying in
// the tab, Back and Forward, reload keeping the page, no camera or notifications, and a bar that fits.
// Then an assistant through the real MCP server: it reads, opens, clicks and types (after approval),
// and never sees or types a password.
const { _electron } = require('playwright-core');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const dir = path.resolve(__dirname, '..');
const errors = [];
// One MCP tool call through the real server, against this test's own profile.
function mcp(profile, name, input) {
  const lines = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'offline-test', version: '1' } } },
    { id: 2, method: 'tools/call', params: { name, arguments: input } }
  ].map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n';
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [path.join(dir, 'mcp', 'server.mjs'), '--dev'], {
      timeout: 30000, windowsHide: true, env: { ...process.env, DUO_DOOR_FILE: '', DUO_TEST_USER_DATA: profile }
    }, (error, out) => {
      if (error) return reject(error);
      const { result } = JSON.parse(out.trim().split('\n').find(line => JSON.parse(line).id === 2));
      resolve(result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text));
    });
    child.stdin.end(lines);
  });
}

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
    const at = (href) => waitForApp(page, async (href) => (await window.duo.getState()).browse?.address === href &&
      document.getElementById('address').value === href, href, { timeout: 10000 });
    const go = async (text) => {
      await page.fill('#address', text);
      await page.press('#address', 'Enter');
    };

    await page.waitForSelector('#tab-browser[aria-selected=true]');
    await waitForApp(page, async () => (await window.duo.getState()).accounts.find(a => a.id === 'browser').ready);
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
    await waitForApp(page, async () => !(await window.duo.getState()).accounts.find(a => a.id === 'browser').loading);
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
    // An assistant with Full access and Browser ticked (a new profile ticks every app).
    await page.evaluate(() => window.duo.setAI('mode', 'full'));
    await waitForApp(page, async () => (await window.duo.getState()).ai.status === 'ready');
    const ai = (name, input) => mcp(profile, name, { tab: 'browser', ...input });
    assert.ok((await mcp(profile, 'list_tabs', {})).tabs.some(t => t.id === 'browser'));
    let result = await ai('open_chat', { name: 'https://example.org/form' });
    assert.equal(result.opened, true, JSON.stringify(result));
    await at('https://example.org/form');
    result = await ai('read_tab', {});
    assert.equal(result.url, 'https://example.org/form');
    assert.match(result.text, /Next page/);
    assert.ok(result.links.some(l => l.text === 'Next page' && l.href === 'https://example.org/next'), JSON.stringify(result.links));
    assert.ok(result.buttons.includes('Sign in'));
    assert.deepEqual(result.fields.find(f => f.label === 'Email'), { label: 'Email', type: 'text', value: 'me@example.org' });
    assert.deepEqual(result.fields.filter(f => f.password).map(f => f.label), ['Password', 'Shown password']);
    assert.doesNotMatch(JSON.stringify(result), /hunter2|shown-secret/);
    // Password fields are refused before anyone is asked.
    for (const field of ['Password', 'Shown password']) {
      result = await ai('send_message', { name: field, text: 'guess' });
      assert.equal(result.sent, false);
      assert.match(result.reason, /never types into a password field/);
    }
    assert.equal(await page.evaluate(() => document.getElementById('relay-dialog').open), false);
    assert.equal(await site('document.querySelector("[name=pw]").value'), 'hunter2-secret');
    // Typing asks first, with the exact text; Cancel types nothing.
    const answer = async (title, detail, button) => {
      await page.waitForSelector('#relay-dialog[open]');
      assert.equal(await page.textContent('#dialog-title'), title);
      assert.equal(await page.textContent('#dialog-detail'), detail);
      assert.equal((await page.textContent('#dialog-accept')).trim(), 'Type');
      await page.click('#dialog-' + button);
    };
    [result] = await Promise.all([ai('send_message', { name: 'Search', text: 'relay test' }), answer('Type in Search on Browser and press Enter?', 'relay test', 'cancel')]);
    assert.deepEqual([result.sent, result.reason], [false, 'Typing cancelled in Relay.']);
    assert.equal(await site('document.querySelector("[name=q]").value'), '');
    // Without Enter, one field of a form is filled and nothing is submitted.
    [result] = await Promise.all([ai('send_message', { name: 'Email', text: 'new@example.org', submit: false }), answer('Type in Email on Browser?', 'new@example.org', 'accept')]);
    assert.deepEqual([result.typed, result.sent, result.field, result.url], [true, false, 'Email', 'https://example.org/form'], JSON.stringify(result));
    assert.equal(await site('document.querySelector("[name=email]").value'), 'new@example.org');
    // With Enter, the search goes through.
    [result] = await Promise.all([ai('send_message', { name: 'Search', text: 'relay test' }), answer('Type in Search on Browser and press Enter?', 'relay test', 'accept')]);
    assert.equal(result.sent, true, JSON.stringify(result));
    assert.equal(result.url, 'https://example.org/search?q=relay+test');
    await at('https://example.org/search?q=relay+test');
    // Clicking by name: a link, a link that opens a new window (opened in the tab), and nothing.
    result = await ai('open_chat', { name: 'Next page' });
    assert.deepEqual([result.opened, result.clicked, result.url], [true, 'next page', 'https://example.org/next'], JSON.stringify(result));
    result = await ai('open_chat', { name: 'New window' });
    assert.deepEqual([result.opened, result.url], [true, 'https://example.net/popup'], JSON.stringify(result));
    result = await ai('open_chat', { name: 'No such button' });
    assert.equal(result.opened, false);
    assert.ok(result.visible.includes('buy now'), JSON.stringify(result.visible));
    // In the background too, while another tab is on screen.
    await page.click('#tab-personal');
    result = await ai('read_tab', {});
    assert.equal(result.url, 'https://example.net/popup');
    assert.match(result.text, /New window/);
    // Read only reads, and nothing more.
    await page.evaluate(() => window.duo.setAI('mode', 'read'));
    await waitForApp(page, async () => (await window.duo.getState()).ai.status === 'ready');
    assert.equal((await ai('read_tab', {})).url, 'https://example.net/popup');
    assert.match((await ai('open_chat', { name: 'Buy now' })).error, /access level/);
    assert.match((await ai('send_message', { name: 'Search', text: 'x' })).error, /access level/);
    assert.equal(await site('location.href'), 'https://example.net/popup');
    await page.evaluate(() => window.duo.setAI('mode', 'off'));
    assert.deepEqual(errors, []);
    console.log('PASS Browser address field, search, links and new windows in the tab, back/forward, reload in place, no unread, camera or notifications, Ctrl+L and Escape, fit at four widths, and an assistant reads, opens, clicks and types after approval, never sees or types a password, and only reads in Read only');
  } finally {
    await app.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error, errors); process.exitCode = 1; });
