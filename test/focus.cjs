'use strict';

// Real Relay window, offline sites, disposable accounts. Record fallback
// alerts in memory so the test never sends notifications to the desktop.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ACCOUNTS } = require('../src/policy.cjs');
const { version } = require('../package.json');

const results = path.join(__dirname, '..', 'test-results');
const partitions = Object.fromEntries(ACCOUNTS.map(a => [a.id, a.partition]));
const errors = [];
let profile, application, page;

async function launch() {
  application = await electron.launch({
    executablePath: require('electron'), colorScheme: null,
    args: [path.join(__dirname, 'fixtures', 'persistence-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await application.firstWindow();
  await application.evaluate(({ BrowserWindow, Notification }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw new Error('Expected a hidden window');
    win.on('show', () => { throw new Error('Unexpected visible window'); });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(960, 680);
    globalThis.alerts = [];
    Notification.prototype.show = function () { globalThis.alerts.push([this.title, this.body]); };
  });
  page = application.windows().find(w => w.url().endsWith('/index.html')) ||
    await application.waitForEvent('window', w => w.url().endsWith('/index.html'));
  await application.evaluate(({ webContents }) => {
    const menu = webContents.getAllWebContents().find(w => w.getURL().endsWith('/tip.html'));
    menu?.setBackgroundThrottling(false);
  });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.stack));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await waitForApp(page, async () => {
    const s = await window.duo.getState();
    return innerWidth <= 960 && s.accounts.some(a => a.id === s.activeId && a.ready)
      && s.accounts.every(a => a.lazy || a.external || a.docked || a.ready) && document.querySelector('.account-tab[aria-keyshortcuts]')
      && [...document.querySelectorAll('.account-tab:not([hidden])')].map(t => t.dataset.account).join() === s.accounts.map(a => a.id).join();
  });
}

const state = () => page.evaluate(() => window.duo.getState());
const alerts = () => application.evaluate(() => globalThis.alerts);
const site = (id, script) => application.evaluate(({ session, webContents }, { partition, script }) => {
  const ses = session.fromPartition(partition);
  return webContents.getAllWebContents().find(w => w.session === ses).executeJavaScript(script);
}, { partition: partitions[id], script });
const views = () => application.evaluate(({ BrowserWindow, session }, partitions) => {
  const children = BrowserWindow.getAllWindows()[0].contentView.children;
  return Object.fromEntries(Object.entries(partitions).map(([id, partition]) => {
    const view = children.find(v => v.webContents.session === session.fromPartition(partition));
    return view && [id, { visible: view.getVisible(), muted: view.webContents.isAudioMuted() }];
  }).filter(Boolean));
}, partitions);
const visibleSites = async () => Object.entries(await views()).filter(([, view]) => view.visible).map(([id]) => id);
const waitForCount = (id, count) => page.waitForFunction(({ id, count }) =>
  document.getElementById('tab-' + id).ariaLabel.endsWith(count + ' unread'), { id, count });

async function openModeMenu() {
  const { mode } = await state();
  const tip = application.windows().find(w => w.url().endsWith('/tip.html'));
  assert.ok(tip, 'Mode menu has its own overlay above the sites');
  await page.click('#focus-mode');
  await page.waitForSelector('#focus-mode[aria-expanded=true]');
  const options = tip.locator('#mode-menu [data-mode-option]');
  await tip.waitForSelector(`#mode-menu [data-mode-option="${mode}"][aria-checked=true]`);
  assert.deepEqual(await options.evaluateAll(items => items.map(item => item.dataset.modeOption).sort()), ['dnd', 'focus', 'normal']);
  assert.equal(await tip.locator('#mode-menu [aria-checked=true]').count(), 1);
  return tip;
}

async function checkMode(mode) {
  await page.waitForSelector(`#focus-mode[aria-expanded=false][data-mode="${mode}"]`);
  const s = await state();
  assert.equal(s.mode, mode);
  assert.equal(s.focusMode, mode === 'focus');
  assert.equal(await page.isVisible('#focus-status'), mode !== 'normal');
  assert.equal(await page.isVisible('#switch-hint'), mode === 'normal');
  assert.equal(await page.locator('#app-version').textContent(), `Relay v${version}`);
  const label = await page.locator('#app-version').boundingBox();
  assert.ok(label && label.x + label.width <= await page.evaluate(() => innerWidth));
}

async function chooseMode(mode) {
  const tip = await openModeMenu();
  await tip.locator(`#mode-menu [data-mode-option="${mode}"]`).click();
  await checkMode(mode);
}
const focus = enabled => chooseMode(enabled ? 'focus' : 'normal');

async function checkBar(ids, selected) {
  const s = await state();
  assert.deepEqual(s.accounts.map(a => a.id), ids);
  assert.equal(s.activeId, selected);
  const layout = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    const tabs = [...document.querySelectorAll('.account-tab:not([hidden])')];
    return {
      ids: tabs.map(el => el.dataset.account),
      selected: [...document.querySelectorAll('.account-tab[aria-selected=true]')].map(el => el.dataset.account),
      keys: tabs.map(el => el.getAttribute('aria-keyshortcuts')),
      tabs: tabs.map(el => box('#' + el.id)), gear: box('#edit'), focus: box('#focus-mode'),
      actions: box('.toolbar-actions'), scene: box('#frame-scene'), panel: box('#account-panel'), width: innerWidth,
      hiddenKeys: document.querySelectorAll('.account-tab[hidden][aria-keyshortcuts]').length
    };
  });
  assert.deepEqual(layout.ids, ids);
  assert.deepEqual(layout.selected, selected ? [selected] : []);
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  assert.deepEqual(layout.keys, ids.map((id, i) => i < 9 ? modifier + '+' + (i + 1) : null));
  assert.equal(layout.hiddenKeys, 0);
  assert.equal(layout.panel.top, 88);
  const tabWidth = ids.length >= 17 && layout.width <= 1010 ? 37 : layout.width <= (ids.length >= 17 ? 1260 : ids.length >= 16 ? 1200 : ids.length >= 12 ? 1100 : 0) ? 40 : 44;
  assert.ok(layout.tabs.every(t => t.width === tabWidth && t.right < layout.gear.left && t.bottom < layout.panel.top));
  assert.ok(layout.gear.right < layout.actions.left && layout.actions.right <= layout.width, `Settings ends at ${layout.gear.right}, controls span ${layout.actions.left} to ${layout.actions.right} at ${layout.width}px`);
  assert.ok(layout.scene.right <= layout.actions.left + 1, `Artwork ends at ${layout.scene.right}, controls start at ${layout.actions.left} at ${layout.width}px`);
  assert.ok(layout.focus.width >= 80 && layout.focus.top >= 40 && layout.focus.bottom < layout.panel.top);
  const shortcuts = await application.evaluate(({ Menu }) => Menu.getApplicationMenu().items
    .find(item => item.label === 'File').submenu.items.filter(item => item.accelerator && !item.role).map(item => item.label)); // A Mac also has Close Window there.
  assert.deepEqual(shortcuts, ids.slice(0, 9).map(id => ACCOUNTS.find(a => a.id === id).label));
}

async function screenshot(name) {
  await page.mouse.move(2, 2);
  await page.waitForFunction(() => document.getAnimations().every(a => !(a instanceof CSSTransition)));
  const png = await application.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const frame = await win.webContents.capturePage(undefined, { stayHidden: true });
    if (win.isVisible() || frame.isEmpty()) throw new Error('Expected a full frame from the hidden fixture');
    return frame.toPNG().toString('base64');
  });
  await fs.writeFile(path.join(results, name + '.png'), png, 'base64');
}

async function checkAlerts() {
  const permissions = ids => Promise.all(ids.map(id => site(id, 'Notification.permission')));
  const quiet = ['personal', 'messenger', 'instagram', 'telegram', 'discord', 'twitch'];
  assert.deepEqual(await permissions(quiet), quiet.map(() => 'granted'));
  // A quick toggle must discard a scheduled alert, even if the count is
  // published again after exit and before the original timer expires.
  await site('instagram', "document.title = '(2) Before Focus'");
  await waitForCount('instagram', 2);
  await focus(true);
  await focus(false);
  await site('instagram', "document.title = '(2) After Focus'");
  await page.waitForTimeout(3000);
  assert.deepEqual(await alerts(), []);

  await site('messenger', "document.title = '(3) Messenger'");
  await site('linkedin', "document.title = '(1) LinkedIn'");
  await waitForCount('messenger', 3);
  await waitForCount('linkedin', 1);
  await focus(true);
  assert.deepEqual(await permissions(quiet), quiet.map(() => 'denied'));
  assert.equal(await site('personal', 'Notification.requestPermission()'), 'denied');
  assert.deepEqual(await permissions(['business', 'linkedin']), ['granted', 'granted']);
  assert.equal(await site('business', 'Notification.requestPermission()'), 'granted');
  await site('telegram', 'navigator.setAppBadge(12)');
  await site('messenger', "document.title = '(4) New message'");
  await waitForCount('telegram', 12);
  await waitForCount('messenger', 4);
  assert.equal(await page.textContent('#unread-telegram'), '9+');
  assert.match(await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), /^\(19\) Relay · Focus/);
  await page.waitForTimeout(3000);
  assert.deepEqual(await alerts(), [['LinkedIn', 'You have a new message.']]);
  await focus(false);
  assert.deepEqual(await permissions(quiet), quiet.map(() => 'granted'));
  await site('messenger', "document.title = '(4) Still unread'");
  await site('telegram', 'navigator.setAppBadge(13)');
  await waitForCount('telegram', 13);
  await page.waitForTimeout(3000);
  assert.deepEqual(await alerts(), [['LinkedIn', 'You have a new message.'], ['Telegram', 'You have 13 unread messages.']]);
  console.log('PASS native permissions, queued alerts, Work delivery, unread totals and no catch-up alerts');
}

async function queueSiteAlerts() {
  const filePath = path.join(__dirname, 'fixtures', 'queued-notification.cjs');
  for (const id of ['personal', 'business']) {
    await application.evaluate(async ({ session, webContents }, { partition, filePath }) => {
      const ses = session.fromPartition(partition);
      ses.registerPreloadScript({ type: 'frame', filePath });
      const contents = webContents.getAllWebContents().find(w => w.session === ses);
      await contents.loadURL(contents.getURL());
    }, { partition: partitions[id], filePath });
    assert.equal(await site(id, 'window.hasNotificationFixture'), true);
    assert.equal(await site(id, "window.pending = new Notification('Pending'); pending.closed"), false);
  }
}

async function checkDnd(grouped) {
  const before = await alerts();
  const original = await state();
  const preferences = s => [s.notifications, s.apps.map(a => [a.id, a.notifications])];
  const loaded = original.accounts.filter(a => a.ready && !a.external && !a.docked);
  const permissions = () => Promise.all(loaded.map(a => site(a.id, 'Notification.permission')));
  const allowed = await permissions();

  // An alert queued in Normal must stay cancelled even after a quick return to Normal.
  await site('linkedin', "document.title = '(2) Before DND'");
  await waitForCount('linkedin', 2);
  await chooseMode('dnd');
  await chooseMode('normal');
  await site('linkedin', "document.title = '(2) Still unread'");
  await page.waitForTimeout(3000);
  assert.deepEqual(await alerts(), before);

  await chooseMode('dnd');
  await page.evaluate(() => window.duo.setMode('invalid'));
  await checkMode('dnd');
  await checkBar(grouped, 'twitch');
  assert.deepEqual(await visibleSites(), ['twitch']);
  assert.equal((await views()).twitch.muted, false);
  assert.equal(await site('twitch', 'window.playback'), 123);
  assert.deepEqual(preferences(await state()), preferences(original));
  assert.deepEqual(await permissions(), loaded.map(() => 'denied'));
  assert.equal(await site('business', 'Notification.requestPermission()'), 'denied');
  await site('linkedin', "document.title = '(3) Work message'");
  await site('telegram', 'navigator.setAppBadge(14)');
  await waitForCount('linkedin', 3);
  await waitForCount('telegram', 14);
  assert.equal(await page.textContent('#unread-telegram'), '9+');
  await page.waitForTimeout(3000);
  assert.deepEqual(await alerts(), before);
  await chooseMode('normal');
  assert.deepEqual(await permissions(), allowed);
  await site('linkedin', "document.title = '(3) Still unread'");
  await site('telegram', 'navigator.setAppBadge(14)');
  await page.waitForTimeout(3000);
  assert.deepEqual(await alerts(), before);
  assert.deepEqual(preferences(await state()), preferences(original));
  console.log('PASS DND silences queued and new desktop alerts, preserves badges, tabs and settings, and never replays missed alerts');
}

async function checkCustomBar(file) {
  const order = ['twitch', 'personal', 'youtube', 'business', 'kick', 'telegram'];
  const removed = Object.keys(partitions).filter(id => !order.includes(id));
  const prefs = { claudeAccess: false, activeId: 'personal', theme: 'light', groupApps: false, order, removed,
    notifications: true, mutedApps: ['business'] };
  await fs.writeFile(file, JSON.stringify(prefs));
  await launch();
  await checkBar(order, 'personal');
  assert.deepEqual(Object.keys(await views()).sort(), ['business', 'personal', 'telegram']);
  assert.equal(await site('business', 'Notification.permission'), 'denied');
  await focus(true);
  await checkBar(['personal', 'business', 'telegram'], 'personal');
  assert.equal(await site('business', 'Notification.requestPermission()'), 'denied');
  assert.equal(await page.locator('.tab-category').count(), 0);
  await focus(false);
  await checkBar(order, 'personal');
  assert.equal(await site('business', 'Notification.permission'), 'denied');
  await focus(true);
  await page.focus('#tab-business');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.waitForSelector('#tab-business[aria-keyshortcuts$="+1"]');
  await page.click('#edit');
  await page.click('#app-telegram');
  await page.waitForSelector('#app-telegram[aria-checked=false]');
  await page.click('#app-discord');
  await page.waitForSelector('#app-discord[aria-checked=true]');
  await checkBar(['business', 'personal', 'discord'], 'personal');
  await focus(false);
  const updated = ['twitch', 'business', 'youtube', 'personal', 'kick', 'discord'];
  await checkBar(updated, 'personal');
  assert.deepEqual(Object.keys(await views()).sort(), ['business', 'discord', 'personal']);
  await chooseMode('dnd');
  await checkBar(updated, 'personal');
  await application.close();
  application = null;
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(saved.order, updated);
  assert.deepEqual(saved.removed, [...removed.filter(id => id !== 'discord'), 'telegram']);
  assert.equal(saved.groupApps, false);
  assert.deepEqual(saved.mutedApps, ['business']);
  assert.equal(saved.notifications, true);
  assert.equal(saved.mode, undefined);
  assert.equal(saved.focusMode, undefined);
  console.log('PASS ungrouped order, preserved Work mute, shortcuts and edits with hidden slots intact');
}

async function checkEntertainmentOnly(file) {
  const removed = Object.keys(partitions).filter(id => id !== 'kick');
  await fs.writeFile(file, JSON.stringify({ removed, activeId: 'kick', theme: 'light', claudeAccess: false, notifications: false }));
  await launch();
  await checkBar(['kick'], 'kick');
  await focus(true);
  await checkBar([], null);
  assert.deepEqual(await visibleSites(), []);
  assert.deepEqual(await views(), { kick: { visible: false, muted: true } });
  assert.ok(await page.isVisible('#focus-empty'));
  assert.ok(await page.isDisabled('#reload'));
  await screenshot('focus-empty');
  await page.click('#focus-exit');
  await page.waitForSelector('#tab-kick[aria-selected=true]');
  await checkMode('normal');
  await checkBar(['kick'], 'kick');
  assert.equal(await site('kick', 'Notification.permission'), 'denied');
  await focus(true);
  await page.click('#focus-apps');
  await page.waitForSelector('#app-kick[aria-checked=true][aria-disabled=true]');
  await page.click('#app-instagram');
  await page.waitForSelector('#tab-instagram[aria-selected=true]');
  await checkBar(['instagram'], 'instagram');
  await waitForApp(page, async () => (await window.duo.getState()).accounts[0]?.ready);
  assert.equal(await site('instagram', 'Notification.permission'), 'denied');
  await page.click('#app-instagram');
  await page.waitForSelector('#app-instagram[aria-checked=false]');
  await page.click('#done');
  await page.waitForSelector('#focus-empty');
  await checkBar([], null);
  await application.close();
  application = null;
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.deepEqual(saved.removed.sort(), removed.sort());
  assert.equal(saved.activeId, 'kick');
  assert.equal(saved.notifications, false);
  assert.equal(saved.focusMode, undefined);
  console.log('PASS Entertainment-only profile, empty view, one-click exit and last enabled app');
}

(async () => {
  await fs.mkdir(results, { recursive: true });
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-focus-'));
  const file = path.join(profile, 'settings.json');
  const grouped = ['personal', 'messenger', 'instagram', 'telegram', 'discord', 'business', 'linkedin', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser', 'youtube', 'twitch', 'kick', 'reddit', 'fandango'];
  const initial = { claudeAccess: false, theme: 'orbit', themeMotion: false, activeId: 'twitch',
    allowedMedia: { business: ['audio'] }, groupApps: true };
  await fs.writeFile(file, JSON.stringify(initial));
  await launch();
  await checkBar(grouped, 'twitch');
  assert.equal((await state()).focusMode, false);
  const tip = await openModeMenu();
  await tip.keyboard.press('ArrowUp');
  assert.equal(await tip.evaluate(() => document.activeElement.dataset.modeOption), 'focus');
  await tip.keyboard.press('Escape');
  await checkMode('normal');
  await page.locator('#focus-mode').press('ArrowDown');
  await tip.waitForSelector('#mode-menu [data-mode-option=normal]:focus');
  await tip.keyboard.press('ArrowDown');
  await tip.keyboard.press('Enter');
  await checkMode('dnd');
  await screenshot('mode-dnd');
  await openModeMenu();
  await tip.mouse.click(8, 60);
  await checkMode('dnd');
  console.log('PASS keyboard navigation, Escape, Enter and outside click');
  // The wider toolbar adds the session note and a full Linking help label.
  for (const width of [1517, 1466, 1411, 1380, 1359, 1311, 1261, 1211, 1201, 1161, 1151, 1101, 1099, 1051, 1011, 960]) {
    await application.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 680), width);
    await page.waitForFunction(width => innerWidth === width, width);
    await checkBar(grouped, 'twitch');
  }
  await chooseMode('normal');
  await site('twitch', "localStorage.setItem('login', 'fixture'); window.playback = 123");
  await focus(true);
  await checkBar(grouped.slice(0, 12), 'business');
  assert.equal(await page.locator('.tab-category').count(), 0);
  assert.equal(await page.locator('.tab-divider').count(), 3);
  assert.ok((await state()).apps.every(a => a.onBar));
  assert.equal((await views()).twitch.muted, true);
  assert.deepEqual(await visibleSites(), ['business']);
  assert.equal((await page.evaluate(() => window.duo.switchAccount('kick'))).activeId, 'business');
  await page.click('#edit');
  await page.waitForSelector('#editor');
  assert.equal(await page.getAttribute('#app-youtube', 'aria-checked'), 'true');
  assert.ok(await page.locator('#settings').evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
  await screenshot('focus-settings');
  await focus(false);
  assert.ok((await state()).editing);
  await checkBar(grouped, 'twitch');
  await page.click('#done');
  assert.equal((await views()).twitch.muted, false);
  assert.equal(await site('twitch', 'window.playback'), 123);
  assert.equal((await state()).accounts.find(a => a.id === 'kick').ready, false);
  console.log('PASS 960×680 grouped layout, hidden active tab, Settings and live media restoration');
  await checkAlerts();
  await checkDnd(grouped);

  await queueSiteAlerts();
  await focus(true);
  assert.equal(await site('personal', 'pending.closed'), true);
  assert.equal(await site('business', 'pending.closed'), false);
  console.log('PASS a pending site alert closes for Personal and stays open for Business');
  await chooseMode('dnd');
  await checkBar(grouped, 'twitch');
  assert.equal(await site('business', 'pending.closed'), true);
  await focus(true);
  await checkBar(grouped.slice(0, 12), 'business');
  console.log('PASS switching from Focus to DND cancels pending Work alerts, and switching back reapplies the Focus filter');
  await page.click('#tab-messenger');
  await focus(false);
  await checkBar(grouped, 'messenger');
  await page.click('#tab-twitch');
  await focus(true);
  await application.close();
  application = null;
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  for (const [key, value] of Object.entries(initial)) assert.deepEqual(saved[key], value, key);
  assert.deepEqual(saved.removed, []); // Initialized by Workspaces, unchanged by Focus.
  for (const key of ['order', 'focusMode', 'mode']) assert.equal(saved[key], undefined, key);
  await launch();
  await checkBar(grouped, 'twitch');
  assert.equal(await site('twitch', "localStorage.getItem('login')"), 'fixture');
  assert.equal((await state()).focusMode, false);
  console.log('PASS explicit tab choice, original preferences and temporary profile login across restart');
  await openModeMenu();
  await application.close();
  application = null;
  console.log('PASS quitting with the menu open');
  await checkCustomBar(file);
  await checkEntertainmentOnly(file);
  assert.deepEqual(errors, []);
})().catch(error => {
  console.error(error, errors);
  process.exitCode = 1;
}).finally(async () => {
  if (application) await application.close();
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});
