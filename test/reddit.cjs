'use strict';

// Reddit in Relay's own Chrome (Windows only), used by an assistant through the real MCP server. A
// stand-in for Reddit and Google's sign-in runs on this computer; the real ones are never touched.
// Relay's window opens on the second screen, if there is one, without taking the keyboard.
const { _electron } = require('playwright-core');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const { execFile, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { existsSync, readFileSync } = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');

const dir = path.resolve(__dirname, '..');
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
let profile, app, page, server;
// What each page the stand-ins served could tell about its Chrome, and when Google lets go.
let seenBy = [];
let googleDone = false;

const REDDIT = (url, signedIn) => `<!doctype html><title>${url.pathname === '/' ? 'Reddit' : `Reddit ${url.pathname}`}</title><body style="font:15px sans-serif">
<h1>Stand-in Reddit ${url.pathname}${url.search}</h1><p id="who">${signedIn ? 'Signed in' : 'Signed out'}</p>
<post-card><span slot="title">Ice cream machine broke</span></post-card>
<button id="google">Continue with Google</button><button id="away">Open article</button>
<a href="https://news.example/story" target="_blank">Story link</a> <a href="https://www.reddit.com/r/next/" target="_blank">Next post</a>
<label>Password <input type="password" value="reddit-hunter2"></label><div style="height:1800px"></div>
<script>
customElements.define('post-card', class extends HTMLElement { connectedCallback() {
  const root = this.attachShadow({ mode: 'open' });
  root.innerHTML = '<h2><slot name="title"></slot></h2><button aria-label="Upvote">up</button><p id="score">1 vote</p><div contenteditable="true" role="textbox" aria-label="Add a comment" style="border:1px solid;min-height:30px"></div>';
  root.querySelector('button').addEventListener('pointerdown', (e) => { if (e.isTrusted) root.getElementById('score').textContent = '2 votes'; });
} });
document.getElementById('google').onclick = () => window.open('https://accounts.google.com/signin', 'google', 'width=480,height=600');
document.getElementById('away').onclick = () => window.open('https://news.example/article');
fetch('/seen?page=' + encodeURIComponent(location.pathname) + '&controlled=' + navigator.webdriver);
// Nothing can click for the user in a Chrome that is disconnected, so the page starts the sign-in.
if (!navigator.webdriver && !/login=google/.test(document.cookie)) document.getElementById('google').click();
addEventListener('message', (e) => { if (e.origin === 'https://accounts.google.com') { document.cookie = 'login=google; path=/; max-age=86400; secure'; document.getElementById('who').textContent = 'Signed in'; } });
</script>`;
const GOOGLE = `<!doctype html><title>Sign in - Google Accounts</title><h1>Private Google page</h1><script>
fetch('/seen?page=google&controlled=' + navigator.webdriver);
if (navigator.webdriver) document.body.append('Couldn’t sign you in. This browser or app may not be secure.');
else { const timer = setInterval(async () => { if (await (await fetch('/done')).text() !== 'yes') return; clearInterval(timer); opener.postMessage('ok', 'https://www.reddit.com'); close(); }, 150); }
</script>`;

async function startServer() {
  const openssl = ['C:/Program Files/Git/usr/bin/openssl.exe', 'C:/Program Files/Git/mingw64/bin/openssl.exe'].find((file) => existsSync(file)) || 'openssl';
  const [key, cert] = ['key.pem', 'cert.pem'].map((name) => path.join(profile, name));
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=www.reddit.com'], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const url = new URL(req.url, `https://${req.headers.host}`);
    if (url.pathname === '/seen') { seenBy.push(`${url.searchParams.get('page')} ${url.searchParams.get('controlled') === 'true' ? 'controlled' : 'plain'}`); return res.end(); }
    if (url.pathname === '/done') return res.end(googleDone ? 'yes' : 'no');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(url.hostname === 'accounts.google.com' ? GOOGLE : REDDIT(url, /login=google/.test(req.headers.cookie || '')));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const at = `127.0.0.1:${server.address().port}`;
  return JSON.stringify(['--ignore-certificate-errors', '--disable-gpu', '--disable-popup-blocking', `--host-resolver-rules=${['www.reddit.com', 'accounts.google.com', 'news.example'].map((host) => `MAP ${host}:443 ${at}`).join(',')}`]);
}

async function launch(chromeArgs) {
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, 'fixtures', 'browser-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile, DUO_TEST_CHROME: chromeArgs }, colorScheme: null });
  await app.firstWindow();
  while (!(page = app.windows().find((candidate) => candidate.url().endsWith('/index.html')))) await wait(50);
  await waitForApp(page, async () => (await window.duo?.getState())?.accounts.find((a) => a.id === 'personal')?.ready);
  await app.evaluate(({ BrowserWindow, screen, shell }) => {
    globalThis.openedOutside = [];
    shell.openExternal = async (url) => { globalThis.openedOutside.push(url); };
    const win = BrowserWindow.getAllWindows()[0];
    const { workArea } = screen.getAllDisplays().find((display) => display.id !== screen.getPrimaryDisplay().id) ?? screen.getPrimaryDisplay();
    win.setBounds({ x: workArea.x + 60, y: workArea.y + 60, width: 1100, height: 760 });
    win.showInactive();
  });
}

function tool(name, input = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [path.join(dir, 'mcp', 'server.mjs'), '--dev'], { timeout: 60000, windowsHide: true, maxBuffer: 32e6, env: { ...process.env, DUO_DOOR_FILE: '', DUO_TEST_USER_DATA: profile } }, (error, out) => {
      if (error) return reject(error);
      const { result } = JSON.parse(out.trim().split('\n').find((line) => JSON.parse(line).id === 2));
      if (result.isError) return resolve({ error: result.content[0].text });
      const image = result.content.find((item) => item.type === 'image');
      resolve({ ...JSON.parse(result.content.find((item) => item.type === 'text').text), ...(image ? { image: image.data } : {}) });
    });
    child.stdin.end([{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/call', params: { name, arguments: { tab: 'reddit', ...input } } }].map((m) => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n');
  });
}
const state = () => page.evaluate(async () => { const s = await window.duo.getState(); const r = s.accounts.find((a) => a.id === 'reddit'); return { active: s.activeId, asleep: r.asleep, ready: r.ready, error: r.error }; });
async function setAI(mode) {
  await page.evaluate((mode) => window.duo.setAI('mode', mode), mode);
  await waitForApp(page, async () => (await window.duo.getState()).ai.status === 'ready');
}
// Reddit's window as Windows sees it: shown or not, how much of it is on screen, and who has the keyboard.
const windowNow = () => app.evaluate((_electron, { folder, library }) => {
  const koffi = process.mainModule.require(library);
  const user32 = globalThis.user32 ??= koffi.load('user32.dll');
  const fn = globalThis.fns ??= {
    find: user32.func('intptr_t __stdcall FindWindowExW(intptr_t, intptr_t, str16, str16)'), visible: user32.func('bool __stdcall IsWindowVisible(intptr_t)'),
    front: user32.func('intptr_t __stdcall GetForegroundWindow()'), owner: user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', ['intptr_t', koffi.out(koffi.pointer('uint32'))]),
    marked: user32.func('intptr_t __stdcall GetPropW(intptr_t, str16)'), region: user32.func('__stdcall', 'GetWindowRgnBox', 'int', ['intptr_t', koffi.out(koffi.pointer(koffi.struct({ left: 'int', top: 'int', right: 'int', bottom: 'int' })))])
  };
  const processOf = (hwnd) => { const id = [0]; fn.owner(hwnd, id); return id[0]; };
  const message = fn.find(-3, 0, 'Chrome_MessageWindow', folder);
  if (!message) return { running: false };
  const windows = [];
  for (let hwnd = 0; (hwnd = fn.find(0, hwnd, 'Chrome_WidgetWin_1', null));) {
    if (processOf(hwnd) !== processOf(message) || !fn.marked(hwnd, 'RelayDocked')) continue;
    const box = {}; fn.region(hwnd, box);
    windows.push({ visible: fn.visible(hwnd), area: (box.right - box.left) * (box.bottom - box.top) });
  }
  return { running: true, windows, chromeInFront: processOf(fn.front()) === processOf(message) };
}, { folder: path.join(profile, 'chrome-reddit'), library: require.resolve('koffi') });
async function approve(title, detail) {
  await page.waitForSelector('#relay-dialog[open]', { timeout: 10000 });
  assert.equal(await page.textContent('#dialog-title'), title);
  assert.equal(await page.textContent('#dialog-detail'), detail);
  await page.click('#dialog-accept');
}

async function main() {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-reddit-'));
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ claudeAccess: false, activeId: 'personal', theme: 'light', notifications: false, memorySaver: true }));
  const chromeArgs = await startServer();
  await launch(chromeArgs);

  // Closed: Read only leaves it closed. Full access opens it behind the open tab.
  await setAI('read');
  assert.equal((await tool('browser_snapshot')).reason, 'Open this tab in Relay to load it.');
  await setAI('full');
  let result = await tool('browser_snapshot');
  assert.match(result.text || JSON.stringify(result), /Ice cream machine broke/);
  assert.match(result.text, /1 vote/);
  assert.equal(result.url, 'https://www.reddit.com/');
  assert.doesNotMatch(JSON.stringify(result), /reddit-hunter2/);
  assert.equal((await state()).active, 'personal');
  await wait(300);
  let seen = await windowNow();
  assert.deepEqual([seen.windows.length, seen.windows[0].visible, seen.chromeInFront], [1, false, false], JSON.stringify(seen));
  console.log('PASS Read only leaves Reddit closed, Full access opens it behind the open tab and reads it');

  // Real clicks and typing in web components, while hidden; refs last between calls.
  const upvote = result.elements.find((e) => e.name === 'Upvote');
  const [clicked, during] = await Promise.all([tool('browser_click', { ref: upvote.ref }), (async () => { const all = []; for (let i = 0; i < 12; i += 1) { all.push(await windowNow()); await wait(60); } return all; })()]);
  assert.match(clicked.text || JSON.stringify(clicked), /2 votes/);
  assert.equal(clicked.note, undefined);
  assert.ok(during.every((now) => !now.chromeInFront && now.windows.every((win) => !win.visible || win.area === 0)), JSON.stringify(during));
  [result] = await Promise.all([tool('browser_type', { field: 'Add a comment', text: 'Try the café on 8th', submit: false }), approve('Type in Add a comment on Reddit?', 'Try the café on 8th')]);
  assert.equal(result.done, true, result.reason);
  assert.equal(result.elements.find((e) => e.name === 'Add a comment').value, 'Try the café on 8th');
  assert.match((await tool('browser_type', { field: 'Password', text: 'x' })).reason, /never types into a password field/);
  result = await tool('browser_scroll', { direction: 'down' });
  assert.ok(result.scroll?.top > 100, JSON.stringify(result).slice(0, 400));
  result = await tool('browser_screenshot');
  assert.ok(result.width > 700 && Buffer.from(result.image, 'base64').subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), JSON.stringify({ ...result, image: undefined }));
  console.log('PASS real clicks, approved typing, scrolling and pictures while hidden, with nothing on screen');

  // Going around: r/name, a search, back, a post in a new window; other sites are left to the Browser tab.
  assert.equal((await tool('browser_navigate', { url: 'r/icecream' })).url, 'https://www.reddit.com/r/icecream');
  assert.match((await tool('browser_navigate', { url: 'liquid nitrogen' })).url, /\/search\/\?q=liquid%20nitrogen$/);
  assert.equal((await tool('browser_navigate', { url: 'back' })).url, 'https://www.reddit.com/r/icecream');
  assert.equal((await tool('browser_click', { text: 'Next post' })).url, 'https://www.reddit.com/r/next/');
  assert.match((await tool('browser_navigate', { url: 'https://news.example/' })).reason, /isn’t on Reddit/);
  result = await tool('browser_click', { text: 'Story link' });
  assert.deepEqual([result.done, result.href], [false, 'https://news.example/story']);
  await tool('browser_click', { text: 'Open article' });
  await wait(700);
  assert.deepEqual(await app.evaluate(() => globalThis.openedOutside), ['https://news.example/article']);

  console.log('PASS r/ addresses, search, back, and links to other sites in the user’s browser');

  // Google refuses a Chrome that a program controls. Relay offers to reopen Reddit disconnected.
  const heard = async (what) => { for (let i = 0; i < 100; i += 1) { if (seenBy.includes(what)) return; await wait(100); } throw new Error(`${what}: ${seenBy}`); };
  const signIn = async (answer) => {
    seenBy = [];
    await tool('browser_click', { text: 'Continue with Google' });
    await page.waitForSelector('#relay-dialog[open]', { timeout: 10000 });
    assert.equal(await page.textContent('#dialog-title'), 'Reopen Reddit to sign in?');
    await page.click(`#dialog-${answer}`);
  };
  await signIn('cancel');
  await wait(500);
  assert.match((await tool('browser_snapshot')).text, /Signed out/);
  assert.ok(!seenBy.some((page) => page.endsWith('plain')), seenBy.join());
  await signIn('accept');
  await heard('/r/next/ plain');
  await heard('google plain');
  await wait(700);
  // Meanwhile an assistant is kept out, and can't take the sign-in away.
  result = await tool('browser_snapshot');
  assert.match(result.error || result.reason, /signing in to Reddit/); assert.doesNotMatch(JSON.stringify(result), /Private Google page/);
  assert.ok(!seenBy.slice(seenBy.indexOf('/r/next/ plain')).some((page) => page.endsWith('controlled')), seenBy.join());
  googleDone = true;
  await wait(1500);
  // Then it connects again, signed in.
  result = await tool('browser_snapshot');
  assert.match(result.text || JSON.stringify(result), /Signed in/);
  await heard('/ controlled');
  // Or once the user is back on the tab a while after leaving it.
  await signIn('accept');
  await heard('/ plain');
  seenBy = [];
  await page.evaluate(() => window.duo.switchAccount('reddit'));
  await page.evaluate(() => window.duo.switchAccount('personal'));
  await page.evaluate(() => window.duo.switchAccount('reddit'));
  await wait(1200);
  assert.deepEqual(seenBy, []);
  await page.evaluate(() => window.duo.switchAccount('personal'));
  await app.evaluate(() => { const now = Date.now; globalThis.realNow = now; Date.now = () => now() + 6 * 60000; });
  await page.evaluate(() => window.duo.switchAccount('reddit'));
  await heard('/ controlled');
  await app.evaluate(() => { Date.now = globalThis.realNow; });
  await waitForApp(page, async () => (await window.duo.getState()).accounts.find((a) => a.id === 'reddit').ready);
  await page.evaluate(() => window.duo.switchAccount('personal'));
  console.log('PASS signing in with Google while disconnected, no assistant meanwhile, and connected again after');

  // On screen it fills Relay's card, and still answers; away again it leaves nothing behind.
  await page.evaluate(() => window.duo.switchAccount('reddit'));
  const until = async (what, test) => { for (let i = 0; i < 60; i += 1) { seen = await windowNow(); if (test(seen)) return; await wait(100); } throw new Error(`${what}: ${JSON.stringify(seen)}`); };
  await until('Reddit is on screen', ({ windows }) => windows[0].visible && windows[0].area > 300000);
  assert.match((await tool('browser_click', { text: 'Upvote' })).text, /2 votes/);
  await until('it stays on screen', ({ windows }) => windows[0].visible && windows[0].area > 300000);
  await page.evaluate(() => window.duo.switchAccount('personal'));
  await until('it is hidden', ({ windows }) => !windows[0].visible);
  await setAI('read');
  assert.match((await tool('browser_snapshot')).text, /Signed in/);
  assert.match((await tool('browser_click', { text: 'Upvote' })).error, /access level/);
  await page.evaluate(() => window.duo.setAI('mode', 'off'));

  // The sign-in lasts a restart, and Relay's Chrome goes when Relay does.
  const gone = async () => { for (let i = 0; i < 80; i += 1) { const out = execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' }).Count`]).toString().trim(); if (out === '0') return true; await wait(200); } return false; };
  await app.close();
  assert.ok(await gone(), 'Relay’s own Chrome closed with it');
  await launch(chromeArgs);
  await setAI('full');
  assert.match((await tool('browser_snapshot')).text, /Signed in/);
  await app.close();
  assert.ok(await gone(), 'and again');
  console.log('PASS on screen and away again, Read only, the sign-in after a restart, and no Chrome left behind');
}

if (process.platform !== 'win32') console.log('SKIP Reddit is a tab Relay draws itself here');
else main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await app?.close().catch(() => {});
  server?.close();
  await wait(500);
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) => console.error('Left behind:', error.message));
});
