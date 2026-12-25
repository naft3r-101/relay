'use strict';

const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { existsSync, rmSync } = require('node:fs');
const { ACCOUNTS } = require('../src/policy.cjs');

// Notifications from a development run make Windows tooling add a Start menu "Electron"
// shortcut for this project's electron.exe. Remove that one (and only that one) afterwards.
function removeTestShortcut() {
  if (process.platform !== 'win32') return false;
  const shortcut = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  if (!existsSync(shortcut)) return false;
  const target = execFileSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).CreateShortcut('${shortcut.replace(/'/g, "''")}').TargetPath`]).toString().trim();
  if (path.resolve(target).toLowerCase() !== path.resolve(require('electron')).toLowerCase()) return false;
  rmSync(shortcut);
  return true;
}

const project = path.resolve(__dirname, '..');
const resultsDirectory = path.join(project, 'test-results');
const ON_DEMAND = ACCOUNTS.filter((account) => account.lazy).map((account) => account.id);
// The tabs whose page Relay draws itself; YouTube, Gmail, Fandango and, on Windows, Reddit run in Chrome (test/chrome-dock.cjs).
const SITES = ACCOUNTS.filter((account) => !account.external && !account.docked);
const MAIL = ACCOUNTS.filter((account) => account.mail).map((account) => account.id);
const PARTITIONS = SITES.map(({ id, partition }) => ({ id, partition }));
const afterDrag = ['instagram', 'personal', 'messenger', 'telegram', 'discord', 'business', 'linkedin', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser', 'youtube', 'twitch', 'kick', 'reddit', 'fandango'];
const afterKeyboard = ['instagram', 'personal', 'messenger', 'telegram', 'business', 'discord', 'linkedin', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser', 'youtube', 'twitch', 'kick', 'reddit', 'fandango'];
let profile;
let application;
const report = { checks: [], errors: [] };

async function check(label, callback) {
  await callback();
  report.checks.push(label);
  console.log(`PASS ${label}`);
}

async function launch() {
  application = await electron.launch({
    executablePath: require('electron'), args: [project, '--use-fake-device-for-media-stream'],
    // colorScheme null: let pages see Windows' real light/dark setting instead of Playwright's forced light.
    env: { ...process.env, DUO_TEST_USER_DATA: profile }, timeout: 60000, colorScheme: null
  });
  application.process().stderr.on('data', (chunk) => {
    report.runtimeLog = `${report.runtimeLog || ''}${String(chunk)}`.slice(-14000);
  });
  await application.firstWindow();
  // WebContentsView pages also appear as Playwright windows; select the local shell explicitly.
  let page;
  const deadline = Date.now() + 30000;
  while (!page && Date.now() < deadline) {
    page = application.windows().find((candidate) => candidate.url().endsWith('/index.html'));
    if (!page) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(page, 'The local application shell opened');
  page.on('pageerror', (error) => report.errors.push(error.message));
  // Keep out of the way of whoever is using the PC: test on the second screen when there is one.
  await application.evaluate(({ app, BrowserWindow, screen, webContents }) => {
    const other = screen.getAllDisplays().find((display) => display.id !== screen.getPrimaryDisplay().id);
    if (other) BrowserWindow.getAllWindows()[0].setPosition(other.workArea.x + 40, other.workArea.y + 40);
    // Media tabs may be created after launch or recreated after removal.
    for (const contents of webContents.getAllWebContents()) contents.setAudioMuted(true);
    app.on('web-contents-created', (_event, contents) => contents.setAudioMuted(true));
  });
  await page.waitForFunction(() => window.duo?.getState);
  await waitForApp(page, async (count) => (await window.duo.getState()).accounts.length === count, ACCOUNTS.length);
  return page;
}

// The shopping and video tabs load the first time they are opened; open each, then go back to the first tab.
async function openOnDemandTabs(page) {
  const before = await activeId(page);
  for (const id of ON_DEMAND) {
    assert.equal(await page.evaluate(async (id) => (await window.duo.getState()).accounts.find((account) => account.id === id).ready, id), false, `${id} loaded before it was opened`);
    await page.evaluate((id) => window.duo.switchAccount(id), id);
    await waitForApp(page, async (id) => { const tab = (await window.duo.getState()).accounts.find((account) => account.id === id); return tab.ready || tab.error; }, id, { timeout: 60000 });
  }
  await page.evaluate((id) => window.duo.switchAccount(id), before);
  const state = await page.evaluate(() => window.duo.getState());
  for (const account of state.accounts) assert.equal(account.error, '', `${account.label}: ${account.error}`);
}

async function waitForAccounts(page) {
  await waitForApp(page, async (media) => {
    const { accounts } = await window.duo.getState();
    return accounts.filter((account) => !account.external && !account.docked && !media.includes(account.id)).every((account) => account.ready || account.error);
  }, ON_DEMAND, { timeout: 90000 });
  const state = await page.evaluate(() => window.duo.getState());
  for (const account of state.accounts) assert.equal(account.error, '', `${account.label}: ${account.error}`);
}

async function getAccounts() {
  return application.evaluate(({ session, webContents }, partitions) => partitions.map(({ id, partition }) => {
    const contents = webContents.getAllWebContents().find((candidate) => candidate.session === session.fromPartition(partition));
    return contents && { id, url: contents.getURL(), path: contents.session.storagePath, ua: contents.getUserAgent() };
  }).filter(Boolean), PARTITIONS);
}

// Run a script in one account's page.
function inAccount(id, script) {
  const { partition } = PARTITIONS.find((entry) => entry.id === id);
  return application.evaluate(({ session, webContents }, { partition, script }) => {
    const contents = webContents.getAllWebContents().find((candidate) => candidate.session === session.fromPartition(partition));
    return contents.executeJavaScript(script);
  }, { partition, script });
}

// Send a key press to one account's page, as if the user typed it there.
function press(id, keyCode, modifiers = ['control']) {
  const { partition } = PARTITIONS.find((entry) => entry.id === id);
  return application.evaluate(({ session, webContents }, { partition, keyCode, modifiers }) => {
    const contents = webContents.getAllWebContents().find((candidate) => candidate.session === session.fromPartition(partition));
    contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }, { partition, keyCode, modifiers });
}

const activeId = (page) => page.evaluate(async () => (await window.duo.getState()).activeId);
const tabOrder = (page) => page.evaluate(async () => (await window.duo.getState()).accounts.map((account) => account.id));
const domTabOrder = (page) => page.evaluate(() => [...document.querySelectorAll('[data-account]:not([hidden])')].map((tab) => ({ id: tab.dataset.account, key: tab.getAttribute('aria-keyshortcuts') })));
const unreadOf = (page, id) => page.evaluate(async (id) => (await window.duo.getState()).accounts.find((account) => account.id === id).unread, id);
const recordedAlerts = () => application.evaluate(() => globalThis.duoRecordedAlerts);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Discord's page deletes its own window.localStorage; a blank frame of the same page still reaches it.
const STORAGE = "(window.localStorage || document.body.appendChild(Object.assign(document.createElement('iframe'), { hidden: true })).contentWindow.localStorage)";
const MICROPHONE = "navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => { stream.getTracks().forEach((track) => track.stop()); return 'allowed'; }, (error) => error.name)";
// WhatsApp sometimes shows a login page that turns the microphone off for itself (its
// Permissions-Policy); its icon's address allows it, as the signed-in app does.
function openWhatsAppIcon() {
  return application.evaluate(({ session, webContents }) => webContents.getAllWebContents()
    .find((contents) => contents.session === session.fromPartition('persist:whatsapp-personal')).loadURL('https://web.whatsapp.com/favicon.ico'));
}
// Stand in for the person answering the microphone box, a second later: Allow everywhere but Telegram.
async function answerMediaBoxes(page) {
  await application.evaluate(() => { globalThis.duoMediaBoxes = []; });
  await page.exposeFunction('recordMediaBox', (box) => application.evaluate(({ BrowserWindow }, box) => {
    box.visible = box.visible && BrowserWindow.getAllWindows()[0].isVisible();
    globalThis.duoMediaBoxes.push(box);
  }, box));
  await page.locator('#relay-dialog').evaluate((dialog) => {
    let pending;
    const observer = new MutationObserver(async () => {
      if (!dialog.open || dialog.dataset.kind !== 'media') return;
      const message = dialog.querySelector('#dialog-title').textContent.trim();
      if (!message || pending === message) return;
      const stacked = !!pending || document.querySelectorAll('dialog[open]').length > 1;
      pending = message;
      await window.recordMediaBox({ message, visible: dialog.checkVisibility(), stacked });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (pending !== message || !dialog.open || dialog.dataset.kind !== 'media') return;
      pending = null;
      dialog.querySelector(message.includes('Telegram') ? '#dialog-cancel' : '#dialog-accept').click();
    });
    observer.observe(dialog, { attributes: true, attributeFilter: ['open', 'data-kind'], subtree: true, childList: true, characterData: true });
  });
}
const mediaBoxes = () => application.evaluate(() => globalThis.duoMediaBoxes.map((box) => box.message));
function reloadTab(id) {
  const { partition } = PARTITIONS.find((entry) => entry.id === id);
  return application.evaluate(({ session, webContents }, partition) => {
    const contents = webContents.getAllWebContents().find((candidate) => candidate.session === session.fromPartition(partition));
    return new Promise((resolve) => { contents.once('did-finish-load', resolve); contents.reload(); });
  }, partition);
}

(async () => {
  await fs.mkdir(resultsDirectory, { recursive: true });
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-test-'));
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ claudeAccess: true }));
  let page = await launch();

  await check('every tab loads in its own persistent profile, video and shopping tabs only once opened', async () => {
    await waitForAccounts(page);
    assert.deepEqual((await getAccounts()).map(a => a.id), SITES.filter(a => !a.lazy).map(a => a.id));
    await openOnDemandTabs(page);
    report.accounts = await getAccounts();
    assert.equal(report.accounts.length, SITES.length);
    assert.equal(new Set(report.accounts.map((account) => account.path)).size, SITES.length);
    for (const account of report.accounts) assert.ok(!account.ua.includes('Electron/'));
  });

  await check('remote pages have no Node.js or shell access', async () => {
    const isolation = await Promise.all(PARTITIONS.map(({ id }) => inAccount(id, "({process: typeof process, buffer: typeof Buffer, duo: typeof window.duo, nativeModules: (() => { try { return !!require('node:fs').readFileSync; } catch { return false; } })()})")));
    // WhatsApp and Facebook define their own browser module loaders named `require`; test native capabilities.
    for (const result of isolation) assert.deepEqual(result, { process: 'undefined', buffer: 'undefined', duo: 'undefined', nativeModules: false });
  });

  await check('every chat tab renders its login screen, every video tab its front page', async () => {
    // The sites render their login UI asynchronously after the document finishes loading.
    const deadline = Date.now() + 60000;
    const drawn = (text, index) => (SITES[index].lazy ? text.trim().length > 10 : /QR|link.*phone|log into|log in|sign in|phone number/i.test(text));
    let content;
    do {
      content = await Promise.all(PARTITIONS.map(({ id }) => inAccount(id, '({url: location.href, title: document.title, text: document.body.innerText.slice(0, 4000)})')));
      if (content.every((result, index) => drawn(result.text, index))) break;
      await delay(1000);
    } while (Date.now() < deadline);
    report.loginPages = content;
    content.forEach((result, index) => assert.ok(drawn(result.text, index), `${result.url}: ${result.text.slice(0, 200)}`));
  });

  await check('site notifications keep working and a click opens their tab', async () => {
    const permissions = await Promise.all(PARTITIONS.map(({ id }) => inAccount(id, 'Notification.permission')));
    // No site in the Browser tab gets notifications (policy.cjs).
    assert.deepEqual(permissions, SITES.map((account) => account.anySite ? 'denied' : 'granted'));
    await page.getByRole('tab', { name: 'Personal', exact: true }).click();
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'personal');
    // A page faking a click on its own notification must not pull the app forward.
    await inAccount('business', `(() => {
      const notification = new Notification('Relay test', { body: 'Test notification', silent: true, tag: 'duo-test' });
      notification.dispatchEvent(new Event('click'));
      notification.close();
    })()`);
    await delay(1000);
    assert.equal(await activeId(page), 'personal');
    // A real click reaches the app through the tab's preload; deliver that message as it would.
    await application.evaluate(({ ipcMain, session, webContents }) => {
      const contents = webContents.getAllWebContents().find((candidate) => candidate.session === session.fromPartition('persist:whatsapp-business'));
      ipcMain.emit('duo:notification', { sender: contents, senderFrame: contents.mainFrame }, 'click');
    });
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'business');
  });

  await check('popups and outside links need a real click in the page', async () => {
    await application.evaluate(({ shell }) => {
      globalThis.duoOpenedExternally = [];
      shell.openExternal = async (url) => { globalThis.duoOpenedExternally.push(url); };
    });
    const opened = () => application.evaluate(() => globalThis.duoOpenedExternally);
    const messengerURL = () => inAccount('messenger', 'location.href');
    const before = await messengerURL();
    // A script (or an ad frame) opening things without any click: nothing happens.
    await inAccount('messenger', "window.open('https://example.com/no-click'); window.open('https://www.facebook.com/settings/')");
    await delay(1500);
    assert.deepEqual(await opened(), []);
    assert.equal(await messengerURL(), before);
    // Right after a real click, the same link opens in the browser.
    await application.evaluate(({ session, webContents }) => {
      const contents = webContents.getAllWebContents().find((candidate) => candidate.session === session.fromPartition('persist:messenger'));
      contents.sendInputEvent({ type: 'mouseDown', x: 5, y: 5, button: 'left', clickCount: 1 });
      contents.sendInputEvent({ type: 'mouseUp', x: 5, y: 5, button: 'left', clickCount: 1 });
    });
    await inAccount('messenger', "window.open('https://example.com/after-click')");
    await delay(500);
    assert.deepEqual(await opened(), ['https://example.com/after-click']);
  });

  await check('Messenger and Instagram send one app notification when unread rises without a site notification', async () => {
    await application.evaluate(({ Notification }) => {
      globalThis.duoRecordedAlerts = [];
      Notification.prototype.show = function show() { globalThis.duoRecordedAlerts.push({ title: this.title, body: this.body }); };
    });
    // Business is the active tab, so Messenger and Instagram are in the background.
    await inAccount('messenger', "document.title = '(2) Messenger'");
    await delay(1000);
    // Facebook flashes "… messaged you" between counted titles; that must not reset or repeat anything.
    await inAccount('messenger', "document.title = 'Someone messaged you'");
    await delay(1000);
    await inAccount('messenger', "document.title = '(2) Messenger'");
    await delay(2500);
    assert.equal(await unreadOf(page, 'messenger'), 2);
    assert.deepEqual(await recordedAlerts(), [{ title: 'Messenger', body: 'You have 2 unread messages.' }]);

    // When the site sends its own notification, the app must not add a second one.
    await inAccount('instagram', "new Notification('Relay test', { body: 'Test notification', silent: true, tag: 'duo-test' }).close(); document.title = '(1) Instagram'");
    await delay(3500);
    assert.equal(await unreadOf(page, 'instagram'), 1);
    assert.equal((await recordedAlerts()).length, 1);

    await inAccount('messenger', "document.title = 'Messenger'");
    await delay(3500);
    assert.equal(await unreadOf(page, 'messenger'), 0);
  });

  await check('Telegram counts unread from its app badge, not from its page title', async () => {
    // Telegram's title is the open chat's name, which can look like a count.
    await inAccount('telegram', "document.title = '(7) Weekend plans'");
    await delay(1000);
    assert.equal(await unreadOf(page, 'telegram'), 0);
    // Business is still the active tab, so the rise brings one app notification.
    await inAccount('telegram', 'navigator.setAppBadge(3)');
    await waitForApp(page, async () => (await window.duo.getState()).accounts.find((account) => account.id === 'telegram').unread === 3);
    await delay(3000);
    assert.deepEqual((await recordedAlerts()).slice(1), [{ title: 'Telegram', body: 'You have 3 unread messages.' }]);
    await inAccount('telegram', 'navigator.clearAppBadge()');
    await waitForApp(page, async () => (await window.duo.getState()).accounts.find((account) => account.id === 'telegram').unread === 0);
  });

  await check('Outlook opens its sign-in page, and shows a dot and a notification for each new mail', async () => {
    assert.match(await inAccount('outlook', 'location.href'), /^https:\/\/login\.microsoftonline\.com\//);
    await application.evaluate(() => { globalThis.duoRecordedAlerts = []; });
    const alert = { title: 'Outlook', body: 'You have a new message.' };
    for (const alerts of [[alert], [alert, alert]]) {
      // Outlook's own call, without a number. Business is still the active tab.
      await inAccount('outlook', 'navigator.setAppBadge()');
      await delay(3000);
      assert.deepEqual(await recordedAlerts(), alerts);
    }
    const badge = page.locator('#unread-outlook');
    assert.deepEqual([await badge.isVisible(), await badge.textContent(), await page.locator('#tab-outlook').getAttribute('aria-label')], [true, '', 'Outlook, new mail']);
    await inAccount('outlook', 'navigator.clearAppBadge()');
    await badge.waitFor({ state: 'hidden' });
  });

  await check('Yahoo Mail counts unread from its page title', async () => {
    await inAccount('yahoo', "document.title = '(1,234 unread) - name@yahoo.com - Yahoo Mail'");
    await waitForApp(page, async () => (await window.duo.getState()).accounts.find((account) => account.id === 'yahoo').unread === 1234);
    assert.equal(await page.locator('#unread-yahoo').textContent(), '9+');
    await inAccount('yahoo', "document.title = 'Yahoo Mail'");
    await waitForApp(page, async () => (await window.duo.getState()).accounts.find((account) => account.id === 'yahoo').unread === 0);
  });

  await check('AI assistants can read the mail tabs but not send from them', async () => {
    const door = JSON.parse(await fs.readFile(path.join(profile, 'claude-door.json'), 'utf8'));
    const ask = async (route, body) => (await fetch(`http://127.0.0.1:${door.port}/tabs/${route}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${door.token}` }, body: body && JSON.stringify(body) })).json();
    for (const id of ['yahoo', 'outlook']) {
      assert.match((await ask(id)).page, /sign in/i);
      const sent = await ask(`${id}/send`, { name: 'Sign in', text: 'Relay test' });
      assert.equal(sent.sent, false);
      assert.match(sent.reason, /Sending is unavailable/);
    }
  });

  await check('tab clicks, keyboard shortcuts and account view bounds work', async () => {
    await page.getByRole('tab', { name: 'Messenger', exact: true }).click();
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'messenger');
    await page.waitForSelector('#tab-messenger[aria-selected=true] #tab-frame');
    assert.equal(await page.locator('#active-title').textContent(), 'Messenger');
    const bounds = await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      // All but the last view, the tooltips' own page.
      return window.contentView.children.slice(0, -1).map((view) => ({ visible: view.getVisible(), bounds: view.getBounds() }));
    });
    assert.equal(bounds.length, SITES.length);
    assert.equal(bounds.filter((view) => view.visible).length, 1);
    for (const view of bounds) assert.equal(view.bounds.y, 88);
    await press('messenger', '4');
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'telegram');
    await press('telegram', 'Tab');
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'discord');
    await delay(300);
    assert.equal(await activeId(page), 'discord');
    await press('discord', 'Tab', ['control', 'shift']);
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'telegram');
    await press('telegram', '1');
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'personal');
  });

  await check('tabs can be reordered by dragging and from the keyboard', async () => {
    const from = await page.locator('#tab-instagram').boundingBox();
    const to = await page.locator('#tab-personal').boundingBox();
    const y = from.y + from.height / 2;
    const startX = from.x + from.width / 2;
    await page.mouse.move(startX, y);
    await page.mouse.down();
    for (let step = 1; step <= 15; step++) await page.mouse.move(startX + (to.x + 8 - startX) * step / 15, y);
    await page.mouse.up();
    await waitForApp(page, async () => (await window.duo.getState()).accounts[0].id === 'instagram');
    assert.deepEqual(await tabOrder(page), afterDrag);
    assert.deepEqual(await domTabOrder(page), afterDrag.map((id, index) => ({ id, key: index < 9 ? `Control+${index + 1}` : null })));
    // Dragging only reorders; the open tab stays the same.
    assert.equal(await activeId(page), 'personal');
    await page.waitForSelector('#tab-personal #tab-frame');
    assert.equal(await page.locator('#active-title').textContent(), 'Personal WhatsApp');
    // Ctrl+number follows the new order.
    await press('personal', '1');
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'instagram');
    await press('instagram', '2');
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'personal');

    await page.locator('#tab-business').focus();
    await page.keyboard.press('Control+Shift+ArrowLeft');
    await waitForApp(page, async () => (await window.duo.getState()).accounts[4].id === 'business');
    assert.deepEqual(await tabOrder(page), afterKeyboard);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.account), 'business');
    assert.equal(await page.evaluate(async () => (await window.duo.getState()).groupApps), false);
    assert.equal(await page.evaluate(() => window.duo.reorder(['personal']).then(() => 'accepted', () => 'rejected')), 'rejected');
  });

  await check('cookies and local storage are isolated between tabs', async () => {
    const values = await application.evaluate(async ({ session, webContents }, { partitions, storage }) => {
      const result = [];
      for (const { id, partition } of partitions) {
        const ses = session.fromPartition(partition);
        const contents = webContents.getAllWebContents().find((candidate) => candidate.session === ses);
        // A separate test origin prevents the sites' cookie cleanup from changing the fixture.
        await ses.cookies.set({ url: 'https://duo-isolation.test/', name: 'duo_smoke_test', value: id, expirationDate: Math.floor(Date.now() / 1000) + 3600, secure: true });
        await contents.executeJavaScript(`${storage}.setItem('duo_smoke_test', '${id}')`);
        await contents.executeJavaScript(`new Promise((resolve, reject) => {
          const request = indexedDB.open('duo_smoke_test', 1);
          request.onupgradeneeded = () => request.result.createObjectStore('account');
          request.onerror = () => reject(request.error.message);
          request.onsuccess = () => {
            const db = request.result;
            const transaction = db.transaction('account', 'readwrite');
            transaction.objectStore('account').put('${id}', 'name');
            transaction.oncomplete = () => { db.close(); resolve(true); };
            transaction.onerror = () => reject(transaction.error.message);
          };
        })`);
      }
      for (const { id, partition } of partitions) {
        const ses = session.fromPartition(partition);
        const contents = webContents.getAllWebContents().find((candidate) => candidate.session === ses);
        result.push({ id, cookies: (await ses.cookies.get({ name: 'duo_smoke_test' })).map((cookie) => cookie.value), storage: await contents.executeJavaScript(`${storage}.getItem('duo_smoke_test')`) });
      }
      return result;
    }, { partitions: PARTITIONS, storage: STORAGE });
    for (const value of values) { assert.deepEqual(value.cookies, [value.id]); assert.equal(value.storage, value.id); }
  });

  await check('the app and the sites follow Windows light and dark mode', async () => {
    const themeState = () => Promise.all([
      page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor),
      inAccount('instagram', "matchMedia('(prefers-color-scheme: dark)').matches"),
      inAccount('personal', "matchMedia('(prefers-color-scheme: dark)').matches"),
      application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase())
    ]);
    // Stand in for Windows switching its app mode.
    await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
    // The page's frame and the window's own background (and title bar buttons) are one color: a
    // dark base with a faint tint of the open app's color.
    const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
    const frame = () => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase());
    // Windows' change reaches Relay a moment later: read the window's color once it has followed.
    const settled = async (dark) => {
      const deadline = Date.now() + 10000;
      let color = await frame();
      while ((parseInt(color.slice(1, 3), 16) < 128) !== dark && Date.now() < deadline) { await delay(100); color = await frame(); }
      return color;
    };
    await page.waitForFunction((expected) => getComputedStyle(document.documentElement).backgroundColor === expected, rgb(await settled(true)));
    let [body, instagramDark, personalDark, windowColor] = await themeState();
    assert.deepEqual([body, instagramDark, personalDark], [rgb(windowColor), true, true]);
    assert.ok(parseInt(windowColor.slice(1, 3), 16) < 40, windowColor);
    await page.screenshot({ path: path.join(resultsDirectory, 'shell-dark.png') });
    await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light'; });
    await page.waitForFunction((expected) => getComputedStyle(document.documentElement).backgroundColor === expected, rgb(await settled(false)));
    [body, instagramDark, personalDark, windowColor] = await themeState();
    assert.deepEqual([body, instagramDark, personalDark], [rgb(windowColor), false, false]);
    assert.ok(parseInt(windowColor.slice(1, 3), 16) > 220, windowColor);
    await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system'; });
  });

  await check('apps can be taken off the bar and put back, still signed in', async () => {
    const onBar = () => page.evaluate(async () => { const state = await window.duo.getState(); return { tabs: state.accounts.map((account) => account.id), editing: state.editing, active: state.activeId }; });
    const siteVisible = () => application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.filter((view) => view.getVisible() && !view.webContents.getURL().endsWith('/tip.html')).length);
    const before = await onBar();
    await page.click('#edit');
    await page.waitForSelector('#editor:not([hidden])');
    assert.equal(await page.locator('#active-title').textContent(), 'Settings');
    // The page shows in place of the site, with one switch per app.
    assert.equal(await siteVisible(), 0);
    assert.equal(await page.locator('.app-row[aria-checked=true]').count(), ACCOUNTS.length);
    await inAccount('linkedin', "document.cookie = 'duo_bar_test=1; max-age=9999; path=/'");
    await page.click('#app-linkedin');
    await page.click('#app-kick');
    await waitForApp(page, async (count) => (await window.duo.getState()).accounts.length === count, ACCOUNTS.length - 2);
    assert.deepEqual((await onBar()).tabs, before.tabs.filter((id) => !['linkedin', 'kick'].includes(id)));
    assert.equal(await page.locator('#tab-linkedin').isVisible(), false);
    // The shortcuts close the gap, and an app off the bar stops running.
    assert.deepEqual((await domTabOrder(page)).map((tab) => tab.key), Array.from({ length: ACCOUNTS.length - 2 }, (_unused, index) => (index < 9 ? `Control+${index + 1}` : null)));
    await delay(1500);
    assert.deepEqual((await getAccounts()).map(a => a.id), SITES.filter(a => !['linkedin', 'kick'].includes(a.id)).map(a => a.id));
    // Back on: at the end of the bar, with its cookies.
    await page.click('#app-linkedin');
    await waitForApp(page, async () => { const tab = (await window.duo.getState()).accounts.at(-1); return tab.id === 'linkedin' && (tab.ready || tab.error); }, null, { timeout: 60000 });
    assert.match(await inAccount('linkedin', 'document.cookie'), /duo_bar_test=1/);
    await page.click('#app-kick');
    await waitForApp(page, async (count) => (await window.duo.getState()).accounts.length === count, ACCOUNTS.length);
    assert.equal((await getAccounts()).some(a => a.id === 'kick'), false, 'Restoring Kick leaves it unloaded until selected');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#settings', { state: 'hidden' }); // Settings slides away first.
    assert.equal(await siteVisible(), 1);
    assert.equal((await onBar()).active, before.active);
    await page.evaluate((order) => window.duo.reorder(order), before.tabs);
    // The last app on the bar stays.
    for (const id of before.tabs.slice(1)) await page.evaluate((id) => window.duo.setOnBar(id, false), id);
    await page.evaluate((id) => window.duo.setOnBar(id, false), before.tabs[0]);
    assert.deepEqual((await onBar()).tabs, [before.tabs[0]]);
    for (const id of before.tabs.slice(1)) await page.evaluate((id) => window.duo.setOnBar(id, true), id);
    assert.deepEqual((await onBar()).tabs, before.tabs);
    await page.evaluate((id) => window.duo.switchAccount(id), before.active);
    await waitForAccounts(page);
    await openOnDemandTabs(page);
  });

  const outside = ACCOUNTS.filter((account) => account.external);
  if (outside.length) await check('an app that opens outside (YouTube, Fandango and Gmail on a Mac) gets its own Chrome window and leaves the open tab alone', async () => {
    const before = await activeId(page);
    // Record what would be started instead of opening Chrome on this computer.
    await application.evaluate(() => {
      globalThis.duoStarted = [];
      process.mainModule.require('node:child_process').execFile = (_file, args, _options, done) => { globalThis.duoStarted.push(args.at(-1)); done(null); };
    });
    for (const { id, title, url } of outside) {
      await page.click(`#tab-${id}`);
      await delay(500);
      assert.deepEqual(await application.evaluate(() => globalThis.duoStarted.splice(0)), [`--app=${url}`]);
      assert.equal(await activeId(page), before);
      assert.equal(await page.locator('#status-text').innerText(), `${title} is open in Chrome.`);
    }
  });

  await check('hovering a tab or button shows its name and shortcut over the site', async () => {
    const tips = application.windows().find((candidate) => candidate.url().endsWith('/tip.html'));
    const tipLayer = () => application.evaluate(({ BrowserWindow }) => {
      const views = BrowserWindow.getAllWindows()[0].contentView.children;
      const index = views.findIndex((view) => view.webContents.getURL().endsWith('/tip.html'));
      return { onTop: index === views.length - 1, visible: views[index].getVisible(), top: views[index].getBounds().y };
    });
    const tipShown = () => tips.evaluate(() => {
      const bubble = document.getElementById('tip');
      const { left, right, bottom } = bubble.getBoundingClientRect();
      return { shown: bubble.classList.contains('shown'), name: document.getElementById('name').textContent, keys: [...document.querySelectorAll('kbd')].map((key) => key.textContent), inside: left >= 0 && right <= innerWidth && bottom <= innerHeight };
    });
    const modifier = process.platform === 'darwin' ? '⌘' : 'Ctrl';
    const order = await tabOrder(page);
    for (const [selector, name, keys] of [
      [`#tab-${order[0]}`, null, [modifier, '1']],
      ['#tab-business', 'Business WhatsApp', [modifier, String(order.indexOf('business') + 1)]],
      ['#reload', 'Reload this tab', [modifier, 'R']],
      ['#menu', 'More options', []]
    ]) {
      await page.hover(selector);
      await delay(600);
      const tip = await tipShown();
      assert.deepEqual([tip.shown, tip.inside, tip.keys], [true, true, keys], selector);
      if (name) assert.equal(tip.name, name);
      assert.deepEqual(await tipLayer(), { onTop: true, visible: true, top: 80 });
      // Windows' own plain tooltip must not come up as well.
      assert.equal(await page.locator(selector).getAttribute('title'), null);
    }
    await page.mouse.move(600, 20);
    await delay(500);
    assert.equal((await tipLayer()).visible, false);
  });

  await check('window resize keeps every tab below the tab bar', async () => {
    const dimensions = await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      // The test window can be minimized by someone using the PC while it runs; measure it restored.
      if (window.isMinimized()) window.restore();
      window.setContentSize(1000, 720);
      const [width, height] = window.getContentSize();
      return { width, height, minimized: window.isMinimized(), visible: window.isVisible(), maximized: window.isMaximized(), fullScreen: window.isFullScreen(), views: window.contentView.children.map((view) => view.getBounds()) };
    });
    report.resize = dimensions;
    // The last view is the tooltips' own page, over the sites.
    assert.equal(dimensions.views.length, SITES.length + 1);
    assert.equal(dimensions.minimized, false, JSON.stringify(dimensions));
    for (const bounds of dimensions.views.slice(0, -1)) {
      // The site is a card, 10px in from each side.
      assert.equal(bounds.x, 10);
      assert.equal(bounds.width, dimensions.width - 20);
      assert.equal(bounds.height, dimensions.height - 120);
    }
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1380, 920));
  });

  await check('closing the window keeps the app running in the tray', async () => {
    const state = await application.evaluate(async ({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.close();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const hidden = { exists: !window.isDestroyed(), visible: window.isVisible() };
      window.show();
      return hidden;
    });
    assert.deepEqual(state, { exists: true, visible: false });
    assert.equal((await page.evaluate(() => window.duo.getState())).accounts.length, ACCOUNTS.length);
  });

  await check('a call asks for the microphone once per tab, one box at a time, and Allow is remembered', async () => {
    await answerMediaBoxes(page);
    await openWhatsAppIcon();
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
    // A ringing call asks several times at once, here in two tabs, while the window is in the tray.
    const [personal, telegram] = await Promise.all(['personal', 'telegram'].map((id) => Promise.all([1, 2, 3].map(() => inAccount(id, MICROPHONE)))));
    assert.deepEqual(personal, ['allowed', 'allowed', 'allowed']);
    assert.deepEqual(telegram, ['NotAllowedError', 'NotAllowedError', 'NotAllowedError']);
    const boxes = await application.evaluate(() => globalThis.duoMediaBoxes);
    assert.deepEqual(boxes.map((box) => box.message).sort(), ['Allow Personal WhatsApp to use your microphone?', 'Allow Telegram to use your microphone?']);
    // Each box came up on the window, brought back from the tray, and never on top of another.
    for (const box of boxes) assert.deepEqual([box.visible, box.stacked], [true, false], box.message);
    // Asked again: Allow stands, and after Don't allow Telegram sees its microphone blocked.
    assert.equal(await inAccount('personal', MICROPHONE), 'allowed');
    assert.equal(await inAccount('telegram', MICROPHONE), 'NotAllowedError');
    assert.equal(await inAccount('telegram', "navigator.permissions.query({ name: 'microphone' }).then((status) => status.state)"), 'denied');
    assert.equal((await mediaBoxes()).length, 2);
    // Reloading the tab asks again.
    await reloadTab('telegram');
    assert.equal(await inAccount('telegram', MICROPHONE), 'NotAllowedError');
    assert.deepEqual((await mediaBoxes()).slice(2), ['Allow Telegram to use your microphone?']);
  });

  await check('only the local shell can invoke account IPC', async () => {
    const rejected = await application.evaluate(async ({ ipcMain, webContents }) => {
      const remote = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith('https://web.whatsapp.com'));
      const handler = ipcMain._invokeHandlers.get('duo:switch');
      try {
        await handler({ sender: remote, senderFrame: remote.mainFrame }, 'business');
        return false;
      } catch (error) { return error.message === 'Untrusted IPC sender'; }
    });
    assert.equal(rejected, true);
  });

  await check('quitting exits promptly, even with Meta, LinkedIn, Telegram and Discord login pages open', async () => {
    // Their background passkey request used to keep the whole process from exiting.
    for (const id of ['messenger', 'instagram', 'linkedin', 'telegram', 'discord']) {
      assert.equal(await inAccount(id, 'PublicKeyCredential.isConditionalMediationAvailable()'), false);
      assert.equal(await inAccount(id, "navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(16) } }).then(() => 'resolved', (error) => error.name)"), 'NotAllowedError');
    }
    await page.getByRole('tab', { name: 'Business', exact: true }).click();
    await waitForApp(page, async () => (await window.duo.getState()).activeId === 'business');
    // The closing handler writes the final active account and window bounds.
    const started = Date.now();
    await Promise.race([application.close(), delay(20000).then(() => { throw new Error('The app did not exit within 20 seconds of quitting'); })]);
    report.quitMs = Date.now() - started;
    application = null;
  });
  page = await launch();

  await check('each saved session, the selected tab and the tab order survive a complete app restart', async () => {
    await waitForAccounts(page);
    assert.equal(await activeId(page), 'business');
    assert.deepEqual(await tabOrder(page), afterKeyboard);
    assert.deepEqual((await domTabOrder(page)).map((tab) => tab.id), afterKeyboard);
    await openOnDemandTabs(page);
    const persisted = await application.evaluate(async ({ session, webContents }, { partitions, storage, mail }) => Promise.all(partitions.map(async ({ id, partition }) => {
      const ses = session.fromPartition(partition);
      const cookie = (await ses.cookies.get({ name: 'duo_smoke_test' }))[0]?.value;
      // After a restart the mail tabs move on to their sign-in page, another site with its own
      // storage; test:persistence covers theirs.
      if (mail.includes(id)) return { id, cookie };
      const contents = webContents.getAllWebContents().find((candidate) => candidate.session === ses);
      const indexedDB = await contents.executeJavaScript(`new Promise((resolve, reject) => {
        const request = window.indexedDB.open('duo_smoke_test', 1);
        request.onerror = () => reject(request.error.message);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('account')) { db.close(); resolve(null); return; }
          const read = db.transaction('account').objectStore('account').get('name');
          read.onsuccess = () => { db.close(); resolve(read.result); };
          read.onerror = () => reject(read.error.message);
        };
      })`);
      return { id, cookie, storage: await contents.executeJavaScript(`${storage}.getItem('duo_smoke_test')`), indexedDB };
    })), { partitions: PARTITIONS, storage: STORAGE, mail: MAIL });
    report.persisted = persisted;
    report.restartAccounts = await getAccounts();
    assert.equal(persisted.length, SITES.length);
    for (const value of persisted) {
      assert.equal(value.cookie, value.id);
      if (MAIL.includes(value.id)) continue;
      assert.equal(value.indexedDB, value.id);
      // Facebook's own script sweeps local storage for names it doesn't know, like this test's.
      if (value.id !== 'messenger') assert.equal(value.storage, value.id);
    }
  });

  await check('Allow for the microphone survives a complete app restart', async () => {
    await answerMediaBoxes(page);
    await openWhatsAppIcon();
    assert.equal(await inAccount('personal', MICROPHONE), 'allowed');
    assert.deepEqual(await mediaBoxes(), []);
    // Don't allow is not saved: Telegram asks again in a new run.
    assert.equal(await inAccount('telegram', MICROPHONE), 'NotAllowedError');
    assert.deepEqual(await mediaBoxes(), ['Allow Telegram to use your microphone?']);
  });

  await check('renderer failure shows recovery and reload restores the account', async () => {
    await application.evaluate(({ session, webContents }) => {
      const ses = session.fromPartition('persist:whatsapp-business');
      webContents.getAllWebContents().find((contents) => contents.session === ses).forcefullyCrashRenderer();
    });
    await page.getByRole('button', { name: 'Try again' }).waitFor();
    await page.getByRole('button', { name: 'Try again' }).click();
    await waitForApp(page, async () => {
      const business = (await window.duo.getState()).accounts.find((account) => account.id === 'business');
      return business.ready && !business.error;
    }, null, { timeout: 90000 });
  });

  // Snapshot the local shell. Native child views are inspected in the real desktop window;
  // Chromium cannot reliably capture a hidden WebContentsView after a renderer restart.
  await page.screenshot({ path: path.join(resultsDirectory, 'shell.png') });
  assert.deepEqual(report.errors, [], 'The app shell must have no uncaught errors');
  report.passed = true;
})().catch((error) => {
  report.passed = false;
  report.failure = error.stack;
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  if (application) await application.close().catch(() => {});
  try { report.removedTestShortcut = removeTestShortcut(); } catch (error) { report.shortcutCleanupError = error.message; }
  if (/UnhandledPromiseRejection|Error processing handler/.test(report.runtimeLog || '')) {
    report.passed = false;
    report.failure = report.failure || 'An unhandled main-process error was logged.';
    process.exitCode = 1;
  }
  await fs.mkdir(resultsDirectory, { recursive: true });
  await fs.writeFile(path.join(resultsDirectory, 'smoke-report.json'), JSON.stringify(report, null, 2));
  if (profile && path.dirname(profile) === os.tmpdir() && path.basename(profile).startsWith('relay-test-')) {
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  }
});
