'use strict';

// Real Relay shell and native views. All services use the offline fixture.
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const results = path.join(__dirname, '..', 'test-results');
const groups = {
  Communication: ['personal', 'messenger', 'instagram', 'telegram', 'discord'],
  Work: ['business', 'linkedin'],
  Mail: ['gmail', 'yahoo', 'outlook'],
  Web: ['amazon', 'browser'],
  Entertainment: ['youtube', 'twitch', 'kick', 'reddit', 'fandango']
};
const initial = Object.values(groups).flat();
const errors = [];
let profile, application, page;

async function launch() {
  application = await electron.launch({
    executablePath: require('electron'), colorScheme: null,
    args: [path.join(__dirname, 'fixtures', 'persistence-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }
  });
  await application.firstWindow();
  await application.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(() => {});
    win.setSize(960, 680);
  });
  page = application.windows().find(w => w.url().endsWith('/index.html')) ||
    await application.waitForEvent('window', w => w.url().endsWith('/index.html'));
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForFunction(() => innerWidth <= 960 && document.querySelector('.account-tab[aria-keyshortcuts]'));
}

const state = () => page.evaluate(() => window.duo.getState());
const settled = () => page.waitForFunction(() => document.getAnimations()
  .every(animation => !(animation instanceof CSSTransition)));
const screenshot = async name => {
  await page.mouse.move(2, 2);
  await settled();
  await page.screenshot({ path: path.join(results, name + '.png') });
};

async function checkBar(ids, grouped) {
  const current = await state();
  assert.equal(current.groupApps, grouped);
  assert.deepEqual(current.accounts.map(a => a.id), ids);
  await settled(); // A dropped tab slides back to its final slot.
  const layout = await page.evaluate(() => {
    const box = el => el.getBoundingClientRect().toJSON();
    const tabs = [...document.querySelectorAll('.account-tab:not([hidden])')];
    const bar = document.querySelector('.tabs');
    const underline = getComputedStyle(bar, '::after');
    return {
      frame: box(document.getElementById('tab-frame')),
      underlineX: box(bar).left + new DOMMatrix(underline.transform).m41 + parseFloat(underline.width) / 2,
      tabs: tabs.map(el => ({ id: el.dataset.account, key: el.getAttribute('aria-keyshortcuts'), ...box(el) })),
      captions: document.querySelectorAll('.tab-category').length,
      dividers: [...document.querySelectorAll('.tab-divider')].map(box).sort((a, b) => a.left - b.left),
      workspaces: box(document.querySelector('#workspaces')),
      gear: box(document.querySelector('#edit')), actions: box(document.querySelector('.toolbar-actions')),
      panel: box(document.querySelector('#account-panel')), width: innerWidth
    };
  });
  assert.equal(layout.panel.top, 88);
  assert.deepEqual(layout.tabs.map(tab => tab.id), ids);
  const selected = layout.tabs.find(tab => tab.id === current.activeId);
  const center = selected.left + selected.width / 2;
  assert.ok(Math.abs(layout.frame.left + layout.frame.width / 2 - center) < 1);
  assert.ok(Math.abs(layout.underlineX - center) < 1);
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  for (const [i, tab] of layout.tabs.entries()) {
    assert.equal(tab.key, i < 9 ? `${modifier}+${i + 1}` : null);
    assert.equal(tab.width, ids.length < 12 ? 44 : ids.length < 17 ? 40 : 37); // A full bar closes up in this narrow window.
    assert.ok(tab.bottom < layout.panel.top && tab.right <= (layout.tabs[i + 1]?.left ?? layout.gear.left - 1), tab.id); // A full bar's tabs touch; their icons don't.
  }
  assert.ok(layout.gear.right < layout.actions.left && layout.actions.right <= layout.width);
  const names = grouped ? Object.keys(groups).filter(name => groups[name].some(id => ids.includes(id))) : [];
  assert.equal(layout.captions, 0);
  assert.equal(layout.dividers.length, Math.max(names.length - 1, 0));
  assert.ok(layout.tabs.every(tab => tab.top === layout.tabs[0].top && tab.top > layout.workspaces.bottom));
  for (const [i, divider] of layout.dividers.entries()) {
    const before = layout.tabs.findLast(tab => groups[names[i]].includes(tab.id));
    const after = layout.tabs.find(tab => groups[names[i + 1]].includes(tab.id));
    assert.ok(before.right < divider.left && divider.right < after.left);
    assert.ok(divider.top >= before.top && divider.bottom <= before.bottom);
  }
}

async function toggle(id, enabled) {
  await page.click('#' + id);
  await page.waitForSelector(`#${id}[aria-checked="${enabled}"]`);
}

async function drag(from, to) {
  const a = await page.locator('#tab-' + from).boundingBox();
  const b = await page.locator('#tab-' + to).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + 22);
  await page.mouse.down();
  await page.mouse.move(b.x + (a.x < b.x ? b.width - 7 : 7), a.y + 22, { steps: 15 });
  await page.mouse.up();
  await page.waitForSelector(`#tab-${from}:not(.dragging)`);
}

(async () => {
  await fs.mkdir(results, { recursive: true });
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-categories-'));
  const settings = path.join(profile, 'settings.json');
  await fs.writeFile(settings, JSON.stringify({ claudeAccess: false, theme: 'light' }));
  await launch();
  await checkBar(initial, true);
  assert.ok((await state()).accounts.filter(a => a.lazy).every(a => !a.ready));
  await page.click('#edit');
  await page.waitForSelector('#editor');
  const editor = await page.locator('#settings').evaluate(el => ({
    fits: el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth,
    sections: [...el.querySelectorAll('.app-category')].map(s => [s.querySelector('h3').firstChild.textContent,
      [...s.querySelectorAll('.app-row')].map(row => row.id.slice(4))])
  }));
  assert.ok(editor.fits);
  assert.deepEqual(Object.fromEntries(editor.sections), groups);
  await screenshot('categories-light');
  await page.click('#themes-page');
  await page.locator('input[value="orbit"]').check();
  await page.waitForSelector('html[data-theme=orbit]');
  await page.click('#apps-page');
  await page.waitForSelector('#editor');
  await screenshot('categories-orbit');
  // WhatsApp counts come from the page title. A two-digit count gets a 9+
  // badge, while the accessible name keeps the exact count.
  await application.evaluate(({ session, webContents }) => {
    const personal = session.fromPartition('persist:whatsapp-personal');
    const site = webContents.getAllWebContents().find(w => w.session === personal);
    return site.executeJavaScript("document.title = '(15) Test'");
  });
  await page.waitForSelector('#tab-personal[aria-label="Personal, 15 unread"]');
  const badge = await page.locator('#unread-personal').boundingBox();
  const switcher = await page.locator('#workspaces').boundingBox();
  assert.ok(badge.y >= switcher.y + switcher.height);
  assert.equal(await page.getAttribute('#tab-personal', 'aria-description'), 'Communication');
  assert.equal(await page.textContent('#unread-personal'), '9+');
  console.log('PASS seventeen icons and four dividers fit the minimum window with Settings and themes');

  await toggle('app-personal', false);
  assert.equal((await state()).activeId, 'messenger');
  await checkBar(initial.slice(1), true);
  await toggle('app-business', false);
  await toggle('app-linkedin', false);
  await checkBar(initial.slice(1).filter(id => !groups.Work.includes(id)), true);
  assert.equal(await page.textContent('#heading-Work span'), '0 of 2');
  await toggle('app-linkedin', true);
  for (const id of ['instagram', 'telegram', 'discord', ...groups.Mail, ...groups.Web, 'youtube', 'kick', 'reddit', 'fandango']) await toggle('app-' + id, false);
  await checkBar(['messenger', 'linkedin', 'twitch'], true);
  await screenshot('categories-sparse');
  await toggle('app-linkedin', false);
  await toggle('app-twitch', false);
  await checkBar(['messenger'], true);
  assert.equal(await page.getAttribute('#app-messenger', 'aria-disabled'), 'true');
  for (const id of initial.filter(id => id !== 'messenger')) await toggle('app-' + id, true);
  await checkBar(initial, true);
  await page.click('#done');
  console.log('PASS empty groups disappear, single-app groups fit, hidden apps return and the last app stays');

  await drag('instagram', 'personal');
  await page.waitForSelector('#tab-instagram[aria-keyshortcuts$="+1"]');
  const moved = ['instagram', 'personal', 'messenger', ...initial.slice(3)];
  await checkBar(moved, true);
  assert.equal((await state()).activeId, 'messenger');
  await page.focus('#tab-business');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  await page.waitForSelector('header:not(.grouped)');
  const custom = [...moved.slice(0, 4), 'business', 'discord', ...moved.slice(6)];
  await checkBar(custom, false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-business');
  await page.click('#edit');
  await toggle('group-apps', true);
  await checkBar(moved, true);
  await page.evaluate(() => window.duo.setGroupApps('false'));
  assert.equal((await state()).groupApps, true);
  await toggle('group-apps', false);
  await checkBar(custom, false);
  await toggle('group-apps', true);
  await toggle('app-fandango', false);
  console.log('PASS drag, keyboard moves, focus, shortcut order and reversible grouping');

  await application.close();
  application = null;
  await launch();
  await checkBar(moved.slice(0, -1), true);
  assert.equal((await state()).theme, 'orbit');
  await drag('linkedin', 'personal');
  await page.waitForSelector('header:not(.grouped)');
  const mixed = ['instagram', 'linkedin', ...moved.slice(1, 6), ...moved.slice(7, -1)];
  await checkBar(mixed, false);
  await application.close();
  application = null;
  const saved = JSON.parse(await fs.readFile(settings, 'utf8'));
  assert.deepEqual(saved.order, mixed);
  assert.equal(saved.groupApps, false);
  delete saved.groupApps; // A profile saved by a previous version.
  await fs.writeFile(settings, JSON.stringify(saved));
  await launch();
  await checkBar(mixed, false);
  assert.deepEqual(errors, []);
  console.log('PASS grouped restart, cross-group drag and exact older custom order with hidden apps');
})().catch(error => {
  console.error(error, errors);
  process.exitCode = 1;
}).finally(async () => {
  if (application) await application.close();
  if (profile) await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});
