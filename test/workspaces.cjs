'use strict';

// Real Relay with intercepted HTTPS pages and simulated desktop alerts. Never
// show a window, send a toast or touch the installed profile.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ACCOUNTS } = require('../src/policy.cjs');

const results = path.join(__dirname, '..', 'test-results');
const errors = [];
let profile, application, page;

// Pick an option from one of Relay's own dropdowns (src/picker.js), as a person would.
async function pick(page, picker, value) {
  await page.click(`${picker} .picker-button`);
  await page.click(`${picker} [data-value="${value}"]`);
}

async function launch() {
  application = await electron.launch({
    executablePath: require('electron'), colorScheme: null,
    args: [path.join(__dirname, 'fixtures', 'persistence-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await application.firstWindow();
  await application.evaluate(({ BrowserWindow, Notification }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw new Error('Window was visible');
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(960, 680);
    Notification.received = [];
    Notification.isSupported = () => true;
    Notification.prototype.show = function () { Notification.received.push(this.title); };
    Notification.prototype.close = function () { this.emit('close'); };
  });
  page = application.windows().find(w => w.url().endsWith('/index.html')) ||
    await application.waitForEvent('window', w => w.url().endsWith('/index.html'));
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await waitForApp(page, async () => innerWidth <= 960 && (await window.duo.getState()).accounts.every(a => a.lazy || a.external || a.docked || a.ready));
}

const state = () => page.evaluate(() => window.duo.getState());
const alerts = () => application.evaluate(({ Notification }) => Notification.received);
const title = () => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
const site = (id, code) => application.evaluate(({ session, webContents }, { partition, code }) => {
  const ses = session.fromPartition(partition);
  const contents = webContents.getAllWebContents().find(w => w.session === ses);
  if (!contents) return null;
  return code ? contents.executeJavaScript(code) : { id: contents.id, muted: contents.isAudioMuted(), url: contents.getURL() };
}, { partition: ACCOUNTS.find(a => a.id === id).partition, code });

async function check(id, active, apps, theme) {
  const current = await state();
  assert.deepEqual([current.activeWorkspace, current.activeId, current.theme], [id, active, theme]);
  assert.deepEqual(current.accounts.map(a => a.id), apps);
  assert.equal(await page.locator('[role=tab][aria-selected=true]').count(), 1);
  assert.equal(await page.locator('[role=tab][aria-selected=true]').getAttribute('data-account'), active);
  assert.deepEqual(await page.locator('[role=tab]:visible').evaluateAll(tabs => tabs.map(t => t.dataset.account)), apps);
  assert.ok(await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const nav = rect('#workspaces');
    return rect('.wordmark').right < nav.left && nav.right < innerWidth - 150 &&
      nav.top >= 0 && nav.bottom <= rect('.toolbar').top && rect('#account-panel').top === 88;
  }));
}

async function choose(id) {
  await page.click('[data-workspace=' + id + ']');
  await page.waitForSelector('[data-workspace=' + id + '][aria-pressed=true]');
}

async function chooseMode(mode) {
  await page.click('#focus-mode');
  await page.waitForSelector('#focus-mode[aria-expanded=true]');
  const menu = application.windows().find(w => w.url().endsWith('/tip.html'));
  await menu.click(`[data-mode-option="${mode}"]`);
  await page.waitForSelector(`#focus-mode[data-mode="${mode}"][aria-expanded=false]`);
  const current = await state();
  assert.equal(current.mode, mode);
  assert.equal(current.focusMode, mode === 'focus');
}

async function toggle(id, value) {
  await page.click('#' + id);
  await page.waitForSelector('#' + id + '[aria-checked=' + value + ']');
}

async function capture(name) {
  await page.mouse.move(2, 2);
  await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
  assert.ok(await page.locator('#settings').evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
  assert.equal(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
  const png = await application.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const frame = await win.webContents.capturePage(undefined, { stayHidden: true });
    if (win.isVisible() || frame.isEmpty()) throw new Error('Expected a hidden full frame');
    return frame.toPNG().toString('base64');
  });
  await fs.writeFile(path.join(results, 'workspaces-' + name + '.png'), png, 'base64');
}

async function checkCombined() {
  await page.click('#themes-page');
  await pick(page, '#site-mode', 'dark');
  for (let n = 1; n <= 3; n++) await pick(page, `relay-picker[label="Scheduled theme ${n}"]`, 'blossom');
  await toggle('theme-schedule', true);
  await page.waitForSelector('html[data-theme=blossom][data-mode=light]');
  await chooseMode('focus');
  await choose('entertainment');
  const empty = await state();
  assert.deepEqual([empty.activeId, empty.accounts, empty.theme, empty.activeTheme], [null, [], 'city', 'blossom']);
  assert.equal((await site('twitch')).muted, true);
  await page.click('#done');
  await page.waitForSelector('#focus-empty');
  await choose('work');
  await check('work', 'linkedin', ['linkedin', 'telegram', 'business'], 'orbit');
  assert.equal((await state()).activeTheme, 'blossom');
  assert.equal(await site('telegram', 'Notification.permission'), 'denied');
  assert.equal(await site('business', 'Notification.permission'), 'granted');
  assert.equal(await site('linkedin', 'Notification.permission'), 'denied');
  assert.equal(await site('business', "matchMedia('(prefers-color-scheme: dark)').matches"), true);
  await page.click('#edit');
  await page.waitForSelector('#themes');
  await capture('scheduled-focus');
  await toggle('theme-schedule', false);
  await page.waitForSelector('html[data-theme=orbit]');
  await chooseMode('normal');
  assert.equal((await site('twitch')).muted, true);
  assert.equal(await site('telegram', 'Notification.permission'), 'granted');
  assert.equal(await site('linkedin', 'Notification.permission'), 'denied');
  await choose('entertainment');
  await check('entertainment', 'twitch', ['youtube', 'twitch', 'kick', 'reddit', 'fandango'], 'city');
  assert.equal((await site('twitch')).muted, false);
  await chooseMode('dnd');
  await check('entertainment', 'twitch', ['youtube', 'twitch', 'kick', 'reddit', 'fandango'], 'city');
  await choose('default');
  assert.equal((await state()).mode, 'dnd');
  assert.equal(await site('messenger', 'Notification.permission'), 'denied');
  await choose('work');
  assert.equal((await state()).mode, 'dnd');
  assert.equal(await site('business', 'Notification.permission'), 'denied');
  assert.equal(await site('telegram', 'Notification.permission'), 'denied');
  await chooseMode('normal');
  assert.equal(await site('business', 'Notification.permission'), 'granted');
  assert.equal(await site('telegram', 'Notification.permission'), 'granted');
  assert.equal(await site('linkedin', 'Notification.permission'), 'denied');
  assert.equal((await state()).activeTheme, 'orbit');
  assert.equal((await state()).siteMode, 'dark');
  console.log('PASS Focus and DND across workspaces, schedule, empty bar, media audio, saved mutes and independent site mode');
}

(async () => {
  await fs.mkdir(results, { recursive: true });
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-workspaces-'));
  const settings = path.join(profile, 'settings.json');
  const original = ['business', 'personal', 'messenger', 'linkedin', 'instagram', 'telegram', 'discord', 'youtube', 'twitch'];
  await fs.writeFile(settings, JSON.stringify({
    claudeAccess: false, theme: 'light', order: original, activeId: 'messenger', removed: ['kick', 'reddit', 'fandango', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser']
  }));
  await launch();
  await check('default', 'messenger', original, 'light');
  assert.equal(await site('yahoo'), null, 'Removed mail apps should have no page at startup');
  assert.equal(await site('twitch'), null, 'Unopened media should have no page at startup');
  const messenger = await site('messenger');
  await site('messenger', "window.draft = 'unsent'; document.title = '(4) Test'");
  await page.waitForSelector('#tab-messenger[aria-label="Messenger, 4 unread"]');
  await site('personal', "localStorage.account = 'personal'");
  assert.equal(await site('business', 'localStorage.account ?? null'), null);
  await site('business', "localStorage.account = 'business'");
  await choose('work');
  await check('work', 'business', ['business', 'linkedin', 'gmail', 'yahoo', 'outlook'], 'tide');
  assert.ok(await site('yahoo'), 'Work starts its own mail apps');
  assert.equal(await site('gmail'), null, 'Chrome apps need no embedded page');
  assert.equal((await site('messenger')).muted, true);
  assert.equal(await site('messenger', 'Notification.permission'), 'denied');
  assert.equal(await site('business', 'Notification.permission'), 'granted');
  await site('messenger', "document.title = '(8) Test'");
  await site('business', "document.title = '(3) Test'");
  await page.waitForSelector('#tab-business[aria-label="Business, 3 unread"]');
  assert.match(await title(), /^\(3\) Relay/);
  await page.evaluate(async () => {
    await window.duo.switchAccount('messenger');
    await window.duo.switchWorkspace('__proto__');
    await window.duo.setNotifications('false');
  });
  assert.equal((await state()).notifications, true);
  await check('work', 'business', ['business', 'linkedin', 'gmail', 'yahoo', 'outlook'], 'tide');
  console.log('PASS starter group, isolated logins, hidden unread totals and invalid requests');

  await page.click('#edit');
  await page.waitForSelector('#editor');
  for (const id of ['yahoo', 'outlook']) await toggle('app-' + id, false);
  await toggle('app-business', false);
  await check('work', 'linkedin', ['linkedin', 'gmail'], 'tide');
  // On a Mac Gmail opens outside Relay, so LinkedIn already has to stay.
  assert.equal(await page.getAttribute('#app-linkedin', 'aria-disabled'), String(process.platform !== 'win32'));
  assert.equal(await page.getAttribute('#app-gmail', 'aria-disabled'), 'false');
  await toggle('app-gmail', false);
  assert.equal(await page.getAttribute('#app-linkedin', 'aria-disabled'), 'true'); // The last app has to.
  await page.evaluate(() => window.duo.setOnBar('linkedin', false));
  await toggle('app-business', true);
  await toggle('app-telegram', true);
  await capture('work');
  await toggle('group-apps', false);
  await page.evaluate(() => window.duo.reorder(['linkedin', 'telegram', 'business']));
  await page.click('#themes-page');
  await page.locator('input[value="orbit"]').check();
  await page.waitForSelector('html[data-theme=orbit]');
  await page.click('#notifications-page');
  await toggle('notify-linkedin', false);
  assert.equal(await site('linkedin', 'Notification.requestPermission()'), 'denied');
  await site('linkedin', "document.title = '(5) Test'");
  await toggle('allow-notifications', false);
  assert.equal(await site('business', 'Notification.permission'), 'denied');
  assert.ok(await page.isDisabled('#notify-business'));
  await toggle('allow-notifications', true);
  assert.equal(await site('business', 'Notification.requestPermission()'), 'granted');
  assert.equal(await site('linkedin', 'Notification.permission'), 'denied');
  await site('telegram', 'navigator.setAppBadge(7)');
  await page.waitForSelector('#tab-telegram[aria-label="Telegram, 7 unread"]');
  await capture('alerts');
  await new Promise(resolve => setTimeout(resolve, 3000));
  assert.deepEqual(await alerts(), ['Telegram']);
  assert.match(await title(), /^\(15\) Relay/);
  console.log('PASS active fallback, last app, website permissions, canceled alerts, app mutes and badges');

  await choose('personal');
  await check('personal', 'personal', ['personal', 'messenger', 'instagram', 'telegram', 'discord'], 'aurora');
  assert.deepEqual(await site('messenger'), messenger);
  assert.equal(await site('messenger', 'window.draft'), 'unsent');
  assert.equal(await site('messenger', 'Notification.permission'), 'granted');
  assert.equal(await page.textContent('#unread-messenger'), '8');
  assert.match(await title(), /^\(15\) Relay/);
  await toggle('allow-notifications', false);
  await choose('entertainment');
  // On a Mac YouTube opens outside Relay, so Twitch is the first app that shows.
  await check('entertainment', process.platform === 'win32' ? 'youtube' : 'twitch', ['youtube', 'twitch', 'kick', 'reddit', 'fandango'], 'city');
  await page.evaluate(() => window.duo.switchAccount('twitch')); // This closes Settings.
  await page.click('#edit');
  assert.equal((await state()).notifications, false);
  assert.equal(await site('kick'), null, 'Opening Twitch should leave Kick unloaded');
  await capture('entertainment');
  await choose('default');
  await check('default', 'messenger', original, 'light');
  await capture('default');
  await choose('work');
  await check('work', 'linkedin', ['linkedin', 'telegram', 'business'], 'orbit');
  await checkCombined();
  await page.click('#done');
  await application.close();
  application = null;

  const saved = JSON.parse(await fs.readFile(settings, 'utf8'));
  assert.deepEqual([saved.theme, saved.order, saved.activeId, saved.removed], ['light', original, 'messenger', ['kick', 'reddit', 'fandango', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser']]);
  await launch();
  await check('work', 'linkedin', ['linkedin', 'telegram', 'business'], 'orbit');
  assert.equal(await site('personal'), null, 'A restart only loads apps from the active workspace');
  assert.equal((await state()).groupApps, false);
  assert.equal((await state()).siteMode, 'dark');
  assert.equal((await state()).themeSchedule.enabled, false);
  assert.equal((await state()).activeTheme, 'orbit');
  assert.equal((await state()).apps.find(a => a.id === 'linkedin').notifications, false);
  assert.equal(await site('business', 'localStorage.account'), 'business');
  await choose('personal');
  assert.equal((await state()).notifications, false);
  await waitForApp(page, async () => (await window.duo.getState()).accounts.every(a => a.ready));
  assert.equal(await site('personal', 'localStorage.account'), 'personal');
  await choose('default');
  await check('default', 'messenger', original, 'light');
  assert.equal((await state()).activeTheme, 'light');
  assert.equal(await site('messenger', "matchMedia('(prefers-color-scheme: dark)').matches"), true);
  assert.deepEqual(errors, []);
  console.log('PASS 960×680, drafts, lazy media, restart and restored Default with original order and theme');
})().catch(error => {
  console.error(error, errors);
  process.exitCode = 1;
}).finally(async () => {
  if (application) await application.close();
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});
