'use strict';

// Exercise the shell and the real native views offline, with a fresh settings file.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const results = path.join(__dirname, '..', 'test-results');
const fixture = path.join(__dirname, 'fixtures', 'themes-main.cjs');
const errors = [];
let application;
let profile;

// Pick an option from one of Relay's own dropdowns (src/picker.js), as a person would.
async function pick(page, picker, value) {
  await page.click(`${picker} .picker-button`);
  await page.click(`${picker} [data-value="${value}"]`);
}

async function launch() {
  application = await electron.launch({
    executablePath: require('electron'), args: [fixture, '--hidden'], colorScheme: null, reducedMotion: 'no-preference',
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await application.firstWindow();
  // Exercise the compositor without flashing a test window on the user's desktop.
  await application.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win.isVisible()) throw new Error('Theme tests must stay hidden');
    const contents = win.webContents;
    contents.setBackgroundThrottling(false);
    contents.beginFrameSubscription(() => {});
  });
  const shell = application.windows().find(w => w.url().endsWith('/index.html')) ||
    await application.waitForEvent('window', w => w.url().endsWith('/index.html'));
  shell.setDefaultTimeout(7000);
  shell.on('pageerror', error => errors.push(error.message));
  shell.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await shell.waitForFunction(async () => (await window.duo.getState()).accounts.some(a => a.ready && a.id === 'personal'));
  return shell;
}

function visibleSites() {
  return application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children
    .filter(view => view.getVisible() && view.webContents.getURL().startsWith('https:')).length);
}

// Electron reports the starting bounds while a native slide is running.
// Wait for the landing, but still assert the exact final rectangle.
async function settledSite() {
  return application.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const view = win.contentView.children.find(v => v.getVisible() && v.webContents.getURL().startsWith('https:'));
    const deadline = Date.now() + 2000;
    while ((view.getBounds().x !== 10 || view.getBounds().y !== 88) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    return [win.isVisible(), win.getBackgroundColor().toLowerCase(), view.webContents.getURL(), view.getBounds()];
  });
}

async function checkMotion(page) {
  const nav = page.locator('.settings-head nav');
  const settled = () => page.waitForFunction(() => document.getAnimations()
    .every(animation => !(animation instanceof CSSTransition)));
  await page.click('#edit');
  await page.waitForSelector('#settings[data-enter=top]');
  await settled();
  const position = await nav.boundingBox();
  for (const [id, direction] of [['notifications', 'right'], ['themes', 'left'], ['apps', 'left']]) {
    await page.click('#' + id + '-page');
    await page.waitForSelector('#' + id + '-page[aria-pressed=true]');
    await settled();
    assert.equal(await page.getAttribute('#settings', 'data-enter'), direction);
    assert.deepEqual(await nav.boundingBox(), position);
  }
  // A tab shortcut during the exit must not dismiss the next Settings visit.
  await page.evaluate(async () => {
    document.getElementById('done').click();
    await Promise.resolve();
    if (!document.getElementById('settings').inert) throw new Error('Expected Settings to be leaving');
    await window.duo.switchAccount('business');
    await window.duo.edit(true);
  });
  await page.waitForSelector('#editor');
  await settled();
  assert.equal(await page.locator('#settings').evaluate(el => el.inert), false);
  assert.equal(await visibleSites(), 0);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#settings[hidden]', { state: 'attached' });
  const start = await settledSite();
  await application.evaluate(({ BrowserWindow }) => {
    globalThis.slides = [];
    for (const view of BrowserWindow.getAllWindows()[0].contentView.children) {
      if (view.webContents.getURL().startsWith('https:')) {
        view.on('bounds-changed', () => globalThis.slides.push(view.getBounds().x));
      }
    }
  });
  await page.evaluate(async () => {
    for (const id of ['personal', 'business', 'personal', 'business']) await window.duo.switchAccount(id);
  });
  assert.deepEqual(await settledSite(), start);
  assert.equal(await visibleSites(), 1);
  const { slides, reduced } = await application.evaluate(({ systemPreferences }) =>
    ({ slides: globalThis.slides, reduced: systemPreferences.getAnimationSettings().prefersReducedMotion }));
  if (!reduced) assert.ok(slides.some(x => x < 10) && slides.some(x => x > 10));
  await page.click('#tab-personal');
  await page.waitForSelector('#tab-personal[aria-selected=true]');
  console.log('PASS stable Settings navigation, interrupted exit and rapid bidirectional native slides');
}

async function resumeAt(...time) {
  await application.evaluate(({ powerMonitor }, time) => {
    powerMonitor.emit('suspend');
    globalThis.setThemeTestTime(...time);
    powerMonitor.emit('resume');
  }, time);
}

async function checkSplitMode(page) {
  // A real account view running only the offline fixture. Its stylesheet can
  // follow Chromium or use an explicit light scheme, as a chat site might.
  const site = application.windows().find(w => w.url().startsWith('https://www.instagram.com/'));
  assert.ok(site);
  site.setDefaultTimeout(7000);
  await site.addStyleTag({ content: `
    :root { background: white; color: #19222c; font: 16px system-ui; }
    @media (prefers-color-scheme: dark) {
      :root:not(.explicit-light) { background: #15181b; color: #eff4f6; }
    }
    body { padding: 24px; }
  ` });
  await site.evaluate(() => { document.body.textContent = 'Offline chat fixture · follows system appearance'; });
  const expectSite = dark => site.waitForFunction(dark =>
    matchMedia('(prefers-color-scheme: dark)').matches === dark &&
    getComputedStyle(document.documentElement).backgroundColor === (dark ? 'rgb(21, 24, 27)' : 'rgb(255, 255, 255)'), dark);
  await pick(page, '#site-mode', 'dark');
  await expectSite(true);
  assert.deepEqual(await page.evaluate(() => [
    document.documentElement.dataset.theme, getComputedStyle(document.documentElement).colorScheme,
    getComputedStyle(document.querySelector('main')).backgroundColor,
    getComputedStyle(document.querySelector('#settings')).color
  ]), ['tide', 'light', 'rgb(255, 255, 255)', 'rgb(32, 50, 45)']);
  assert.equal(await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase()), '#d5f2fb');
  await page.screenshot({ path: path.join(results, 'scheduled-tide.png') });
  await page.click('#done');
  await page.click('#tab-instagram');
  await page.waitForSelector('#tab-instagram[aria-selected=true]');
  assert.equal(await visibleSites(), 1);
  await expectSite(true);
  const views = await settledSite();
  assert.deepEqual(views, [false, '#d5f2fb', site.url(), { x: 10, y: 88, width: 940, height: 560 }]);
  // Electron exposes the shell and site as separate compositor surfaces.
  await Promise.all([
    page.screenshot({ path: path.join(results, 'light-frame.png') }),
    site.screenshot({ path: path.join(results, 'dark-site.png') })
  ]);
  await page.click('#edit');
  await page.click('#themes-page');
  await pick(page, '#site-mode', 'follow');
  await expectSite(false);
  await site.evaluate(() => document.documentElement.classList.add('explicit-light'));
  await pick(page, '#site-mode', 'dark');
  await site.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches);
  assert.equal(await site.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), 'rgb(255, 255, 255)');
  await site.evaluate(() => document.documentElement.classList.remove('explicit-light'));
  await expectSite(true);
  console.log('PASS scheduled High Tide, native light frame, dark site, Follow Relay and a site’s explicit light setting');
}

// A clipped Playwright capture can shrink the presented frame to the clip. Compare
// the native full frames instead, cropping only after Electron has returned them.
async function checkFrameMotion(id) {
  const changes = await application.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const capture = async () => {
      const image = await contents.capturePage();
      const { width, height } = image.getSize();
      return {
        header: image.crop({ x: 0, y: 0, width, height: 88 }).toBitmap(),
        footer: image.crop({ x: 0, y: height - 32, width, height: 32 }).toBitmap()
      };
    };
    const before = await capture();
    await new Promise(resolve => setTimeout(resolve, 350));
    const after = await capture();
    return { header: !before.header.equals(after.header), footer: !before.footer.equals(after.footer) };
  });
  assert.deepEqual(changes, { header: true, footer: false }, id);
}

(async () => {
  await fs.mkdir(results, { recursive: true });
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-themes-'));
  const settings = path.join(profile, 'settings.json');
  await fs.writeFile(settings, JSON.stringify({ claudeAccess: false, theme: 'unknown', themeMotion: 'invalid',
    siteMode: 'orbit', themeSchedule: { enabled: true, slots: [] } }));
  let page = await launch();
  const state = () => page.evaluate(() => window.duo.getState());
  const mode = () => application.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  const choose = async (id) => {
    await page.locator(`input[value="${id}"]`).check();
    await page.waitForFunction(id => document.documentElement.dataset.theme === id, id);
  };
  const animations = () => page.locator('#frame-scene').evaluate(el => el.getAnimations({ subtree: true }).length);
  const screen = name => page.screenshot({ path: path.join(results, name + '.png') });
  await page.waitForSelector('html[data-theme=system]');
  assert.equal(await mode(), 'system');
  const system = (await state()).frameMode;
  assert.equal((await state()).siteMode, 'follow');
  assert.equal((await state()).themeSchedule.enabled, false);
  await checkMotion(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.waitForSelector('#editor');
  assert.equal(await visibleSites(), 0);
  await page.getByRole('button', { name: 'Themes', exact: true }).click();
  await page.waitForSelector('#themes');
  assert.equal(await page.locator('#scenes svg').count(), 6);
  await choose('dark');
  assert.equal(await mode(), 'dark');
  await choose('light');
  assert.equal(await mode(), 'light');
  await choose('system');
  assert.equal(await mode(), 'system');
  assert.equal(await animations(), 0);
  console.log('PASS Settings, theme fallback and classic modes');

  for (const [id, scheme] of Object.entries({ aurora: 'dark', sunrise: 'light', tide: 'light', blossom: 'light', city: 'dark', orbit: 'dark' })) {
    await choose(id);
    assert.equal(await mode(), scheme);
    await page.waitForFunction(dark => matchMedia('(prefers-color-scheme: dark)').matches === dark, scheme === 'dark');
    const frame = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase());
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--frame')), frame);
    assert.ok(await animations(), `${id} should animate`);
    await page.mouse.move(2, 2);
    await checkFrameMotion(id);
    if (id === 'aurora' || id === 'tide') await screen('theme-' + id);
  }
  console.log('PASS all six scenes animate with a stable footer and matching native frame colors');
  // On an ultra-wide window the artwork reaches from the workspace names to the controls.
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(3440, 760));
  const strip = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const [art, names, controls] = ['#frame-scene', '#workspaces', '.toolbar-actions'].map(box);
    const land = [...document.querySelectorAll('#frame-scene use, #frame-scene g')].map(el => el.getBoundingClientRect());
    return { width: innerWidth, start: art.left - names.right, end: controls.left - art.right,
      covered: Math.min(...land.map(r => r.left)) <= art.left && Math.max(...land.map(r => r.right)) >= art.right };
  });
  if (strip.width >= 2000) assert.ok(strip.covered && strip.start >= 0 && strip.start < 320 && strip.end >= 0 && strip.end < 20, JSON.stringify(strip));
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(960, 680));
  await page.waitForFunction(() => innerWidth <= 960);
  await screen('theme-compact');
  assert.ok(await page.locator('#settings').evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: null });
  await page.waitForSelector('#theme-motion:disabled');
  assert.equal(await animations(), 0);
  assert.equal(await page.locator('.settings-head nav').evaluate(nav =>
    getComputedStyle(nav, '::before').transitionDuration), '0s');
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: null });
  await page.waitForSelector('#theme-motion:enabled');
  assert.ok(await animations());
  await page.click('#theme-motion');
  await page.waitForSelector('#theme-motion[aria-checked=false]');
  assert.equal(await animations(), 0);
  await page.click('#apps-page');
  await page.waitForSelector('#editor');
  await screen('settings-apps');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#settings[hidden]', { state: 'attached' });
  assert.equal(await visibleSites(), 1);
  await application.evaluate(() => { globalThis.slides = []; });
  await page.click('#tab-business');
  await page.waitForSelector('#tab-business[aria-selected=true]');
  assert.equal(await page.locator('#tab-frame').evaluate(el => el.getAnimations().length), 0);
  assert.equal(await page.locator('.tabs').evaluate(el => getComputedStyle(el, '::after').transitionDuration), '0s');
  assert.deepEqual(await application.evaluate(() => globalThis.slides), []);
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'orbit');
  console.log('PASS compact layout, reduced motion, manual pause, and tab switching');

  await application.close();
  application = null;
  const saved = JSON.parse(await fs.readFile(settings, 'utf8'));
  assert.deepEqual([saved.theme, saved.themeMotion, saved.activeId], ['orbit', false, 'business']);
  page = await launch();
  await page.waitForSelector('html[data-theme=orbit]');
  assert.equal(await mode(), 'dark');
  assert.equal(await animations(), 0);
  await page.evaluate(() => window.duo.setTheme('__proto__'));
  await page.evaluate(() => window.duo.setThemeMotion('yes'));
  assert.equal(await page.evaluate(async () => (await window.duo.getState()).theme), 'orbit');
  assert.equal(await animations(), 0);
  await page.click('#edit');
  await page.click('#themes-page');
  await page.waitForSelector('#theme-motion[aria-checked=false]');
  await page.click('#theme-motion');
  await page.waitForSelector('#theme-motion[aria-checked=true]');
  assert.ok(await animations());
  await page.click('#done');
  await page.waitForSelector('#settings[hidden]', { state: 'attached' });
  assert.equal(await visibleSites(), 1);
  assert.deepEqual(errors, []);
  console.log('PASS saved preferences after restart, rejected invalid values, and resumed animation');

  await page.click('#edit');
  await page.click('#themes-page');
  await choose('system');
  const opposite = system === 'dark' ? 'light' : 'dark';
  await pick(page, '#site-mode', opposite);
  assert.equal(await mode(), opposite);
  assert.equal((await state()).frameMode, system);
  await resumeAt(8, 0);
  assert.equal((await state()).frameMode, system);
  await choose('orbit');
  await pick(page, '#site-mode', 'light');
  assert.equal(await mode(), 'light');
  assert.equal((await state()).frameMode, 'dark');
  await pick(page, '#site-mode', 'system');
  assert.equal(await mode(), 'system');
  assert.equal((await state()).frameMode, 'dark');
  await pick(page, '#site-mode', 'follow');
  await page.click('#theme-schedule');
  await page.waitForSelector('html[data-theme=sunrise]');
  assert.equal((await state()).theme, 'orbit');
  await resumeAt(5, 59, 58);
  await page.waitForSelector('html[data-theme=aurora]');
  await page.waitForSelector('html[data-theme=sunrise]');
  await resumeAt(23, 59);
  await page.waitForSelector('html[data-theme=aurora]');
  await resumeAt(0, 0);
  assert.equal((await state()).activeTheme, 'aurora');
  await resumeAt(12, 0);
  await page.waitForSelector('html[data-theme=tide]');
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: null });
  await page.waitForSelector('#theme-motion:disabled');
  assert.equal(await animations(), 0);
  assert.ok(await page.locator('#settings').evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth));
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: null });
  await page.waitForSelector('#theme-motion:enabled');
  console.log('PASS System frame with independent sites, live minute boundary, midnight, resume and reduced motion');
  await checkSplitMode(page);

  const firstTime = 'relay-picker[label="Start time 1"]';
  const open = () => page.locator(`${firstTime} .picker-list:popover-open`).count();
  await pick(page, firstTime, '12:00');
  await page.waitForSelector('#schedule-error');
  assert.equal(await page.locator('#schedule-slots .picker-button[aria-invalid=true]').count(), 2);
  assert.equal((await state()).themeSchedule.slots[0].time, '06:00');
  // The dropdown works from the keyboard, and Esc closes it without closing Settings.
  await page.focus(`${firstTime} .picker-button`);
  await page.keyboard.press('ArrowDown');
  assert.equal(await open(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await open(), 0);
  assert.equal((await state()).editing, true);
  await page.keyboard.type('7:15 a');
  assert.equal(await page.locator(`${firstTime} .marked`).innerText(), '7:15 AM');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator(`${firstTime} .picker-button`).innerText(), '7:30 AM');
  await page.waitForSelector('#schedule-error', { state: 'hidden' });
  await pick(page, 'relay-picker[label="Scheduled theme 1"]', 'blossom');
  await page.locator('input[value="city"]').check();
  await page.click('#theme-motion');
  await page.waitForSelector('#theme-motion[aria-checked=false]');
  assert.equal((await state()).activeTheme, 'tide');
  await page.evaluate(async () => {
    await window.duo.setThemeSchedule({ enabled: true, slots: [] });
    await window.duo.setSiteMode('aurora');
  });
  await application.close();
  application = null;
  const prefs = JSON.parse(await fs.readFile(settings, 'utf8'));
  assert.deepEqual([prefs.theme, prefs.themeMotion, prefs.siteMode], ['city', false, 'dark']);
  assert.equal(prefs.themeSchedule.enabled, true);
  assert.deepEqual(prefs.themeSchedule.slots[0], { time: '07:30', theme: 'blossom' });
  page = await launch(); // Local 08:00, a different slot than the one at shutdown.
  await page.waitForSelector('html[data-theme=blossom][data-mode=light]');
  assert.equal(await mode(), 'dark');
  assert.equal(await animations(), 0);
  await page.click('#edit');
  await page.click('#themes-page');
  assert.equal(await page.locator(`${firstTime} .picker-button`).innerText(), '7:30 AM');
  await page.click('#theme-schedule');
  await page.waitForSelector('html[data-theme=city]');
  await resumeAt(14, 0);
  assert.equal((await state()).activeTheme, 'city');
  assert.equal((await state()).themeSchedule.enabled, false);
  await application.close();
  application = null;
  const off = JSON.parse(await fs.readFile(settings, 'utf8'));
  assert.equal(off.themeSchedule.enabled, false);
  assert.deepEqual(off.themeSchedule.slots, prefs.themeSchedule.slots);
  assert.deepEqual(errors, []);
  console.log('PASS custom times, rejected bad input, saved manual choice, scheduled startup and switching off');
})().catch(error => {
  console.error(error, errors);
  process.exitCode = 1;
}).finally(async () => {
  if (application) await application.close();
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});
