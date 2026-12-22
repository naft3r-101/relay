'use strict';

// The Browser tab's tools for an assistant, through the real MCP server against a sample dashboard:
// snapshots with refs, real mouse clicks (the page checks), dropdowns, a same-site frame, a covered
// button, hover, drag, waiting, filling a form with one approval, keys, scrolling, screenshots,
// going back, a tab in the background, Read only, and passwords never read or typed. It starts with
// the Browser tab closed: Read only leaves it so, and Full access opens it behind the open tab.
const { _electron } = require('playwright-core');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const dir = path.resolve(__dirname, '..');
const errors = [];

// One MCP tool call through the real server, against this test's own profile. Gives back the
// tool's content: text results parsed, an image as { image, mimeType }.
let size; // Of the last answer, as an assistant gets it.
function mcp(profile, name, input = {}) {
  const lines = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'offline-test', version: '1' } } },
    { id: 2, method: 'tools/call', params: { name, arguments: input } }
  ].map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n';
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [path.join(dir, 'mcp', 'server.mjs'), '--dev'], {
      timeout: 60000, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, DUO_DOOR_FILE: '', DUO_TEST_USER_DATA: profile }
    }, (error, out) => {
      if (error) return reject(error);
      const { result } = JSON.parse(out.trim().split('\n').find(line => JSON.parse(line).id === 2));
      if (result.isError) return resolve({ error: result.content[0].text });
      const image = result.content.find(item => item.type === 'image');
      const written = result.content.find(item => item.type === 'text').text;
      const text = JSON.parse(written);
      size = written.length;
      resolve(image ? { ...text, image: image.data, mimeType: image.mimeType } : text);
    });
    child.stdin.end(lines);
  });
}

(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-browser-tools-'));
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({
    claudeAccess: false, activeId: 'personal', theme: 'light', notifications: false, groupApps: true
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
      win.setSize(1180, 900);
    });
    const page = app.windows().find(w => w.url().endsWith('/index.html')) ||
      await app.waitForEvent('window', w => w.url().endsWith('/index.html'));
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await waitForApp(page, async () => (await window.duo.getState()).accounts.find(a => a.id === 'personal').ready);
    // The tab's page, read from the main process.
    const site = (code) => app.evaluate(({ session, webContents }, code) => webContents.getAllWebContents()
      .find(c => c.session === session.fromPartition('persist:browser')).executeJavaScript(code), code);
    const tool = (name, input) => mcp(profile, name, input);
    const answer = async (title, detail, accept, button = 'accept') => {
      await page.waitForSelector('#relay-dialog[open]');
      assert.equal(await page.textContent('#dialog-title'), title);
      assert.equal(await page.textContent('#dialog-detail'), detail);
      assert.equal((await page.textContent('#dialog-accept')).trim(), accept);
      await page.click('#dialog-' + button);
    };

    const setAI = async (mode) => {
      await page.evaluate((mode) => window.duo.setAI('mode', mode), mode);
      await waitForApp(page, async () => (await window.duo.getState()).ai.status === 'ready');
    };
    const tab = () => page.evaluate(async () => { const s = await window.duo.getState(); return { active: s.activeId, asleep: s.accounts.find(a => a.id === 'browser').asleep }; });
    await setAI('read');
    assert.equal((await tool('browser_snapshot')).reason, 'Open this tab in Relay to load it.');
    assert.deepEqual(await tab(), { active: 'personal', asleep: true });
    await setAI('full');
    const opened = await tool('browser_snapshot');
    assert.equal(opened.url, 'https://www.google.com/', JSON.stringify(opened).slice(0, 300));
    assert.ok(opened.elements.length > 0);
    assert.deepEqual(await tab(), { active: 'personal', asleep: false });
    await page.click('#tab-browser');
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'browser');
    const listed = await new Promise((resolve, reject) => {
      const child = execFile(process.execPath, [path.join(dir, 'mcp', 'server.mjs'), '--dev'], { timeout: 10000, windowsHide: true, env: { ...process.env, DUO_TEST_USER_DATA: profile } }, (error, out) => error ? reject(error) : resolve(out));
      child.stdin.end([{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/list' }].map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n');
    });
    const [init, list] = listed.trim().split('\n').map(line => JSON.parse(line).result);
    assert.match(init.instructions, /browser_snapshot/);
    assert.deepEqual(list.tools.map(t => t.name).filter(n => n.startsWith('browser_')).sort(),
      ['browser_click', 'browser_drag', 'browser_fill_form', 'browser_hover', 'browser_navigate', 'browser_press', 'browser_screenshot', 'browser_scroll', 'browser_select', 'browser_snapshot', 'browser_type', 'browser_wait_for']);

    // Going to a page and reading it: text, frame, refs, and the password kept out.
    let result = await tool('browser_navigate', { url: 'example.org/app' });
    assert.deepEqual([result.done, result.url], [true, 'https://example.org/app'], JSON.stringify(result).slice(0, 400));
    let snap = await tool('browser_snapshot');
    assert.match(snap.text, /Overview panel: total revenue \$81\.27/);
    assert.match(snap.text, /\[frame https:\/\/example\.org\/frame\]/);
    const el = (name, role) => snap.elements.find(e => e.name === name && (!role || e.role === role));
    assert.ok(el('Transactions', 'tab'), JSON.stringify(snap.elements.map(e => `${e.role}:${e.name}`)));
    assert.ok(el('Open report', 'clickable'));
    assert.deepEqual(el('Location', 'combobox').options, ['All Location', 'Kendall', 'Doral']);
    assert.ok(el('Frame button', 'button'));
    assert.deepEqual(el('Password'), { ref: el('Password').ref, role: 'textbox', name: 'Password', password: true });
    assert.equal(el('Email').value, 'me@example.org');
    assert.doesNotMatch(JSON.stringify(snap), /hunter2/);
    assert.ok(snap.textLength > 0 && snap.scroll.height > snap.scroll.view);

    // Real clicks: the tabs and the report box ignore a click from script.
    result = await tool('browser_click', { text: 'Transactions' });
    assert.equal(result.done, true, JSON.stringify(result).slice(0, 400));
    assert.match(result.text, /Transactions panel: 4 orders/);
    assert.equal(result.elements.find(e => e.name === 'Transactions').selected, true);
    result = await tool('browser_click', { ref: el('Open report').ref });
    assert.match(result.text, /Report open(?! from script)/);
    // A ref from an earlier snapshot still points at its element on the same page.
    result = await tool('browser_click', { ref: el('Overview', 'tab').ref });
    assert.match(result.text, /Overview panel/);
    result = await tool('browser_select', { field: 'Location', option: 'Doral' });
    assert.deepEqual([result.done, result.chose], [true, 'Doral']);
    assert.match(result.text, /Showing Doral/);
    assert.equal((await tool('browser_select', { field: 'Location', option: 'Miami' })).reason, 'No option by that name.');
    result = await tool('browser_click', { text: 'Frame button' });
    assert.match(result.text, /Frame clicked(?! from script)/);
    result = await tool('browser_click', { text: 'Covered button' });
    assert.match(result.text, /Covered clicked/);
    assert.match(result.note, /covered/);
    result = await tool('browser_click', { text: 'Nothing like this' });
    assert.equal(result.done, false);
    assert.ok(result.visible.includes('Open report'));
    // Inside a web component: its text, its button with the page's own words in it, and its fields.
    result = await tool('browser_click', { text: 'Slotted title upvote' });
    assert.match(result.text, /Score 2/);
    assert.equal(result.note, undefined);
    snap = await tool('browser_snapshot');
    assert.match(snap.text, /Slotted title upvote/);
    assert.equal(el('Card secret').password, true);
    assert.doesNotMatch(JSON.stringify(snap), /hunter2/);
    assert.match((await tool('browser_type', { field: 'Card secret', text: 'guess' })).reason, /never types into a password field/);
    [result] = await Promise.all([tool('browser_type', { field: 'Comment', text: 'Nice one', submit: false }), answer('Type in Comment on Browser?', 'Nice one', 'Type')]);
    assert.equal(result.done, true, result.reason);
    assert.equal(await site('document.querySelector("vote-card").shadowRoot.querySelector("textarea").value'), 'Nice one');
    // At a point, in the screenshot's pixels.
    await site('document.getElementById("report").textContent = ""');
    const box = await site('(() => { const r = document.getElementById("report-link").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
    result = await tool('browser_click', { x: box.x, y: box.y });
    assert.match(result.text, /Report open(?! from script)/);

    // Hover opens the menu; drag moves the slider; waiting sees a late load.
    assert.doesNotMatch((await tool('browser_snapshot')).text, /Menu settings/);
    result = await tool('browser_hover', { text: 'Menu' });
    assert.match(result.text, /Menu settings/);
    result = await tool('browser_drag', { from: { text: 'Volume' }, to: { text: 'Max' } });
    assert.equal(result.done, true, JSON.stringify(result).slice(0, 400));
    assert.ok(Number(await site('document.getElementById("slider").textContent')) > 80);
    await tool('browser_click', { text: 'Load later' });
    result = await tool('browser_wait_for', { text: 'Loaded later', seconds: 10 });
    assert.deepEqual([result.done, result.found], [true, 'Loaded later']);
    result = await tool('browser_wait_for', { text: 'Never shows', seconds: 1 });
    assert.equal(result.done, false);

    // Typing and forms: password fields are refused before anyone is asked; the rest asks once.
    result = await tool('browser_type', { field: 'Password', text: 'guess' });
    assert.match(result.reason, /never types into a password field/);
    result = await tool('browser_fill_form', { fields: [{ field: 'Name', text: 'Rene' }, { field: 'Password', text: 'guess' }] });
    assert.match(result.reason, /Password: Relay never types into a password field/);
    assert.equal(await page.evaluate(() => document.getElementById('relay-dialog').open), false);
    [result] = await Promise.all([
      tool('browser_fill_form', { fields: [{ field: 'Name', text: 'Rene' }, { ref: el('Email').ref, text: 'rene@example.org' }] }),
      answer('Fill in 2 fields on Browser?', 'Name: Rene\nEmail: rene@example.org', 'Fill in')
    ]);
    assert.deepEqual([result.done, result.filled, result.submitted], [true, ['Name', 'Email'], false], JSON.stringify(result).slice(0, 400));
    assert.deepEqual(await site('[document.querySelector("[name=name]").value, document.querySelector("[name=email]").value, document.querySelector("[name=pw]").value]'), ['Rene', 'rene@example.org', 'hunter2-secret']);
    [result] = await Promise.all([tool('browser_type', { field: 'Name', text: 'Ana', submit: false }), answer('Type in Name on Browser?', 'Ana', 'Type', 'cancel')]);
    assert.equal(result.reason, 'Typing cancelled in Relay.');
    [result] = await Promise.all([tool('browser_type', { field: 'Name', text: 'Ana', submit: false }), answer('Type in Name on Browser?', 'Ana', 'Type')]);
    assert.deepEqual([result.done, result.field, result.submitted], [true, 'Name', false]);
    assert.equal(await site('document.activeElement.name'), 'name');
    result = await tool('browser_press', { key: 'Tab' });
    assert.equal(await site('document.activeElement.name'), 'email');
    await tool('browser_press', { key: 'Shift+Tab' });
    assert.equal(await site('document.activeElement.name'), 'name');

    // Scrolling, with the wheel, down and back up, and to something by ref.
    await site('scrollTo(0, 0)');
    result = await tool('browser_scroll', { direction: 'down' });
    const down = result.scroll.top;
    assert.ok(down > 100, `scrolled to ${down}`);
    result = await tool('browser_scroll', { direction: 'up' });
    assert.ok(result.scroll.top < down);
    snap = await tool('browser_snapshot');
    assert.ok(snap.scroll.top >= 0);

    // A picture in the page's own pixels.
    result = await tool('browser_screenshot');
    assert.equal(result.mimeType, 'image/jpeg');
    assert.ok(Buffer.from(result.image, 'base64').subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));
    assert.ok(result.width > 900 && result.width < 1200 && result.height > 500, `${result.width}x${result.height}`);

    // Back, forward and reload; a link and the address bar keep up.
    await tool('browser_navigate', { url: 'https://example.org/second' });
    result = await tool('browser_navigate', { url: 'back' });
    assert.equal(result.url, 'https://example.org/app');
    result = await tool('browser_navigate', { url: 'forward' });
    assert.equal(result.url, 'https://example.org/second');
    result = await tool('browser_navigate', { url: 'reload' });
    // An ad's endless link is cut in the list; clicking it still opens all of it.
    const links = result.elements.filter((item) => item.href);
    assert.equal(links.find((item) => item.name === 'Next page').href, 'https://example.org/next');
    const ad = links.find((item) => item.name === 'Sponsored');
    assert.match(ad.href, /^https:\/\/example\.org\/ad\?za=x+…$/); assert.ok(ad.href.length < 200, `${ad.href.length} characters`);
    assert.equal((await tool('browser_click', { ref: ad.ref })).url, `https://example.org/ad?za=${'x'.repeat(2000)}`);
    // A long page comes in parts under 50,000 characters, with the controls nearest the screen.
    await tool('browser_navigate', { url: 'https://example.org/long' });
    assert.ok(size < 50000, `${size} characters`);
    snap = await tool('browser_snapshot');
    assert.ok(size < 50000 && size > 30000, `${size} characters`);
    assert.match(snap.moreElements, /^Listed \d+ of 700, the nearest to the screen\./);
    assert.deepEqual([snap.elements[0].name, snap.elements[1].name, snap.elements.some((item) => item.name === 'Item 699')], ['Item 0', 'Item 1', false]);
    let all = snap.text;
    for (let more = snap; more.more; all += more.text) more = await tool('browser_snapshot', { start: Number(/start (\d+)/.exec(more.more)[1]) });
    assert.equal(all.length, snap.textLength); assert.match(all, /Item 699/);
    assert.equal((await tool('browser_click', { text: 'Item 699' })).url, 'https://example.org/item/699');
    result = await tool('browser_navigate', { url: 'https://example.org/second' });
    assert.equal(result.url, 'https://example.org/second');
    assert.match((await tool('browser_navigate', { url: 'file:///C:/Windows/win.ini' })).url, /^https:\/\/www\.google\.com\/search/);
    await waitForApp(page, async () => (await window.duo.getState()).browse?.address?.startsWith('https://www.google.com/search'));

    // In the background, while another tab is on screen, real clicks still land.
    await tool('browser_navigate', { url: 'example.org/app' });
    await page.click('#tab-personal');
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'personal');
    result = await tool('browser_click', { text: 'Transactions' });
    assert.match(result.text, /Transactions panel/);
    assert.equal((await page.evaluate(() => window.duo.getState())).activeId, 'personal');

    // Read only: looking works, doing doesn't.
    await page.evaluate(() => window.duo.setAI('mode', 'read'));
    await waitForApp(page, async () => (await window.duo.getState()).ai.status === 'ready');
    assert.equal((await tool('browser_snapshot')).url, 'https://example.org/app');
    assert.equal((await tool('browser_screenshot')).mimeType, 'image/jpeg');
    for (const [name, input] of [['browser_click', { text: 'Overview' }], ['browser_navigate', { url: 'back' }], ['browser_type', { field: 'Name', text: 'x' }], ['browser_hover', { text: 'Menu' }]]) {
      assert.match((await tool(name, input)).error, /access level/, name);
    }
    // And the tools stay in the Browser tab: other tabs refuse them at Relay.
    await page.evaluate(() => window.duo.setAI('mode', 'off'));
    assert.deepEqual(errors, []);
    console.log('PASS browser tools: the closed tab opened behind the open one with Full access only, snapshot with refs and frames, real clicks by text, ref and point, dropdown, covered button, hover, drag, wait, one-approval form fill, Cancel, keys, wheel scroll, screenshot, back/forward/reload, background tab, Read only, passwords never read or typed');
  } finally {
    await app.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error => { console.error(error, errors); process.exitCode = 1; });
