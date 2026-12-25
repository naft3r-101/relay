'use strict';

// YouTube and Gmail in Chrome windows inside Relay's (Windows only). Opens windows on the second
// screen when there is one. A Chrome with a throwaway profile and a page of its own already open
// stands in for the user's everyday Chrome, which this never touches. It never signs in.
const { _electron: electron, chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const project = path.resolve(__dirname, '..');
const chrome = path.join(process.env.ProgramFiles || '', 'Google', 'Chrome', 'Application', 'chrome.exe');
let application;
let page;
let profile;
let everydayChrome;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const inMain = (step, ...args) => application.evaluate(({ BrowserWindow }, [step, args]) => BrowserWindow.getAllWindows()[0][step](...args), [step, args]);

async function launch() {
  application = await electron.launch({ executablePath: require('electron'), args: [project], env: { ...process.env, DUO_TEST_USER_DATA: profile }, timeout: 60000, colorScheme: null });
  while (!(page = application.windows().find((candidate) => candidate.url().endsWith('/index.html')))) await wait(100);
  await page.waitForFunction(() => window.duo?.getState);
  await application.evaluate(({ BrowserWindow, screen }) => {
    const { id } = screen.getPrimaryDisplay();
    const { workArea } = screen.getAllDisplays().find((display) => display.id !== id) ?? screen.getPrimaryDisplay();
    BrowserWindow.getAllWindows()[0].setBounds({ x: workArea.x + 40, y: workArea.y + 40, width: 1100, height: 760 });
  });
}

async function chooseMode(mode) {
  await page.click('#focus-mode');
  await page.waitForSelector('#focus-mode[aria-expanded=true]');
  const menu = application.windows().find(w => w.url().endsWith('/tip.html'));
  await menu.click(`[data-mode-option="${mode}"]`);
  await page.waitForSelector(`#focus-mode[data-mode="${mode}"][aria-expanded=false]`);
}

// Every window of the stand-in Chrome, and where Relay's card is, in screen pixels.
const look = () => application.evaluate(({ BrowserWindow, screen }, { folder, library }) => {
  const koffi = process.mainModule.require(library);
  const user32 = koffi.load('user32.dll');
  const out = koffi.out(koffi.pointer(koffi.struct({ left: 'int', top: 'int', right: 'int', bottom: 'int' })));
  const find = user32.func('intptr_t __stdcall FindWindowExW(intptr_t, intptr_t, str16, str16)');
  const owner = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', ['intptr_t', koffi.out(koffi.pointer('uint32'))]);
  const getRect = user32.func('__stdcall', 'GetWindowRect', 'bool', ['intptr_t', out]);
  const getRegion = user32.func('__stdcall', 'GetWindowRgnBox', 'int', ['intptr_t', out]);
  const getText = user32.func('__stdcall', 'GetWindowTextW', 'int', ['intptr_t', koffi.out('uint16_t *'), 'int']);
  const visible = user32.func('bool __stdcall IsWindowVisible(intptr_t)');
  const front = user32.func('intptr_t __stdcall GetForegroundWindow()')();
  const ownerOf = user32.func('intptr_t __stdcall GetWindow(intptr_t, uint)');
  globalThis.post = user32.func('bool __stdcall PostMessageW(intptr_t, uint, intptr_t, intptr_t)');
  globalThis.show = user32.func('bool __stdcall ShowWindow(intptr_t, int)');
  const processOf = (hwnd) => { const id = [0]; owner(hwnd, id); return id[0]; };
  const message = find(-3, 0, 'Chrome_MessageWindow', folder);
  const win = BrowserWindow.getAllWindows()[0];
  const { x, y } = win.getContentBounds();
  const [width, height] = win.getContentSize();
  const card = screen.dipToScreenRect(win, { x: x + 10, y: y + 88, width: width - 20, height: height - 120 });
  const windows = [];
  const popups = []; // Who owns each of Chrome's visible little windows without a title, such as its link bubble.
  for (let hwnd = 0; message && (hwnd = find(0, hwnd, 'Chrome_WidgetWin_1', null));) {
    const text = new Uint16Array(256);
    const title = String.fromCharCode(...text.subarray(0, getText(hwnd, text, 256)));
    if (processOf(hwnd) !== processOf(message)) continue;
    if (!title) {
      if (visible(hwnd)) popups.push(ownerOf(hwnd, 4));
      continue;
    }
    const box = {};
    const region = {};
    getRect(hwnd, box);
    getRegion(hwnd, region);
    windows.push({
      hwnd, title, visible: visible(hwnd), inFront: hwnd === front, docked: ownerOf(hwnd, 4) === Number(win.getNativeWindowHandle().readBigUInt64LE()),
      inCard: box.left + region.left === card.x && box.top + region.top === card.y && box.left + region.right === card.x + card.width && box.top + region.bottom === card.y + card.height
    });
  }
  for (const win of windows) win.popups = popups.filter((owner) => owner === win.hwnd).length;
  return windows;
}, { folder: path.join(profile, 'chrome'), library: require.resolve('koffi') });

async function until(what, test) {
  const deadline = Date.now() + 25000;
  let seen;
  while (Date.now() < deadline) {
    const { activeId, accounts } = await page.evaluate(() => window.duo.getState());
    const windows = await look();
    seen = { activeId, youtube: accounts.find(({ id }) => id === 'youtube'), gmail: accounts.find(({ id }) => id === 'gmail'), fandango: accounts.find(({ id }) => id === 'fandango'), docked: windows.filter((win) => win.docked), others: windows.filter((win) => !win.docked) };
    if (test(seen)) return seen;
    await wait(100);
  }
  throw new Error(`${what}: ${JSON.stringify(seen)}`);
}
const onScreen = (id) => (seen) => seen.activeId === id && seen[id]?.ready && seen.docked.filter((win) => win.visible).length === 1 && seen.docked.find((win) => win.visible).inCard
  && seen.docked.find((win) => win.visible).title.toLowerCase().includes(id);
const hidden = ({ docked }) => docked.every((win) => !win.visible);

async function main() {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-chrome-'));
  const everyday = path.join(profile, 'everyday.html');
  await fs.writeFile(everyday, '<title>Everyday page</title>');
  everydayChrome = spawn(chrome, [`--user-data-dir=${path.join(profile, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', everyday], { stdio: 'ignore' });
  await launch();
  const { others: [mine] } = await until('the everyday Chrome is open', ({ others }) => others.some((win) => win.title.startsWith('Everyday page')));
  // Both at once: each must end up with its own window, and the user's stays alone.
  await page.evaluate(() => { window.duo.switchAccount('youtube'); window.duo.switchAccount('gmail'); });
  const both = await until('Gmail is on screen, YouTube behind it', (seen) => onScreen('gmail')(seen) && seen.youtube.ready && seen.docked.length === 2);
  const gmail = both.docked.find((win) => win.visible).hwnd;
  await page.click('#tab-youtube');
  const youtube = (await until('YouTube is on screen', onScreen('youtube'))).docked.find((win) => win.visible).hwnd;
  assert.notEqual(gmail, youtube);
  assert.deepEqual((await look()).filter((win) => !win.docked).map((win) => win.hwnd), [mine.hwnd]);
  // The keyboard goes along every time, however quickly the two take turns.
  for (let turn = 0; turn < 12; turn += 1) {
    const id = turn % 2 ? 'youtube' : 'gmail';
    await page.evaluate((id) => window.duo.switchAccount(id), id);
    await until(`${id} has the keyboard, turn ${turn}`, (seen) => onScreen(id)(seen) && seen.docked.find((win) => win.visible).inFront);
    await wait(150);
    assert.ok((await look()).find((win) => win.docked && win.visible).inFront, `${id} kept the keyboard, turn ${turn}`);
  }
  // Chrome gets the key presses now, so Relay's own shortcuts are registered with Windows.
  const shortcuts = () => application.evaluate(({ globalShortcut }) => ['Ctrl+Tab', 'Ctrl+1'].map((keys) => globalShortcut.isRegistered(keys)));
  await wait(500);
  assert.deepEqual(await shortcuts(), [true, true]);
  console.log('PASS YouTube and Gmail open in the Chrome that is already running, exactly where the open app goes');

  // Chrome shows a hovered link's address in a little window of its own, and keeps it up while it
  // thinks the pointer is still on the link. It must go when Relay hides the site.
  const [port] = (await fs.readFile(path.join(profile, 'chrome', 'DevToolsActivePort'), 'utf8')).split('\n');
  const devtools = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const site = devtools.contexts().flatMap((context) => context.pages()).find((tab) => tab.url().includes('youtube.com'));
  await site.locator('ytd-masthead a#logo').first().hover();
  await until('the link bubble shows', (seen) => onScreen('youtube')(seen) && seen.docked.find((win) => win.visible).popups);
  await page.evaluate(() => window.duo.switchAccount('discord'));
  await until('another app hides the site and its link bubble', (seen) => hidden(seen) && seen.docked.every((win) => !win.popups));
  await wait(500);
  assert.ok((await look()).every((win) => !win.popups), 'the link bubble stayed hidden');
  await page.click('#tab-youtube');
  await until('YouTube is back', onScreen('youtube'));
  console.log('PASS the link bubble goes with the site');

  // The footer arrows ask Chrome for Back and Forward, the way a keyboard's own keys do. Gmail has none.
  const start = site.url();
  await site.goto('https://www.youtube.com/results?search_query=relay');
  const results = site.url();
  assert.notEqual(results, start);
  for (const [arrow, address] of [['#site-back', start], ['#site-forward', results]]) {
    await page.click(arrow);
    await site.waitForURL(address, { timeout: 10000 });
  }
  await page.click('#tab-gmail');
  await until('Gmail is on screen', onScreen('gmail'));
  assert.equal(await page.isHidden('#site-nav'), true);
  await page.click('#tab-youtube');
  await until('YouTube is back again', onScreen('youtube'));
  console.log('PASS the footer arrows go back and forward on YouTube');

  for (const step of ['minimize', 'restore', 'maximize', 'unmaximize', 'hide', 'show']) {
    await inMain(step);
    await until(step, ['minimize', 'hide'].includes(step) ? hidden : onScreen('youtube'));
  }
  await page.evaluate(() => window.duo.switchAccount('discord'));
  await until('another app hides both', (seen) => seen.activeId === 'discord' && hidden(seen) && seen.docked.length === 2);
  await wait(500);
  assert.deepEqual(await shortcuts(), [false, false]);
  assert.equal(await inMain('isFocused'), true);
  await page.click('#tab-youtube');
  await until('YouTube comes back', onScreen('youtube'));
  await page.click('#edit');
  await until('Settings hide it', hidden);
  await page.keyboard.press('Escape');
  await until('Settings closed', onScreen('youtube'));
  console.log('PASS they follow the window, and other apps and Settings hide them');

  await page.evaluate(() => window.duo.switchAccount('discord'));
  await until('both hidden', hidden);
  await wait(3500);
  await application.evaluate((_electron, hwnd) => globalThis.show(hwnd, 5), gmail);
  await until('Chrome brings Gmail forward, as a click on its notification does', onScreen('gmail'));
  await application.evaluate((_electron, hwnd) => globalThis.post(hwnd, 0x10, 0, 0), gmail);
  const closed = await until('Gmail closed by the user', (seen) => seen.gmail.error && seen.docked.length === 1);
  assert.match(closed.gmail.error, /was closed/);
  await page.click('#retry');
  await until('Gmail opened again', onScreen('gmail'));
  // Fandango runs in Chrome the same way, with the same arrows.
  await page.click('#tab-fandango');
  await until('Fandango is on screen', (seen) => onScreen('fandango')(seen) && seen.docked.length === 3);
  // Playwright hears of the new window a moment later.
  let movies;
  for (let tries = 0; !(movies = devtools.contexts().flatMap((context) => context.pages()).find((tab) => tab.url().includes('fandango.com'))) && tries < 100; tries += 1) await wait(100);
  const front = movies.url();
  await movies.goto('https://www.fandango.com/accounts/sign-in');
  const signIn = movies.url();
  assert.notEqual(signIn, front);
  for (const [arrow, address] of [['#site-back', front], ['#site-forward', signIn]]) {
    await page.click(arrow);
    await movies.waitForURL(address, { timeout: 10000 });
  }
  await page.click('#tab-gmail');
  await until('Gmail after Fandango', onScreen('gmail'));
  console.log('PASS Fandango opens in Chrome too, with the footer arrows');
  await chooseMode('focus');
  await until('Focus closes YouTube and Fandango, and keeps Gmail', (seen) => onScreen('gmail')(seen) && seen.docked.length === 1);
  await chooseMode('normal');
  await page.click('#tab-youtube');
  await until('YouTube after Focus', (seen) => onScreen('youtube')(seen) && seen.docked.length === 2);
  console.log('PASS a notification brings Gmail forward, a closed window opens again, and Focus closes only YouTube and Fandango');

  // The process that places the windows dies: Relay carries on and can open them again.
  const helper = await application.evaluate(({ app }) => app.getAppMetrics().find((metric) => metric.name === 'Relay Chrome windows').pid);
  process.kill(helper, 'SIGKILL');
  await until('Relay notices', (seen) => seen.youtube.error && seen.gmail.ready === false);
  await page.click('#retry');
  await until('YouTube after its helper died', (seen) => onScreen('youtube')(seen) && seen.docked.length === 1);
  console.log('PASS Relay outlives the process that places the Chrome windows');

  // Relay is killed: its windows stay behind, and the next start closes them.
  const exited = new Promise((resolve) => { application.process().once('exit', resolve); });
  process.kill(await application.evaluate(() => process.pid), 'SIGKILL');
  await exited;
  await wait(3000); // Its helper processes go a moment later.
  await launch();
  await until('a fresh YouTube, nothing left behind', (seen) => onScreen('youtube')(seen) && seen.docked.length === 1 && seen.others.length === 1);
  assert.equal((await look()).find((win) => !win.docked).hwnd, mine.hwnd);
  console.log('PASS after a crash the next start cleans up, and the user’s own window is untouched');
  return mine.hwnd;
}

// Close Relay, then the stand-in Chrome, which must have outlived it.
async function finish(mine) {
  if (!mine) return;
  const before = await look();
  assert.ok(before.some((win) => win.hwnd === mine));
  await application.close();
  application = null;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const exists = user32.func('bool __stdcall IsWindow(intptr_t)');
  const post = user32.func('bool __stdcall PostMessageW(intptr_t, uint, intptr_t, intptr_t)');
  await wait(1000);
  assert.deepEqual(before.map(({ hwnd }) => exists(hwnd)), before.map(({ hwnd }) => hwnd === mine));
  console.log('PASS quitting Relay closes its windows and leaves Chrome running');
  post(mine, 0x10, 0, 0);
}

if (process.platform !== 'win32') console.log('SKIP YouTube and Gmail open in their own Chrome windows here');
else {
  main().then(finish).catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
    await Promise.race([application?.close().catch(() => {}), wait(10000)]);
    if (everydayChrome?.exitCode === null) try { execFileSync('taskkill', ['/PID', String(everydayChrome.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* It closed by itself. */ }
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }).catch((error) => console.error(`Left ${profile}: ${error.message}`));
    process.exit();
  });
}
