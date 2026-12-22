'use strict';

// The Browser tab in Relay's own Chrome (Windows only): the address field, Back and Forward, history,
// an assistant through the real MCP server, and signing in with Google. Stand-ins for the sites and
// Google's sign-in run on this computer; the real ones are never touched. Relay's window opens on the
// second screen, if there is one, without taking the keyboard.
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
// What each page could tell about its Chrome, and when Google lets go.
let seenBy = [];
let googleDone = false;
const SEEN = `fetch('/seen?page=' + encodeURIComponent(location.hostname + location.pathname) + '&controlled=' + navigator.webdriver);`;
const SITE = (url, cookies) => `<!doctype html><title>${url.hostname}${url.pathname}</title><body style="font:15px sans-serif">
<h1>${url.hostname}${url.pathname}</h1><p id="who">${/login=google/.test(cookies) ? 'Signed in' : 'Signed out'}</p><p>${/temp=1/.test(cookies) ? 'Short login kept' : 'No short login'}</p><p id="may"></p>
<a href="/next">Next page</a> <button id="article">Open article</button> <button id="aside">Open aside</button> <button id="local">Open local</button> <button id="google">Continue with Google</button>
<form action="/search"><label>Search <input name="q"></label></form><label>Password <input type="password" value="browser-hunter2"></label>
<script>
${SEEN}
document.cookie = 'temp=1; path=/; secure';
Promise.all(['microphone', 'camera', 'geolocation', 'notifications', 'loopback-network'].map((name) => navigator.permissions.query({ name }).then((may) => name + ' ' + may.state))).then((all) => { document.getElementById('may').textContent = all.join(', '); });
document.getElementById('article').onclick = () => window.open('https://example.net/article');
document.getElementById('aside').onclick = () => { const link = Object.assign(document.createElement('a'), { href: 'https://example.net/aside' }); document.body.append(link); link.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true })); };
document.getElementById('local').onclick = () => window.open('https://127.0.0.1:1/');
const google = () => window.open('https://accounts.google.com/o/oauth2/v2/auth?client_id=1', 'google', 'width=480,height=600');
document.getElementById('google').onclick = google;
// Nothing can click for the user in a Chrome that is disconnected, so the page starts the sign-in.
if (!navigator.webdriver && location.pathname === '/shop' && !/login=google/.test(document.cookie)) google();
addEventListener('message', (e) => { if (e.origin === 'https://accounts.google.com') { document.cookie = 'login=google; path=/; max-age=86400; secure'; document.getElementById('who').textContent = 'Signed in'; } });
</script>`;
// Google's own sign-in goes on to where it was asked to; the one in a window tells the site.
const GOOGLE = (url) => `<!doctype html><title>Sign in - Google Accounts</title><h1>Sign in with your Google Account</h1><script>
${SEEN}
if (navigator.webdriver) document.body.append('Couldn’t sign you in. This browser or app may not be secure.');
else { const timer = setInterval(async () => { if (await (await fetch('/done')).text() !== 'yes') return; clearInterval(timer);
  if (opener) { opener.postMessage('ok', 'https://example.org'); close(); }
  else { document.cookie = 'login=google; domain=google.com; path=/; max-age=86400; secure'; location.href = ${JSON.stringify(url.searchParams.get('continue') || 'https://www.google.com/')}; } }, 150); }
</script>`;

async function startServer() {
  const openssl = ['C:/Program Files/Git/usr/bin/openssl.exe', 'C:/Program Files/Git/mingw64/bin/openssl.exe'].find((file) => existsSync(file)) || 'openssl';
  const [key, cert] = ['key.pem', 'cert.pem'].map((name) => path.join(profile, name));
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=example.org'], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const url = new URL(req.url, `https://${req.headers.host}`);
    if (url.pathname === '/seen') { seenBy.push(`${url.searchParams.get('page')} ${url.searchParams.get('controlled') === 'true' ? 'controlled' : 'plain'}`); return res.end(); }
    if (url.pathname === '/done') return res.end(googleDone ? 'yes' : 'no');
    if (url.pathname === '/favicon.ico') return res.end();
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(url.hostname === 'accounts.google.com' ? GOOGLE(url) : SITE(url, req.headers.cookie || ''));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const at = `127.0.0.1:${server.address().port}`;
  return JSON.stringify(['--ignore-certificate-errors', '--disable-gpu', '--disable-popup-blocking', `--host-resolver-rules=${['google.com', 'www.google.com', 'mail.google.com', 'accounts.google.com', 'example.org', 'example.net'].map((host) => `MAP ${host}:443 ${at}`).join(',')}`]);
}

async function launch(chromeArgs) {
  app = await _electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, 'fixtures', 'browser-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile, DUO_TEST_CHROME: chromeArgs, DUO_TEST_BROWSER_IN_CHROME: '1' }, colorScheme: null });
  await app.firstWindow();
  while (!(page = app.windows().find((candidate) => candidate.url().endsWith('/index.html')))) await wait(50);
  await waitForApp(page, async () => !!(await window.duo?.getState())?.accounts.length);
  await app.evaluate(({ BrowserWindow, screen, shell }) => {
    globalThis.openedOutside = [];
    shell.openExternal = async (url) => { globalThis.openedOutside.push(url); };
    const win = BrowserWindow.getAllWindows()[0];
    const { workArea } = screen.getAllDisplays().find((display) => display.id !== screen.getPrimaryDisplay().id) ?? screen.getPrimaryDisplay();
    win.setBounds({ x: workArea.x + 60, y: workArea.y + 60, width: 1100, height: 760 });
    win.showInactive();
  });
  // A tab in Chrome only opens once Relay's window is on screen.
  await waitForApp(page, async () => { const now = await window.duo?.getState(); return now?.accounts.find((a) => a.id === now.activeId)?.ready; });
}

function mcp(name, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [path.join(dir, 'mcp', 'server.mjs'), '--dev'], { timeout: 60000, windowsHide: true, maxBuffer: 32e6, env: { ...process.env, DUO_DOOR_FILE: '', DUO_TEST_USER_DATA: profile } }, (error, out) => {
      if (error) return reject(error);
      const { result } = JSON.parse(out.trim().split('\n').find((line) => JSON.parse(line).id === 2));
      resolve(result.isError ? { error: result.content[0].text } : JSON.parse(result.content.find((item) => item.type === 'text').text));
    });
    child.stdin.end([{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/call', params: { name, arguments: input } }].map((m) => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n');
  });
}
const tool = (name, input = {}) => mcp(name, { tab: 'browser', ...input });
const browse = () => page.evaluate(async () => (await window.duo.getState()).browse);
const at = (address) => waitForApp(page, async (address) => (await window.duo.getState()).browse?.address === address && document.getElementById('address').value === address, address, { timeout: 10000 })
  .catch(async (error) => { throw new Error(`Expected ${address}, on ${JSON.stringify(await browse())}`, { cause: error }); });
const go = async (text) => { await page.fill('#address', text); await page.press('#address', 'Enter'); };
const show = (id) => page.evaluate((id) => window.duo.switchAccount(id), id);
const heard = async (what) => { for (let i = 0; i < 100; i += 1) { if (seenBy.includes(what)) return; await wait(100); } throw new Error(`${what}: ${seenBy}`); };
// The tab's window as Windows sees it, and how many others its Chrome shows.
const windowNow = () => app.evaluate((_electron, { folder, library }) => {
  const koffi = process.mainModule.require(library);
  const user32 = globalThis.user32 ??= koffi.load('user32.dll');
  const fn = globalThis.fns ??= {
    find: user32.func('intptr_t __stdcall FindWindowExW(intptr_t, intptr_t, str16, str16)'), visible: user32.func('bool __stdcall IsWindowVisible(intptr_t)'),
    owner: user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', ['intptr_t', koffi.out(koffi.pointer('uint32'))]), length: user32.func('int __stdcall GetWindowTextLengthW(intptr_t)'),
    marked: user32.func('intptr_t __stdcall GetPropW(intptr_t, str16)'), region: user32.func('__stdcall', 'GetWindowRgnBox', 'int', ['intptr_t', koffi.out(koffi.pointer(koffi.struct({ left: 'int', top: 'int', right: 'int', bottom: 'int' })))])
  };
  const processOf = (hwnd) => { const id = [0]; fn.owner(hwnd, id); return id[0]; };
  const message = fn.find(-3, 0, 'Chrome_MessageWindow', folder);
  const now = { width: 0, visible: false, others: 0 };
  for (let hwnd = 0; message && (hwnd = fn.find(0, hwnd, 'Chrome_WidgetWin_1', null));) {
    if (processOf(hwnd) !== processOf(message)) continue;
    if (!fn.marked(hwnd, 'RelayDocked')) { if (fn.visible(hwnd) && fn.length(hwnd)) now.others += 1; continue; }
    const box = {}; fn.region(hwnd, box);
    Object.assign(now, { visible: fn.visible(hwnd), width: box.right - box.left });
  }
  return now;
}, { folder: path.join(profile, 'chrome-browser'), library: require.resolve('koffi') });

async function main() {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-browser-chrome-'));
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ claudeAccess: false, activeId: 'personal', theme: 'light', notifications: false, memorySaver: true }));
  const chromeArgs = await startServer();
  await launch(chromeArgs);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // The address field, a search, Back and Forward, and nothing on this computer.
  await show('browser');
  await page.waitForSelector('#address:not([hidden])');
  await go('example.org/early'); // Before Chrome has opened.
  await at('https://example.org/early');
  await go('google.com');
  await at('https://google.com/');
  await go('example.org/start');
  await at('https://example.org/start');
  await page.waitForSelector('#site-back:enabled');
  await go('pizza near me');
  await at('https://www.google.com/search?q=pizza%20near%20me');
  await page.waitForFunction(() => !document.getElementById('site-back').disabled && document.getElementById('site-forward').disabled);
  await page.click('#site-back');
  await at('https://example.org/start');
  await page.waitForSelector('#site-forward:enabled');
  await page.click('#site-forward');
  await at('https://www.google.com/search?q=pizza%20near%20me');
  await go(`https://127.0.0.1:${server.address().port}/secret`);
  await wait(500);
  assert.equal((await browse()).address, 'https://www.google.com/search?q=pizza%20near%20me');
  assert.ok(!seenBy.some((page) => page.startsWith('127.0.0.1')), seenBy.join());
  const full = await windowNow();
  assert.ok(full.visible && full.width > 1000 && full.others === 0, JSON.stringify(full));
  console.log('PASS address field, search, Back and Forward in Chrome, and nothing on this computer');

  // History beside the page, with titles; a page opens again from it.
  await page.click('#history-button');
  await page.waitForSelector('#history .history-item');
  await page.waitForFunction(() => [...document.querySelectorAll('.history-name')].map((name) => name.textContent).includes('example.org/start'));
  await wait(300);
  assert.ok((await windowNow()).width < full.width - 200, 'The page makes room for the history');
  await page.click('.history-open:has-text("example.org/start")');
  await at('https://example.org/start');
  await page.click('#history-close');
  await wait(300);
  assert.equal((await windowNow()).width, full.width);
  console.log('PASS history with titles beside the page, and a page opened again from it');

  // An assistant uses it like the tab Relay draws.
  await page.evaluate(() => window.duo.setAI('mode', 'full'));
  await waitForApp(page, async () => (await window.duo.getState()).ai.status === 'ready');
  let result = await tool('browser_snapshot');
  assert.match(result.text, /microphone denied, camera denied, geolocation denied, notifications denied, loopback-network denied/);
  assert.doesNotMatch(JSON.stringify(result), /browser-hunter2/);
  assert.match((await tool('read_tab')).text, /example\.org\/start/);
  assert.match((await tool('send_message', { name: 'Search', text: 'x' })).reason, /browser_ tools/);
  result = await tool('browser_navigate', { url: `https://127.0.0.1:${server.address().port}/secret` });
  assert.match(result.reason, /http or https address/);
  assert.match((await tool('browser_type', { field: 'Password', text: 'x' })).reason, /never types into a password field/);
  [result] = await Promise.all([tool('browser_type', { field: 'Search', text: 'relay test' }), page.waitForSelector('#relay-dialog[open]').then(() => page.click('#dialog-accept'))]);
  assert.equal(result.url, 'https://example.org/search?q=relay+test');
  await at('https://example.org/search?q=relay+test');
  // Pages that open in another window open in the tab.
  for (const [button, name] of [['Open article', 'article'], ['Open aside', 'aside']]) {
    await tool('browser_click', { text: button });
    await at(`https://example.net/${name}`);
    await wait(300);
    assert.equal((await windowNow()).others, 0);
    await tool('browser_navigate', { url: 'back' });
    await at('https://example.org/search?q=relay+test');
  }
  await tool('browser_click', { text: 'Open local' });
  await wait(700);
  await at('https://example.org/search?q=relay+test');
  assert.equal((await windowNow()).others, 0);
  assert.deepEqual(await app.evaluate(() => globalThis.openedOutside), []);
  console.log('PASS an assistant reads, types after approval and never sees a password; new windows open in the tab; no camera, microphone, location or notifications');

  // Google's own sign-in, in the page. Cancel leaves it there and doesn't ask again.
  const question = async (answer) => {
    await page.waitForSelector('#relay-dialog[open]', { timeout: 10000 });
    assert.equal(await page.textContent('#dialog-title'), 'Reopen Browser to sign in?');
    await page.click(`#dialog-${answer}`);
  };
  const signIn = 'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com%2Finbox';
  await go(signIn);
  await question('cancel');
  await wait(1800);
  assert.equal(await page.isVisible('#relay-dialog[open]'), false);
  await go('example.org/start');
  await at('https://example.org/start');
  seenBy = [];
  await go(signIn);
  await question('accept');
  await heard('accounts.google.com/ServiceLogin plain');
  await page.waitForSelector('#signed-in:not([hidden])');
  assert.equal(await page.getAttribute('#address', 'placeholder'), 'Signing in. Type an address to carry on.');
  assert.equal(await page.inputValue('#address'), '');
  // An assistant can't take the sign-in away, not even with no other window open.
  assert.match((await tool('browser_snapshot')).reason, /Done signing in/);
  googleDone = true;
  await heard('mail.google.com/inbox plain');
  await page.click('#signed-in');
  await at('https://mail.google.com/inbox');
  await page.waitForSelector('#signed-in', { state: 'hidden' });
  await heard('mail.google.com/inbox controlled');
  assert.match((await tool('browser_snapshot')).text, /Signed in/);
  console.log('PASS signing in to Google while disconnected, no assistant meanwhile, and connected again after');

  // A site's Continue with Google starts again on that site. An address connects it again too.
  googleDone = false;
  await go('example.org/shop');
  await at('https://example.org/shop');
  seenBy = [];
  await tool('browser_click', { text: 'Continue with Google' });
  await question('accept');
  await heard('example.org/shop plain');
  await heard('accounts.google.com/o/oauth2/v2/auth plain');
  googleDone = true;
  await wait(1200);
  await go('example.org/account');
  await at('https://example.org/account');
  await heard('example.org/account controlled');
  result = await tool('browser_snapshot');
  assert.match(result.text, /Signed in/);
  assert.match(result.text, /Short login kept/);
  console.log('PASS a site’s Continue with Google, and logins that last until Chrome closes kept while it reopens');

  // The last page and the sign-in are there after a restart, and Relay's Chrome goes when Relay does.
  const gone = async () => { for (let i = 0; i < 40; i += 1) { const out = execFileSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' }).Count`]).toString().trim(); if (out === '0') return true; await wait(200); } return false; };
  assert.deepEqual(errors, []);
  await app.close();
  assert.ok(await gone(), 'Relay’s own Chrome closed with it');
  // Chrome itself keeps no list of the pages.
  const { DatabaseSync } = require('node:sqlite');
  const kept = new DatabaseSync(path.join(profile, 'chrome-browser', 'Default', 'History'), { readOnly: true });
  assert.equal(kept.prepare('SELECT count(*) AS n FROM urls').get().n, 0);
  kept.close();
  await launch(chromeArgs);
  assert.equal((await page.evaluate(() => window.duo.getState())).activeId, 'browser');
  await at('https://example.org/account');
  assert.match((await tool('browser_snapshot')).text, /Signed in/);
  await app.close();
  assert.ok(await gone(), 'and again');
  console.log('PASS the last page and the sign-in after a restart, no history kept by Chrome, and no Chrome left behind');
}

if (process.platform !== 'win32') console.log('SKIP Relay draws the Browser tab itself here');
else main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await app?.close().catch(() => {});
  server?.close();
  await wait(500);
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) => console.error('Left behind:', error.message));
});
