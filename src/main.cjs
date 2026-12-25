'use strict';

const { app, BrowserWindow, WebContentsView, Menu, Notification, Tray, dialog, ipcMain, session, shell, nativeImage, nativeTheme, clipboard, powerMonitor, systemPreferences, globalShortcut, desktopCapturer, screen, webContents } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { version: appVersion } = require('../package.json');
const { ACCOUNTS, isAccountURL, isExternalURL, isSignInURL, isSignInPage, signInPlan, addressFor, unreadFromTitle, isAllowedPermission } = require('./policy.cjs');
const workspaces = require('./workspaces.cjs');
const appBar = require('./app-bar.cjs');
const themes = require('./theme-options.cjs');
const { watchSystemMode } = require('./system-mode.cjs');
const { createSessionPersistence } = require('./session-persistence.cjs');
const { selectProfile } = require('./profile.cjs');
const ai = require('./ai-access.cjs');
const assistant = require('./ai-connect.cjs');
const { createUpdates, installedUpdater } = require('./updates.cjs');
const { createPrompts } = require('./prompts.cjs');
const { createPeople } = require('./people.cjs');
const { createClaudeDoor, readInPage, openInPage, drawnInPage, focusSearchInPage, composerInPage, browserReadInPage, clickInPage, fieldInPage, browserInPage } = require('./claude-door.cjs');
const { openInChrome } = require('./chrome-window.cjs');
const { createDocks } = require('./chrome-dock.cjs');
const { createHistory } = require('./browser-history.cjs');
const { relayPage, createChromePage } = require('./ai-pages.cjs');

const HEADER_HEIGHT = 88;
const FOOTER_HEIGHT = 32;
const SHELL_URL = pathToFileURL(path.join(__dirname, 'index.html')).href;
const LOCK_URL = pathToFileURL(path.join(__dirname, 'locked.html')).href;
const TIP_URL = pathToFileURL(path.join(__dirname, 'tip.html')).href;
const APP_ID = 'com.relaychats.desktop';
const IS_MAC = process.platform === 'darwin';
const ICON_PATH = path.join(__dirname, '..', 'assets', 'icon.png');
const TRAY_ICON_PATH = path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
// Messenger flashes "… messaged you" between counted titles, so a plain title
// clears the unread count only after it has stayed this long.
const UNREAD_CLEAR_DELAY = 3000;
// How long to wait for the site's own notification before the app sends one.
const ALERT_DELAY = 2500;
// Popups and links leaving the site need a real click or key press this recently, so a
// script or an embedded frame (an ad, a link preview) can't open them on its own.
const USER_INPUT_WINDOW = 2000;
const USER_INPUT = new Set(['mouseDown', 'mouseUp', 'rawKeyDown', 'keyDown', 'char', 'touchStart', 'touchEnd', 'gestureTap']);
// Window frame colors; they match the header background in styles.css for each theme.
// background is the frame's base; the open app's own color tints it by tint. card is behind the site.
const THEMES = { light: { background: '#f1f3f5', card: '#ffffff', tint: 0.05, symbols: '#26352e' }, dark: { background: '#0e1012', card: '#15181b', tint: 0.07, symbols: '#e6efe9' } };
// The open site sits in a card with rounded corners, inset from the window's sides.
const CARD_INSET = 10;
const CARD_RADIUS = 14;
// The Browser tab's history panel takes this much of the card (history.css).
const HISTORY_WIDTH = 320;
// The tooltip's own see-through page lies over the top of the site, from just under the tabs.
const TIP_TOP = 80;
const TIP_HEIGHT = 60;
// Time for a tooltip to fade out before its page is hidden, so the next one starts clean.
const TIP_FADE = 150;
// Slim scrollbars without arrow buttons: the card's rounded corners squeeze the arrows. A user
// style sheet, so a site that styles its own scrollbars keeps them.
const SCROLLBARS = '::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-button{display:none}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}::-webkit-scrollbar-track{margin:12px 0}::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:99px;background:rgba(128,128,128,.5) padding-box}';
// Assistant reads run in their own isolated world, out of reach of the sites' scripts.
const AI_WORLD = 1001;
// Time for a site to show a chat after it was opened, before reading it; for
// WhatsApp's search to list results; for a sent message to leave the message box; for a
// tab that isn't on screen to draw before a read.
const OPEN_SETTLE = 1500;
const SEARCH_SETTLE = 1200;
const SEND_SETTLE = 800;
const READ_DRAW = 300;
const DRAW_PATIENCE = 5000;
// Chromium's color preference belongs to sites. The shell, including its
// native window buttons, uses the active frame's own palette.
let activeTheme;
let themeTimer;
let systemMode;
let readSystemMode;
const needsSystemMode = () => activeTheme.mode === 'system' && activeTheme.siteSource !== 'system';
const siteColors = () => nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
function frameMode() {
  if (activeTheme.mode !== 'system') return activeTheme.mode;
  return activeTheme.siteSource === 'system' ? siteColors() : systemMode;
}
// Classic frames take a faint tint of the open app's color.
function frameColor() {
  if (activeTheme.frame) return activeTheme.frame;
  const { background, tint } = THEMES[frameMode()];
  const brand = ACCOUNTS.find((account) => account.id === activeId)?.brand;
  if (!brand) return background;
  const channel = (hex, at) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5].map((at) => Math.round(channel(background, at) * (1 - tint) + channel(brand, at) * tint).toString(16).padStart(2, '0')).join('')}`;
}

// On a Mac the Keychain key that encrypts the saved logins is named after the app, and the
// profile sits in a folder of the same name, so a Mac keeps WhatsApp Duo's name for both.
// People see Relay either way: the Dock, menus and windows use the bundle's name.
app.setName(IS_MAC ? 'WhatsApp Duo' : 'Relay');
// Infostealers start a logged-in Electron app with a debugging port to read its pages and
// cookies. The installed app refuses to start at all when asked to open one.
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe'].some((name) => app.commandLine.hasSwitch(name))) {
  app.exit(1);
  return;
}
try {
  const profileRoot = selectProfile(app);
  fs.mkdirSync(profileRoot, { recursive: true, mode: 0o700 });
  app.setPath('userData', profileRoot);
  app.setPath('sessionData', profileRoot);
} catch (error) {
  dialog.showErrorBox('Relay could not open your profile', error.message);
  app.exit(1);
  return;
}

let win;
let tipView;
let tipTimer;
let finishModeMenu;
let tipReady;
let docks;
let ownDocks = new Map(); // By app: each has a Chrome of Relay's own (policy.cjs, driven).
const finishDocks = () => Promise.all([docks?.finish(), ...[...ownDocks.values()].map((own) => own.finish())]);
let dockInFront;
let tray;
let activeId = 'personal';
// The workspace remembers the user's tab. Focus may temporarily display
// a different one, or no tab at all, without changing that preference.
let mode = 'normal';
let settings = {};
let workspace;
let savingTimer;
let transientStatus = '';
let editing = false;
// The Browser tab's history for the person using Relay; null while locked.
let browserHistory = null;
let historyOpen = false;
let settingsPage = 'apps';
let statusTimer;
const accounts = new Map();
const configuredSessions = new WeakSet();
const sessionPersistence = createSessionPersistence();
let aiBridge;
let connectingAI;
let updates;
let exitFlushPromise;
let exitFlushed = false;
let quitPending = false;
let quitting = false;
// Windows starts the app with --hidden at sign-in; it waits in the tray. A Mac opened at
// login waits in the Dock instead (set once the app is ready).
let launchHidden = process.argv.includes('--hidden');
let pendingMaximize = false;
let people;
let idleTimer;
let draining = Promise.resolve();
let sessionEpoch = 0;
let preferredPerson;
let restoreSiteFocus = false;
const prompts = createPrompts(() => {
  if (!win || win.isDestroyed() || quitting || people.locked) return;
  if (prompts.current) {
    closeModeMenu();
    const account = accounts.get(activeId);
    restoreSiteFocus ||= !editing && (account?.view?.webContents.isFocused() || !!dockInFront);
    showTip(null);
    tipView?.setVisible(false);
    win.webContents.focus();
  }
  layoutViews();
  publish();
  if (!prompts.current) {
    if (restoreSiteFocus && !editing && win.isFocused()) focusSite();
    restoreSiteFocus = false;
  }
});

function ask(content) {
  if (quitting || !win || win.isDestroyed() || people.locked) return Promise.resolve(false);
  return prompts.ask(content);
}

function readSettings() {
  try { settings = people.locked ? {} : JSON.parse(fs.readFileSync(path.join(people.folder, 'settings.json'), 'utf8')); }
  catch { settings = {}; }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) settings = {};
  settings.aiAccess = ai.preferences(settings, aiProfile());
  settings.themeSchedule = themes.readSchedule(settings.themeSchedule) ?? themes.defaultSchedule();
  if (!themes.validSiteMode(settings.siteMode)) settings.siteMode = 'follow';
  settings.themeMotion = settings.themeMotion !== false;
  settings.memorySaver = settings.memorySaver === true;
  if (!settings.zoom || typeof settings.zoom !== 'object' || Array.isArray(settings.zoom)) settings.zoom = {};
  workspaces.initialize(settings, themes.validTheme);
  workspace = workspaces.current(settings);
  activeId = workspace.activeId;
}

function rememberZoom(account) {
  const contents = account.view?.webContents;
  if (contents && !contents.isDestroyed()) settings.zoom[account.id] = contents.getZoomFactor();
}

function saveSettings() {
  if (!win || win.isDestroyed() || people.locked) return;
  browserHistory?.flush();
  settings.bounds = win.getNormalBounds();
  settings.maximized = pendingMaximize || win.isMaximized();
  // An unopened tab still needs its saved zoom on its first visit.
  for (const account of accounts.values()) rememberZoom(account);
  try {
    fs.mkdirSync(people.folder, { recursive: true, mode: 0o700 });
    const target = path.join(people.folder, 'settings.json');
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(settings, null, 2));
    fs.renameSync(`${target}.tmp`, target);
  } catch (error) { console.error('Could not save window settings:', error.message); }
}

function queueSave() {
  clearTimeout(savingTimer);
  savingTimer = setTimeout(saveSettings, 350);
}

function flushBeforeExit() {
  if (!exitFlushPromise) {
    clearTimeout(savingTimer);
    saveSettings();
    exitFlushPromise = Promise.all([draining, sessionPersistence.flush(), finishDocks()]).then(() => { exitFlushed = true; });
  }
  return exitFlushPromise;
}

// Membership controls the bar and alerts. Switching never unloads a page.
const isRemoved = id => workspace.removed.includes(id);
const enabledOrder = () => appBar.tabOrder(workspace);
const hiddenByFocus = id => mode === 'focus' && appBar.categoryOf(id) === 'Entertainment';
const silencedByMode = id => mode === 'dnd' ||
  (mode === 'focus' && ['Communication', 'Entertainment'].includes(appBar.categoryOf(id)));
const onVisibleBar = id => !isRemoved(id) && !hiddenByFocus(id);
const canNotify = id => !people.locked && workspaces.allowsNotifications(workspace, id) && !silencedByMode(id);

function syncNotifications() {
  for (const account of accounts.values()) {
    if (canNotify(account.id) || !account.view) continue;
    cancelAlerts(account);
    account.nativeShownAt = 0;
    account.view.webContents.send('duo:cancel-notifications');
  }
}

function setNotifications(enabled, id) {
  if (typeof enabled !== 'boolean') return;
  if (id === undefined) workspace.notifications = enabled;
  else {
    if (!accounts.has(id) || isRemoved(id)) return;
    workspace.mutedApps = workspace.mutedApps.filter(app => app !== id);
    if (!enabled) workspace.mutedApps.push(id);
  }
  syncNotifications();
  publish();
  queueSave();
}

function switchWorkspace(id) {
  if (!workspaces.isWorkspace(id) || id === settings.activeWorkspace) return;
  closeModeMenu();
  settings.activeWorkspace = id;
  workspace = workspaces.current(settings);
  transientStatus = '';
  refreshBar({ switched: true });
  queueSave();
}

function tabOrder() {
  return enabledOrder().filter(id => !hiddenByFocus(id));
}

// The tabs that show a site in this window; an external app only opens its own window.
const siteOrder = () => appBar.siteOrder(workspace).filter((id) => !hiddenByFocus(id));

function orderedAccounts() {
  return tabOrder().map((id) => accounts.get(id)).filter(Boolean);
}

function reorderTabs(ids) {
  appBar.reorder(workspace, ids, hiddenByFocus);
  setApplicationMenu();
  publish();
  queueSave();
}

function setGroupApps(enabled) {
  if (typeof enabled !== 'boolean' || enabled === workspace.groupApps) return;
  workspace.groupApps = enabled;
  setApplicationMenu();
  publish();
  queueSave();
}

function setMemorySaver(enabled) {
  if (typeof enabled !== 'boolean' || settings.memorySaver === enabled) return;
  settings.memorySaver = enabled;
  // Enabling this never closes a draft. Restoring normal startup also
  // restarts chat and mail alerts for the current workspace immediately.
  if (!enabled) {
    for (const account of orderedAccounts()) if (shouldLoad(account)) wake(account);
  }
  publish();
  queueSave();
}

// Workspaces share pages. Include hidden apps, but leave Chrome and the
// user's selected tab alone. Only an explicit confirmation discards pages.
const backgroundApps = () => [...accounts.values()].filter(account => account.view && account.id !== activeId);

async function sleepBackgroundApps() {
  if (!settings.memorySaver || !editing || settingsPage !== 'apps') return;
  const targets = backgroundApps();
  if (!targets.length) return;
  const confirmed = await ask({
    kind: 'sleep', title: 'Put background apps to sleep?',
    detail: `This closes ${targets.map(app => app.title).join(', ')} across all workspaces. Calls and playback will stop and unsaved drafts may be lost. You’ll stay signed in. Open each app to resume alerts and badges.`,
    accept: 'Put to sleep'
  });
  if (!confirmed || !settings.memorySaver || people.locked || quitting) return;
  for (const account of targets) {
    if (accounts.get(account.id) === account && account.id !== activeId) sleep(account);
  }
  void sessionPersistence.flush();
  layoutViews();
  publish();
  queueSave();
}

function moveActiveTab(step) {
  const order = tabOrder();
  const from = order.indexOf(activeId);
  const to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return;
  [order[from], order[to]] = [order[to], order[from]];
  reorderTabs(order);
}

// Reconcile the current selection with the visible bar without waking hidden
// apps, writing the filter to settings or closing an open Settings page.
function refreshBar({ switched = false, updatedApp } = {}) {
  const visible = siteOrder();
  const next = visible.includes(workspace.activeId) ? workspace.activeId
    : !switched && visible.includes(activeId) ? activeId
    : visible.find(id => appBar.categoryOf(id) === 'Work') ?? visible[0] ?? null;
  const changed = activeId !== next;
  // Load events may publish immediately, so settle the selection first.
  activeId = next;
  if (switched) refreshTheme(true);
  syncNotifications();
  for (const account of accounts.values()) {
    const contents = account.view?.webContents;
    if (!onVisibleBar(account.id)) {
      // A workspace switch during Focus must not accidentally restore audio.
      if (contents) {
        account.mutedBeforeFilter ??= contents.isAudioMuted();
        contents.setAudioMuted(true);
      }
      // Keep Default's explicit stop action. Filters never discard a page, except YouTube's,
      // Fandango's and Reddit's: Chrome's sound can't be muted from here.
      if ((account.docked && appBar.categoryOf(account.id) === 'Entertainment') || (account === updatedApp && isRemoved(account.id) && settings.activeWorkspace === 'default')) sleep(account);
    } else {
      if (contents && account.mutedBeforeFilter !== undefined) {
        contents.setAudioMuted(account.mutedBeforeFilter);
        delete account.mutedBeforeFilter;
      }
      if (shouldLoad(account)) wake(account);
    }
  }
  setApplicationMenu();
  layoutViews();
  if (changed && !switched) applyTheme();
  publish();
  if (changed) markSeen();
  if (switched && !editing) focusSite();
}

function setMode(next) {
  if (!['normal', 'dnd', 'focus'].includes(next) || next === mode || people.locked) return;
  const filterChanged = mode === 'focus' || next === 'focus';
  mode = next;
  // DND only affects notification delivery. Leave playback, saved switches
  // and the current tab alone unless we enter or leave Focus.
  if (filterChanged) refreshBar();
  else {
    syncNotifications();
    publish();
  }
}

// Restore an app in its group, or at the end of a custom bar. The last site that shows in this
// window can't be taken off.
function setOnBar(id, onBar) {
  const account = accounts.get(id);
  if (!account || typeof onBar !== 'boolean' || onBar === !isRemoved(id)) return;
  const order = enabledOrder();
  const sites = appBar.siteOrder(workspace);
  if (!onBar && sites.length === 1 && sites[0] === id) return;
  if (onBar) {
    workspace.removed = workspace.removed.filter((removed) => removed !== id);
    if (!workspace.groupApps) workspace.order = [...order, id];
  } else {
    if (id === workspace.activeId) {
      const visible = siteOrder();
      const choices = visible.includes(id) && visible.length > 1 ? visible : sites;
      const index = choices.indexOf(id);
      workspace.activeId = choices[index + 1] || choices[index - 1];
    }
    workspace.removed.push(id);
  }
  refreshBar({ updatedApp: account });
  queueSave();
}

// Settings pages share the card. Keep the active site loaded behind them.
function setEditing(next, page = settingsPage) {
  if (people.locked || typeof next !== 'boolean' || !['apps', 'themes', 'notifications', 'sessions', 'ai'].includes(page)) return;
  if (editing === next && (!next || page === settingsPage)) return;
  editing = next;
  settingsPage = page;
  layoutViews();
  if (!editing) revealSite(0);
  publish();
  if (editing) win.webContents.focus();
  else focusSite();
}

function getState() {
  const account = accounts.get(activeId);
  return {
    browse: !editing && account?.browse ? {
      back: canBrowse(account, -1), forward: canBrowse(account, 1),
      // The Browser tab's address field shows the page's address, with its history beside it.
      ...(account.anySite ? { address: (account.driven ? account.at.url : account.view?.webContents.getURL()) || '', apart: !!account.apart, history: { open: historyOpen, revision: browserHistory?.revision ?? 0 } } : {})
    } : null,
    appVersion,
    prompt: prompts.current,
    update: updates?.state,
    sessions: people.options(),
    ai: {
      mode: settings.aiAccess.mode, apps: settings.aiAccess.apps, available: ai.apps,
      status: aiBridge?.status || 'off',
      setup: editing && settingsPage === 'ai' ? aiSetup() : undefined
    },
    activeId,
    mode,
    focusMode: mode === 'focus',
    editing,
    settingsPage,
    activeWorkspace: settings.activeWorkspace,
    notifications: workspace.notifications,
    theme: workspace.theme,
    activeTheme: activeTheme.id,
    frameMode: frameMode(),
    themeSchedule: settings.themeSchedule,
    activeSlot: activeTheme.slot,
    siteMode: settings.siteMode,
    themeMotion: settings.themeMotion,
    fullScreenVideo: !!accounts.get(activeId)?.fullScreen,
    zoom: zoomPercent(),
    groupApps: workspace.groupApps,
    memorySaver: settings.memorySaver,
    backgroundApps: settings.memorySaver && editing && settingsPage === 'apps' ? backgroundApps().length : 0,
    apps: appBar.apps.map(app => ({ ...app, onBar: !isRemoved(app.id), notifications: !workspace.mutedApps.includes(app.id) })),
    frame: frameColor(),
    status: transientStatus,
    accounts: orderedAccounts().map(({ id, label, title, kind, media, lazy, mail, badgeDot, external, docked, asleep, loading, ready, error, unread }) => ({ id, label, title, kind, media: !!media, lazy: !!lazy, mail: !!mail, badgeDot: !!badgeDot, external: !!external, docked: !!docked, asleep, loading, ready, error, unread }))
  };
}

function publish() {
  if (!win || win.isDestroyed() || people.locked) return;
  win.webContents.send('duo:state', getState());
  const total = orderedAccounts().reduce((sum, account) => sum + account.unread, 0);
  const title = mode === 'focus' ? 'Relay · Focus' : mode === 'dnd' ? 'Relay · Do Not Disturb' : 'Relay';
  const label = accounts.get(activeId)?.label;
  win.setTitle(`${total ? `(${total}) ` : ''}${title}${label ? ' — ' + label : ''}`);
  tray?.setToolTip(`${title}${total ? ` · ${total} unread` : ''}`);
  if (process.platform === 'darwin') app.dock?.setBadge(total ? String(total) : '');
}

function setStatus(message) {
  if (people.locked) return;
  transientStatus = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { transientStatus = ''; publish(); }, 7000);
  publish();
}

// Only user edits change saved preferences. A clock tick never overwrites
// the manual theme, even if settings are saved while a schedule is running.
function refreshTheme(preferencesChanged = false) {
  clearTimeout(themeTimer);
  const now = new Date();
  const next = themes.resolveTheme({
    theme: workspace.theme, themeSchedule: settings.themeSchedule, siteMode: settings.siteMode
  }, now);
  if (settings.themeSchedule.enabled) {
    // Re-read wall time at minute boundaries. This also handles DST, time
    // zone changes and delayed timers without replaying missed transitions.
    themeTimer = setTimeout(() => refreshTheme(), 60000 - now.getSeconds() * 1000 - now.getMilliseconds());
  }
  if (!preferencesChanged && next.slot === activeTheme?.slot) return;
  const enteringSystem = activeTheme?.mode !== 'system' && next.mode === 'system';
  activeTheme = next;
  if (nativeTheme.themeSource === 'system' || !systemMode) systemMode = siteColors();
  else if (enteringSystem) readSystemMode?.();
  if (nativeTheme.themeSource !== next.siteSource) nativeTheme.themeSource = next.siteSource;
  applyTheme();
  publish();
}

function setTheme(id) {
  if (!themes.validTheme(id) || id === workspace.theme) return;
  workspace.theme = id;
  refreshTheme(true);
  queueSave();
}

function setThemeSchedule(value) {
  const schedule = themes.readSchedule(value);
  if (!schedule) return;
  settings.themeSchedule = schedule;
  refreshTheme(true);
  queueSave();
}

function setSiteMode(mode) {
  if (!themes.validSiteMode(mode) || mode === settings.siteMode) return;
  settings.siteMode = mode;
  refreshTheme(true);
  queueSave();
}

function setThemeMotion(enabled) {
  if (typeof enabled !== 'boolean' || enabled === settings.themeMotion) return;
  settings.themeMotion = enabled;
  publish();
  queueSave();
}

// Repaint the frame when the theme, system colors or active tab changes.
function applyTheme() {
  if (!win || win.isDestroyed()) return;
  const { symbols } = THEMES[frameMode()];
  const { card } = THEMES[siteColors()];
  const frame = frameColor();
  win.setBackgroundColor(frame);
  // macOS draws its own traffic lights and has no title bar overlay to repaint.
  if (!IS_MAC) win.setTitleBarOverlay({ color: frame, symbolColor: symbols, height: 40 });
  for (const account of accounts.values()) account.view?.setBackgroundColor(card);
}

function cardBounds() {
  const [width, height] = win.getContentSize();
  return { x: CARD_INSET, y: HEADER_HEIGHT, width: Math.max(0, width - CARD_INSET * 2), height: Math.max(0, height - HEADER_HEIGHT - FOOTER_HEIGHT) };
}

function layoutViews() {
  if (!win || win.isDestroyed() || people.locked) return;
  // Native web views and docked Chrome sit above the shell's HTML top layer.
  const showSites = !editing && !prompts.current;
  const [width, height] = win.getContentSize();
  const card = cardBounds();
  const cardOf = (account) => (account.anySite && historyOpen ? { ...card, width: Math.max(0, card.width - HISTORY_WIDTH) } : card);
  for (const account of accounts.values()) {
    if (!account.view) continue;
    // A page left full screen in a tab the user switched away from keeps the window full screen.
    if (account.fullScreen && account.id !== activeId) {
      account.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(() => {});
    }
    // A site showing something full screen (a Twitch stream) gets the whole window.
    account.view.setBounds(account.fullScreen ? { x: 0, y: 0, width, height } : cardOf(account));
    account.view.setVisible(showSites && (account.id === activeId || (account.drawing && onVisibleBar(account.id))) && account.ready && !account.error);
  }
  const shown = accounts.get(activeId);
  const dock = shown && !shown.asleep && !shown.error && showSites && win.isVisible() ? shown.dock : null;
  // First, so a site being hidden can hand it the keyboard.
  dock?.show(cardOf(shown));
  for (const account of accounts.values()) if (account.dock !== dock) account.dock?.hide();
}

// Keyboard focus to the open site.
function focusSite() {
  if (prompts.current || finishModeMenu) return;
  const account = accounts.get(activeId);
  if (!account?.ready) return;
  if (account.docked) account.dock.focus();
  else account.view.webContents.focus();
}

// Sites are native views above the shell. Move only the incoming view, keeping
// the page at its normal size and inside the frame throughout the animation.
function revealSite(direction) {
  const account = accounts.get(activeId);
  if (!account?.view?.getVisible() || account.fullScreen || !settings.themeMotion ||
      [...accounts.values()].some(other => other.drawing) ||
      systemPreferences.getAnimationSettings().prefersReducedMotion) return;
  const bounds = account.view.getBounds();
  const x = bounds.x + direction * 7;
  const y = bounds.y + (direction ? 0 : 6);
  account.view.setBounds({ ...bounds, x, y });
  account.view.setBounds(bounds, { animate: { duration: 160, easing: 'ease-out' } });
}

function createTipView() {
  tipView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
  tipView.setBackgroundColor('#00000000');
  tipView.setVisible(false);
  tipView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  tipView.webContents.on('will-navigate', (event) => event.preventDefault());
  win.contentView.addChildView(tipView);
  tipView.webContents.on('render-process-gone', () => closeModeMenu());
  return tipView.webContents.loadURL(TIP_URL);
}

// The toolbar's own page is underneath the active site. Use the existing
// transparent tooltip view so a menu can float over it without hiding media.
async function openModeMenu(x) {
  if (finishModeMenu || x === null) return closeModeMenu();
  if (!Number.isFinite(x) || prompts.current || !tipView || tipView.webContents.isDestroyed()) return;
  const view = tipView;
  await tipReady;
  if (view !== tipView || people.locked || prompts.current || finishModeMenu ||
      view.webContents.isDestroyed() || view.webContents.getURL() !== TIP_URL) return;
  const [width, height] = win.getContentSize();
  clearTimeout(tipTimer);
  const { promise, resolve } = Promise.withResolvers();
  finishModeMenu = resolve;
  tipView.setBounds({ x: 0, y: TIP_TOP, width, height: height - TIP_TOP });
  tipView.setVisible(true);
  tipView.webContents.focus();
  tipView.webContents.send('duo:mode-menu', { x, mode, width, theme: activeTheme.id, scheme: frameMode(), motion: settings.themeMotion });
  return promise;
}

function closeModeMenu(focus) {
  if (!finishModeMenu) return;
  const resolve = finishModeMenu;
  finishModeMenu = null;
  if (tipView?.webContents && !tipView.webContents.isDestroyed()) {
    if (!tipView.webContents.isCrashed()) tipView.webContents.send('duo:mode-menu', null);
    tipView.setVisible(false);
  }
  for (const { dock } of accounts.values()) dock?.cut(null);
  if (focus && win && !win.isDestroyed()) win.webContents.focus();
  resolve(focus);
}

function showTip(tip) {
  if (finishModeMenu || (tip && prompts.current)) return;
  clearTimeout(tipTimer);
  if (!tipView || tipView.webContents.isDestroyed()) return;
  tipView.webContents.send('duo:tip', tip);
  if (!tip) for (const { dock } of accounts.values()) dock?.cut(null);
  if (tip) {
    tipView.setBounds({ x: 0, y: TIP_TOP, width: win.getContentSize()[0], height: TIP_HEIGHT });
    tipView.setVisible(true);
  } else tipTimer = setTimeout(() => tipView?.setVisible(false), TIP_FADE);
}

function isViewing(account) {
  return !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused() && !editing && !prompts.current && activeId === account.id;
}

// The user is looking at this tab, so its unread messages need no notification.
function markSeen() {
  const account = accounts.get(activeId);
  if (!account || !isViewing(account)) return;
  cancelAlerts(account);
}

function cancelAlerts(account) {
  // Advance only the alert baseline. Leave the site's unread badge intact.
  account.seen = account.unread;
  clearTimeout(account.alertTimer);
  account.alertTimer = null;
  account.alert?.close();
}

async function openExternalApp({ url, title }) {
  setStatus(`Opening ${title}…`);
  const opened = await openInChrome(url, title).catch(() => false);
  if (!opened) openExternal(url);
  setStatus(opened ? `${title} is open in Chrome.` : `${title} is open in your browser.`);
}

function switchAccount(id) {
  if (people.locked || prompts.current) return;
  closeModeMenu();
  const order = tabOrder();
  if (!order.includes(id)) return;
  if (accounts.get(id).external) {
    openExternalApp(accounts.get(id));
    return;
  }
  const direction = Math.sign(order.indexOf(id) - order.indexOf(activeId));
  const fromSettings = editing;
  if (accounts.get(activeId) && activeId !== id) accounts.get(activeId).leftAt = Date.now();
  workspace.activeId = activeId = id;
  const next = accounts.get(id);
  wake(next);
  if (next.apart && next.ready && !next.dock.others && next.leftAt && Date.now() - next.leftAt > APART_REST) void openDock(next, { again: true, url: afterSignIn(next) });
  next.leftAt = 0;
  editing = false;
  layoutViews();
  if (direction || fromSettings) revealSite(direction);
  applyTheme();
  publish();
  queueSave();
  focusSite();
  markSeen();
}

// A sleeping tab is just metadata. Even about:blank costs a renderer in each
// isolated partition. Chrome tabs never need an Electron page.
function registerAccount(definition) {
  const account = {
    ...definition, definition, asleep: true, loading: false, ready: false,
    error: '', unread: 0, seen: 0, nativeShownAt: 0
  };
  accounts.set(account.id, account);
  if (account.driven) {
    let own = ownDocks.get(account.id);
    if (!own) {
      own = createDocks({ win, radius: CARD_RADIUS, folder: path.join(people.folder, `chrome-${account.id}`), line: true,
        preferences: account.anySite ? BROWSER_PREFERENCES : undefined,
        extra: app.isPackaged ? [] : JSON.parse(process.env.DUO_TEST_CHROME || '[]') });
      own.onWindow((url) => chromeOpened(accounts.get(definition.id), url));
      if (account.anySite) {
        own.onMove((url) => chromeMoved(accounts.get(definition.id), url));
        own.onSaved((name, done) => setStatus(done ? `${account.label}: saved ${name}` : `${account.label}: ${name} wasn’t saved.`));
      }
      ownDocks.set(account.id, own);
    }
    account.at = nowhere();
    account.dock = own.add(account.id, account.url, (change) => dockChanged(account, change));
    account.chrome = createChromePage({ line: own.ask, main: own.main, isSite: (url) => isAccountURL(definition, url), imageFrom: (data) => nativeImage.createFromBuffer(data) });
  } else if (account.docked) {
    // Starting the helper also closes Relay's leftover Chrome windows after
    // a crash, even when this session starts on a different app.
    docks ??= createDocks({ win, radius: CARD_RADIUS, ...(app.isPackaged && !people.enabled ? {} : { folder: path.join(people.folder, 'chrome') }) });
    account.dock = docks.add(account.id, account.url, (change) => dockChanged(account, change));
  }
}

const shouldLoad = account => account.id === activeId ||
  (!settings.memorySaver && !account.lazy && !account.docked && !account.external);

function wake(account) {
  if (!account.asleep || account.external) return;
  // Chrome would open over whatever is on screen; wait until this window is.
  if (account.docked && !win.isVisible()) return;
  account.asleep = false;
  account.loading = true;
  if (account.docked) openDock(account);
  else createAccountView(account);
}

function closeView(account) {
  if (!account.view) return;
  account.view.setVisible(false);
  win.contentView.removeChildView(account.view);
  account.view.webContents.close();
}

function sleep(account) {
  if (account.docked) {
    Object.assign(account, { asleep: true, ready: false, loading: false, error: '' });
    account.dock?.close();
    return;
  }
  if (!account.view) return;
  account.asleep = true;
  cancelAlerts(account);
  clearTimeout(account.clearTimer);
  rememberZoom(account);
  // Replace the record before closing. Late load failures and AI operations
  // from this view must never affect its replacement.
  registerAccount(account.definition);
  closeView(account);
}

// Sites in the Browser tab get no camera, microphone, location or notifications, and can't reach
// programs on this computer. Chrome asks where to save each file. Relay keeps the tab's history
// (browser-history.cjs), so Chrome doesn't.
const BROWSER_PREFERENCES = {
  profile: { default_content_setting_values: { media_stream_camera: 2, media_stream_mic: 2, geolocation: 2, notifications: 2, loopback_network: 2 } },
  download: { prompt_for_download: true },
  history: { saving_disabled: true }
};

// The Browser tab opens where it was left, but not on a sign-in page.
function startOf(account) {
  const last = account.anySite ? browserHistory?.last : '';
  return last && isAccountURL(account, last) && !isSignInURL(last) ? last : account.url;
}

// A window that a site in Relay's own Chrome opened. True when Relay takes its address over and the
// window goes: a sign-in, a page for the Browser tab, or a link for the user's browser. An empty one
// (Ctrl+T) means the user wants to go somewhere: the Browser tab's address field is for that.
function chromeOpened(account, url) {
  if (!account) return false;
  if (url.startsWith('chrome:')) {
    if (account.anySite && account.id === activeId && !editing) focusAddress();
    return !!account.anySite;
  }
  if (isSignInURL(url)) void signInApart(account, url);
  else if (account.anySite) { if (isAccountURL(account, url)) void account.chrome.open(url).catch(() => {}); }
  else if (isAccountURL(account, url)) return false;
  else openExternal(url);
  return true;
}

// Where a tab in Relay's own Chrome is: the address to show, and the last one Chrome told us about.
const nowhere = (url = '') => ({ url, heard: '', back: false, forward: false });

// The Browser tab's Chrome went to another address.
function chromeMoved(account, url) {
  if (!account || account.asleep || account.apart || account.at.heard === url) return;
  Object.assign(account.at, { url, heard: url });
  if (!isSignInURL(url)) Object.assign(account, { site: url, declined: false });
  browserHistory?.visit(url);
  publish();
  void readPlace(account, url);
  // A user who is signed in only passes through Google's pages.
  if (isSignInPage(url)) setTimeout(() => { if (account.at.url === url && !account.declined) void signInApart(account, url); }, SIGN_IN_STAY);
}
const SIGN_IN_STAY = 1200;

// Chrome doesn't say when a page's title or the way back and forward change, and a title can come late.
async function readPlace(account, url) {
  for (const rest of [100, 900, 3000]) {
    await wait(rest);
    const place = account.at.url === url && await account.chrome.place().catch(() => null);
    if (!place || account.at.url !== url || accounts.get(account.id) !== account) return;
    Object.assign(account.at, { back: place.back, forward: place.forward });
    browserHistory?.title(place.url, place.title);
    publish();
  }
}

// Google refuses to sign in to a Chrome that a program is connected to, which is how an assistant
// reaches this one. So the user signs in with it disconnected (`apart`). It connects again when an
// assistant needs it, or when the user comes back to the tab a while after leaving it. In the Browser
// tab the user says when they are done, or goes to another address: nothing else tells Relay.
const APART_REST = 5 * 60000;
const rested = (account) => !!account.leftAt && Date.now() - account.leftAt > APART_REST;
const afterSignIn = (account) => (account.anySite ? account.back : account.url);
async function signInApart(account, page) {
  if (!account || accounts.get(account.id) !== account || account.apart || account.asking) return;
  account.asking = true;
  try {
    const { start, back } = account.anySite ? signInPlan(page, account.site || account.url) : { start: await account.chrome.url().catch(() => account.url) };
    const reopen = await ask({
      kind: 'sign-in', title: `Reopen ${account.title} to sign in?`, accept: `Reopen ${account.title}`,
      detail: `Google and Apple can refuse a sign-in while ${account.title} is connected for AI assistants. Relay reopens it without that connection. Then ${account.anySite ? 'sign in, and select Done signing in below the page' : 'choose how to sign in again'}.\n\nAnything you’re writing there is lost.${account.anySite ? '' : ' It reconnects by itself when an assistant needs it.'}`
    });
    account.declined = !reopen;
    if (!reopen || accounts.get(account.id) !== account || !account.ready) return;
    account.back = back;
    // From here on the user has a while to come and sign in, whichever tab they are on.
    if (account.id !== activeId) account.leftAt = Date.now();
    await openDock(account, { again: true, url: start, apart: true });
  } finally { account.asking = false; }
}

// The Browser tab's Done signing in.
function doneSigningIn() {
  const account = accounts.get(activeId);
  if (account?.anySite && account.apart && account.ready && !editing) return openDock(account, { again: true, url: afterSignIn(account) });
}

// `again` starts Chrome over at `url`, apart or connected.
async function openDock(account, { url = startOf(account), again = false, apart = false } = {}) {
  account.error = '';
  account.apart = apart;
  if (account.driven) account.at = nowhere(apart ? '' : url);
  if (again) {
    account.chrome.leave();
    Object.assign(account, { ready: false, loading: true });
  }
  layoutViews();
  publish();
  const opened = await (again ? account.dock.reopen(cardBounds(), { url, apart }) : account.dock.open(cardBounds(), url)).catch((error) => { console.error(error); return false; });
  if (!win || win.isDestroyed() || accounts.get(account.id) !== account) return;
  if (account.asleep) {
    // Taken off the bar while Chrome was starting.
    account.dock.close();
    return;
  }
  account.loading = false;
  account.ready = opened;
  if (!opened) {
    account.asleep = true;
    account.error = `${account.title} needs Google Chrome on this PC, and it didn’t open. Install or update Chrome, then try again.`;
  }
  layoutViews();
  publish();
  if (opened && account.id === activeId && !editing) focusSite();
  const { next } = account;
  account.next = '';
  if (opened && next) void goInChrome(account, next);
}

function dockChanged(account, change) {
  if (accounts.get(account.id) !== account) return;
  if (change === 'closed' && !account.asleep) {
    Object.assign(account, { asleep: true, ready: false, loading: false, apart: false, error: `${account.title} was closed. Open it again to carry on.` });
    if (account.driven) account.at = nowhere();
    layoutViews();
  }
  // Going from one to the other, the new one can report its focus before the old one's blur.
  if (change === 'focus') { dockInFront = account.id; closeModeMenu(); }
  else if (change === 'blur' && dockInFront === account.id) dockInFront = null;
  if (change === 'focus' || change === 'blur') setDockShortcuts(!!dockInFront);
  if (change === 'called') showAccount(account.id);
  account.fullScreen = account.dock.fullScreen;
  publish();
}

// Chrome gets the key presses while the user is in its window, so Relay asks Windows for its own.
function setDockShortcuts(on) {
  const lockKey = 'Ctrl+Shift+L';
  if (!on) globalShortcut.unregister(lockKey);
  else if (people.enabled && !globalShortcut.isRegistered(lockKey)) globalShortcut.register(lockKey, lockRelay);
  const shortcuts = { 'Ctrl+Tab': () => nextAccountId(1), 'Ctrl+Shift+Tab': () => nextAccountId(-1) };
  for (let number = 1; number <= 9; number += 1) shortcuts[`Ctrl+${number}`] = () => tabOrder()[number - 1];
  for (const [keys, target] of Object.entries(shortcuts)) {
    if (!on) globalShortcut.unregister(keys);
    else if (!globalShortcut.isRegistered(keys)) globalShortcut.register(keys, () => switchAccount(target()));
  }
  // The Browser tab's own keys: its address field and its history are Relay's, not Chrome's.
  const inBrowser = on && accounts.get(dockInFront)?.anySite;
  for (const [keys, act] of Object.entries({ 'Ctrl+L': focusAddress, 'Ctrl+H': () => void historyAction('toggle') })) {
    if (!inBrowser) globalShortcut.unregister(keys);
    else if (!globalShortcut.isRegistered(keys)) globalShortcut.register(keys, act);
  }
}

function focusAddress() {
  win.focus();
  win.webContents.focus();
  win.webContents.send('duo:focus-address');
}

function nextAccountId(step) {
  const order = siteOrder();
  if (!order.length) return null;
  const index = order.indexOf(activeId);
  return order[(index + step + order.length) % order.length];
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (pendingMaximize) {
    pendingMaximize = false;
    win.maximize();
  }
  win.show();
  win.focus();
}

function showAccount(id) {
  if (people.locked) return showWindow();
  if (!tabOrder().includes(id)) return;
  if (!accounts.get(id).external) showWindow();
  switchAccount(id);
}

function hideToTray() {
  // Hiding a full-screen Mac window leaves a black screen; leave full screen first.
  if (IS_MAC && win.isFullScreen()) {
    win.once('leave-full-screen', () => hideToTray());
    win.setFullScreen(false);
    return;
  }
  win.hide();
  if (people.minimize) lockRelay();
  if (people.locked) return;
  clearTimeout(savingTimer);
  saveSettings();
  void sessionPersistence.flush();
  if (tray && !IS_MAC && !settings.trayHintShown) {
    settings.trayHintShown = true;
    saveSettings();
    tray.displayBalloon({
      iconType: 'info', title: 'Relay is still running',
      content: 'To reopen Relay, click this icon. To quit, right-click it and choose Quit.'
    });
  }
}

function setUnread(account, count) {
  if (account.asleep || accounts.get(account.id) !== account) return;
  account.unread = count;
  account.seen = Math.min(account.seen, count);
  if (!canNotify(account.id) || isViewing(account)) account.seen = count;
  else if (account.countAlerts && count > account.seen) queueAlert(account);
  publish();
}

// Some sites only notify through web push, which this app can't receive. When
// their unread count rises and the site sent no notification, send one instead.
function queueAlert(account) {
  if (account.alertTimer) return;
  const queuedAt = Date.now();
  account.alertTimer = setTimeout(() => {
    account.alertTimer = null;
    if (!canNotify(account.id) || isViewing(account) || account.unread <= account.seen) return;
    account.seen = account.unread;
    if (account.nativeShownAt > queuedAt - 5000) return;
    showAlert(account);
  }, ALERT_DELAY);
}

function showAlert(account) {
  if (!Notification.isSupported()) return;
  account.alert?.close();
  const count = account.unread;
  const alert = new Notification({ title: account.title, body: count === 1 ? 'You have a new message.' : `You have ${count} unread messages.`, ...(IS_MAC ? {} : { icon: ICON_PATH }) });
  alert.on('click', () => { if (canNotify(account.id)) showAccount(account.id); });
  alert.on('close', () => { if (account.alert === alert) account.alert = null; });
  account.alert = alert;
  alert.show();
}

// Never step back onto a login reset's blank page or leave the account's own site.
function canBrowse(account, offset) {
  if (!account?.browse || !account.ready || ![-1, 1].includes(offset)) return false;
  if (account.driven) return !account.apart && (offset < 0 ? account.at.back : account.at.forward);
  // The user's own Chrome doesn't say whether there is a page to go to. It ignores a step it can't take.
  if (account.docked) return true;
  const history = account.view.webContents.navigationHistory;
  return history.canGoToOffset(offset) &&
    isAccountURL(account, history.getEntryAtIndex(history.getActiveIndex() + offset).url);
}

function browse(offset) {
  const account = accounts.get(activeId);
  if (editing || !canBrowse(account, offset)) return;
  if (account.docked) {
    if (account.driven) void account.chrome.go(offset).catch(() => {});
    else account.dock.step(offset);
    account.dock.focus();
    return;
  }
  const contents = account.view.webContents;
  contents.navigationHistory.goToOffset(offset);
  contents.focus();
}

// The Browser tab's address field: an address, or a search.
function go(text) {
  const account = accounts.get(activeId);
  const url = account?.anySite && !editing && (account.view || account.driven) ? addressFor(text) : null;
  if (!url || !isAccountURL(account, url)) return;
  if (account.driven) return void goInChrome(account, url);
  account.error = '';
  account.loading = true;
  layoutViews();
  publish();
  account.view.webContents.loadURL(url).catch((error) => failAccount(account, error));
  account.view.webContents.focus();
}

// Also opens a Chrome that was closed, and connects one the user signed in with.
async function goInChrome(account, url) {
  if (!account.ready && !account.asleep) {
    account.next = url; // Chrome is still opening.
    return;
  }
  if (account.asleep || account.apart) {
    const again = !account.asleep;
    account.asleep = false;
    account.loading = true;
    return openDock(account, { again, url });
  }
  account.loading = true;
  publish();
  account.dock.focus();
  // A page that can't be opened has Chrome's own message about it.
  await account.chrome.open(url).catch(() => {});
  if (accounts.get(account.id) !== account) return;
  account.loading = false;
  publish();
}

// The history panel beside the Browser tab's page. Only Relay's own window can ask.
async function historyAction(action, value) {
  const account = accounts.get(activeId);
  if (!account?.anySite || editing || !browserHistory) return;
  if (action === 'list') return browserHistory.list(typeof value === 'string' ? value.slice(0, 200) : '');
  if (action === 'remove') { browserHistory.remove(value); publish(); return; }
  if (action === 'clear') {
    const history = browserHistory;
    const confirmed = await ask({ kind: 'history', title: 'Clear Browser history?', accept: 'Clear history',
      detail: 'This removes every page from this list, and the Browser tab opens on Google next time. You stay signed in to your sites.' });
    if (confirmed && history === browserHistory) { history.clear(); publish(); }
    return;
  }
  if (action !== 'toggle' && action !== 'close') return;
  historyOpen = action === 'toggle' && !historyOpen;
  layoutViews();
  // The panel takes the keyboard for its search field, and gives it back to the page.
  if (historyOpen) { if (account.docked) win.focus(); win.webContents.focus(); }
  publish();
  if (!historyOpen) focusSite();
}

function reloadAccount() {
  if (prompts.current) return;
  const account = accounts.get(activeId);
  if (!account) return;
  if (account.docked) {
    if (account.dock?.isOpen) account.dock.reload();
    else wake(account);
    return;
  }
  account.error = '';
  account.loading = true;
  if (account.view.webContents.isCrashed()) {
    account.ready = false;
  }
  layoutViews();
  publish();
  // The Browser tab reloads the page it shows; the other tabs go back to their start page.
  const here = account.view.webContents.getURL();
  account.view.webContents.loadURL(account.anySite && isAccountURL(account, here) ? here : account.url).catch((error) => failAccount(account, error));
}

function failAccount(account, error) {
  if (accounts.get(account.id) !== account) return;
  const contents = account.view.webContents;
  if (!win || win.isDestroyed() || !contents || contents.isDestroyed() || error?.code === 'ERR_ABORTED' || error?.errno === -3) return;
  account.loading = false;
  account.error = `${account.title} couldn’t connect. Check your internet connection, then try again.`;
  layoutViews();
  publish();
}

function openExternal(url) {
  if (isExternalURL(url)) shell.openExternal(url).catch(() => setStatus('Couldn’t open that link in your browser.'));
}

// Microphone and camera. A ringing call can ask many times at once, so there is one box at a
// time and every request waiting behind it takes its answer. Allow is saved for that tab
// (settings.allowedMedia) and never asked again. Don't allow holds until the tab's page
// loads again, so a site can't ask in a loop; reloading the tab asks again.
let mediaQueue = Promise.resolve();
const deniedMedia = new Map();
const allowedMedia = (id) => (Array.isArray(settings.allowedMedia?.[id]) ? settings.allowedMedia[id] : []);

function askForMedia(account, types) {
  const epoch = sessionEpoch;
  const answer = mediaQueue.then(async () => {
    if (epoch !== sessionEpoch) return false;
    if (types.every((type) => allowedMedia(account.id).includes(type))) return true;
    if (types.some((type) => deniedMedia.get(account.id)?.has(type)) || !win || win.isDestroyed()) return false;
    // A box on a window hidden in the tray can't be seen or answered.
    if (!win.isVisible() || win.isMinimized()) showWindow();
    const media = types.map((type) => (type === 'audio' ? 'microphone' : 'camera')).join(' and ');
    const allowed = await ask({
      kind: 'media', title: `Allow ${account.title} to use your ${media}?`,
      detail: `Relay will remember your permission for this tab. If you decline, reload the tab (${IS_MAC ? '⌘R' : 'Ctrl+R'}) to ask again.`,
      video: types.includes('video'), accept: 'Allow', cancel: 'Don’t allow'
    });
    if (epoch !== sessionEpoch) return false;
    if (allowed) {
      settings.allowedMedia = { ...settings.allowedMedia, [account.id]: [...new Set([...allowedMedia(account.id), ...types])] };
      queueSave();
      return true;
    }
    deniedMedia.set(account.id, new Set([...(deniedMedia.get(account.id) || []), ...types]));
    return false;
  });
  mediaQueue = answer.catch(() => {});
  return answer;
}

// Screen sharing (Discord's Share Your Screen). Electron has no picker on Windows, so Relay
// shows its own: the open windows and the screens, with previews that follow them. Only the
// tab on screen can ask, and nothing is shared until the user picks something. Relay's own
// window isn't offered; sharing it would show every chat.
async function shareOptions(found) {
  const own = win.getMediaSourceId();
  const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 480, height: 270 }, fetchWindowIcons: true });
  const displays = screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  const primary = screen.getPrimaryDisplay().id;
  found.clear();
  return sources.filter((source) => source.id !== own).map((source) => {
    found.set(source.id, source);
    const screenIndex = displays.findIndex((display) => String(display.id) === source.display_id);
    const display = displays[screenIndex];
    const name = !source.id.startsWith('screen:') ? source.name
      : display ? `Screen ${screenIndex + 1} · ${display.size.width} × ${display.size.height}${display.id === primary ? ' · main' : ''}` : source.name;
    return {
      id: source.id, name, screen: source.id.startsWith('screen:'),
      preview: source.thumbnail.isEmpty() ? '' : `data:image/jpeg;base64,${source.thumbnail.toJPEG(72).toString('base64')}`,
      icon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.resize({ width: 32 }).toDataURL() : ''
    };
  });
}

// What the user picked, by tab, between the permission step and the share step that follows it.
const pickedShares = new Map();

// The page's own tab (not a frame inside it), on screen. Resolves with what to share, or null.
async function pickScreen(id, contents, audio) {
  const account = accounts.get(id);
  if (!contents || contents.isDestroyed() || contents !== account?.view?.webContents || !isAccountURL(account, contents.getURL()) ||
      id !== activeId || editing || !win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return null;
  const found = new Map();
  const controller = new AbortController();
  const stop = () => controller.abort();
  contents.on('did-navigate', stop);
  contents.once('render-process-gone', stop);
  let refreshing = false;
  const timer = setInterval(async () => {
    const current = prompts.current;
    if (refreshing || current?.kind !== 'share') return;
    refreshing = true;
    try { if (prompts.update(current.id, await shareOptions(found))) publish(); }
    catch { /* The next refresh tries again. */ }
    finally { refreshing = false; }
  }, 2000);
  try {
    // System sound is a Windows feature; a Mac shares the picture only.
    const sound = audio && process.platform === 'win32';
    const answer = await ask({
      kind: 'share', title: `Choose what to share in ${account.title}`,
      detail: 'Your choice is shared until you stop sharing in the call.',
      accept: 'Share', cancel: 'Cancel', sound, options: await shareOptions(found), signal: controller.signal
    });
    const source = answer && found.get(answer.choice);
    if (!source || contents.isDestroyed()) return null;
    return { video: source, sound: sound && answer.sound };
  } finally {
    clearInterval(timer);
    contents.off('did-navigate', stop);
    contents.off('render-process-gone', stop);
  }
}

function configureSession(ses, account) {
  if (configuredSessions.has(ses)) return;
  configuredSessions.add(ses);
  sessionPersistence.track(ses);
  // A page closing with the window has no webContents left by the time it asks.
  const isCurrent = () => !people.locked && accounts.get(account.id)?.view?.webContents?.session === ses;
  // Keep the site's supported Chrome identity without advertising the Electron wrapper.
  ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|Relay|relay|WhatsAppDuo)\/\S+/g, ''));
  // The sites have no business reaching programs on this PC. Discord's page looks for the
  // Discord desktop app on its local ports and, when it finds it, covers the tab with
  // "Open App / Continue in Browser".
  const local = ['127.0.0.1', 'localhost', '[::1]'].flatMap((host) => ['http', 'https', 'ws', 'wss'].map((scheme) => `${scheme}://${host}/*`));
  ses.webRequest.onBeforeRequest({ urls: local }, (_details, callback) => callback({ cancel: true }));
  ses.setPermissionCheckHandler((contents, permission, origin, details) => {
    if (!isCurrent() || !contents || !isAccountURL(account, contents.getURL()) || !isAccountURL(account, origin) || !isAllowedPermission(permission, account)) return false;
    if (permission === 'notifications') return canNotify(account.id);
    // After Don't allow the site sees the microphone or camera as blocked and stops asking.
    return !(permission === 'media' && deniedMedia.get(account.id)?.has(details?.mediaType));
  });
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!isCurrent() || !contents || !isAccountURL(account, contents.getURL()) || !isAccountURL(account, details.requestingUrl || contents.getURL()) || !isAllowedPermission(permission, account)) {
      callback(false);
      return;
    }
    // Screen sharing asks this first. Picking here means Cancel reaches the page as "not
    // allowed", as in Chrome; refusing later can only fail it. A Mac answers in the next step.
    if (permission === 'display-capture' && !IS_MAC) {
      if (!details.isMainFrame) return callback(false);
      pickScreen(account.id, contents, details.mediaTypes?.includes('audio')).then((picked) => {
        if (picked) pickedShares.set(contents.id, { ...picked, at: Date.now() });
        callback(!!picked);
      }, () => callback(false));
      return;
    }
    if (permission !== 'media') {
      callback(permission !== 'notifications' || canNotify(account.id));
      return;
    }
    const types = (details.mediaTypes || []).filter((type) => type === 'audio' || type === 'video');
    askForMedia(account, types.length ? types : ['audio', 'video']).then(callback, () => callback(false));
  });
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const streams = (picked) => picked && { video: picked.video, ...(picked.sound && request.audioRequested ? { audio: 'loopback' } : {}) };
    const reply = (picked) => { try { if (picked) callback(streams(picked)); else callback(); } catch { /* The page went away. */ } };
    const contents = request.frame && !request.frame.parent ? webContents.fromFrame(request.frame) : null;
    const picked = contents && pickedShares.get(contents.id);
    if (contents) pickedShares.delete(contents.id);
    if (picked && Date.now() - picked.at < 10000) return reply(picked);
    if (!IS_MAC) return reply(null);
    // A Mac before macOS 15; later versions show Apple's own picker and never get here.
    pickScreen(account.id, contents, request.audioRequested).then(reply, () => reply(null));
  }, { useSystemPicker: true });
  ses.on('will-download', (_event, item) => {
    if (!isCurrent()) return _event.preventDefault();
    item.setSaveDialogOptions({ title: `Save from ${account.title}` });
    item.once('done', (_downloadEvent, state) => {
      if (!isCurrent()) return;
      if (state === 'completed') setStatus(`${account.label}: saved ${item.getFilename()}`);
      else if (state !== 'cancelled') setStatus(`${account.label}: download interrupted. Please try again.`);
    });
  });
}

function createAccountView(account) {
  const ses = session.fromPartition(people.partition(account.partition));
  configureSession(ses, account.definition);
  const view = new WebContentsView({
    webPreferences: {
      session: ses, preload: path.join(__dirname, 'service-preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      webSecurity: true, spellcheck: true,
      // As in Chrome, a page can't start playing with sound before a click or a key press in it.
      ...(account.media ? { autoplayPolicy: 'document-user-activation-required' } : {})
    }
  });
  view.setBackgroundColor(THEMES[siteColors()].card);
  view.setBorderRadius(CARD_RADIUS);
  view.setVisible(false);
  // A view opened later belongs below the tooltip and mode menu.
  win.contentView.addChildView(view, tipView ? win.contentView.children.indexOf(tipView) : undefined);
  account.view = view;
  const contents = view.webContents;
  const zoom = settings.zoom?.[account.id];
  if (typeof zoom === 'number' && zoom >= 0.5 && zoom <= 2) contents.setZoomFactor(zoom);
  const home = new URL(account.url).origin;
  let lastInput = 0;
  contents.on('input-event', (_event, input) => {
    if (USER_INPUT.has(input.type)) lastInput = Date.now();
  });
  const fromUser = () => Date.now() - lastInput < USER_INPUT_WINDOW;
  // The only web pages the Browser tab turns away are on this computer: not for the user's browser either.
  const openOutside = (url) => { if (!account.anySite || !/^https?:/i.test(url)) openExternal(url); };

  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`blob:${home}/`)) {
      // Only the site itself can create these (decrypted media), and saving always asks where.
      contents.downloadURL(url);
    } else if (!fromUser()) {
      // Ignore popups nobody clicked for.
    } else if (isAccountURL(account, url)) {
      contents.loadURL(url).catch((error) => failAccount(account, error));
    } else {
      openOutside(url);
    }
    return { action: 'deny' };
  });
  const guardNavigation = (event, url) => {
    if (isAccountURL(account, url)) return;
    event.preventDefault();
    if (account.signedOut?.test(url) && contents.getURL() !== account.signIn) {
      contents.loadURL(account.signIn).catch((error) => failAccount(account, error));
      return;
    }
    if (account.kind === 'yahoo' && url.startsWith('https://accounts.google.com/')) {
      // The page stays, and Electron sends no did-stop-loading for the redirect stopped here.
      account.loading = false;
      setStatus('Google doesn’t allow signing in inside apps. Use your Yahoo email and password here.');
      return;
    }
    // Send the link to the browser only when the user clicked it in the site's own page,
    // never when an embedded frame tries to move the whole tab.
    const initiator = event.initiator;
    if ((!initiator || initiator === contents.mainFrame) && fromUser()) openOutside(url);
  };
  contents.on('will-navigate', guardNavigation);
  contents.on('will-redirect', (event, url, _inPlace, isMainFrame) => {
    if (isMainFrame) guardNavigation(event, url);
  });
  // A new page (a reload, or the site loading itself again) may ask for the microphone again.
  contents.on('did-navigate', () => deniedMedia.delete(account.id));
  if (account.browse) contents.on('did-navigate-in-page', publish);
  if (account.anySite) {
    const mine = () => accounts.get(account.id) === account;
    contents.on('did-navigate', (_event, url) => { if (mine()) browserHistory?.visit(url); publish(); });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame || !mine()) return;
      browserHistory?.visit(url);
      browserHistory?.title(url, contents.getTitle());
      publish();
    });
    contents.on('page-title-updated', (_event, title) => { if (mine()) browserHistory?.title(contents.getURL(), title); publish(); });
  }
  contents.on('did-start-loading', () => { account.loading = true; publish(); });
  contents.on('dom-ready', () => { contents.insertCSS(SCROLLBARS, { cssOrigin: 'user' }).catch(() => {}); });
  const setFullScreen = (fullScreen) => {
    account.fullScreen = fullScreen;
    view.setBorderRadius(fullScreen ? 0 : CARD_RADIUS);
    layoutViews();
    publish();
  };
  contents.on('enter-html-full-screen', () => setFullScreen(true));
  contents.on('leave-html-full-screen', () => setFullScreen(false));
  // An app taken off the bar stops, even when its page would ask about unsaved changes first.
  contents.on('will-prevent-unload', (event) => { if (account.asleep) event.preventDefault(); });
  contents.on('did-finish-load', () => {
    if (account.asleep || !isAccountURL(account, contents.getURL())) return;
    account.loading = false;
    account.ready = true;
    account.error = '';
    layoutViews();
    publish();
    void sessionPersistence.flush();
  });
  contents.on('did-stop-loading', () => { account.loading = false; publish(); });
  contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) failAccount(account, { code, message: description });
  });
  contents.on('render-process-gone', () => {
    account.ready = false;
    account.loading = false;
    account.error = 'This tab stopped responding. Reload it to get back to your conversations.';
    layoutViews();
    publish();
  });
  contents.on('page-title-updated', (_event, title) => {
    if (account.badgeUnread || account.media || account.anySite || account.kind === 'shopping') return;
    clearTimeout(account.clearTimer);
    const count = unreadFromTitle(title);
    if (count || !account.unread) setUnread(account, count);
    else account.clearTimer = setTimeout(() => setUnread(account, 0), UNREAD_CLEAR_DELAY);
  });
  contents.on('before-input-event', (event, input) => {
    // Chrome's keys: Alt+← / → on Windows, ⌘[ / ⌘] on a Mac, where Option+← / → moves by word as you type.
    const step = (IS_MAC ? { '[': -1, ']': 1 } : { ArrowLeft: -1, ArrowRight: 1 })[input.key];
    if (step && account.browse && account.id === activeId && input.type === 'keyDown' &&
        (IS_MAC ? input.meta && !input.alt : input.alt && !input.control)) {
      event.preventDefault();
      browse(step);
      return;
    }
    if (input.type !== 'keyDown' || !(input.control || input.meta)) return;
    const key = input.key.toLowerCase();
    if (people.enabled && key === 'l' && input.shift && !input.alt && (IS_MAC ? input.meta : input.control)) {
      event.preventDefault();
      lockRelay();
      return;
    }
    // Chrome's key for its history: Ctrl+H, or ⌘Y on a Mac, where ⌘H hides the app.
    if (account.anySite && account.id === activeId && key === (IS_MAC ? 'y' : 'h') && !input.shift && !input.alt && (IS_MAC ? input.meta : input.control)) {
      event.preventDefault();
      void historyAction('toggle');
      return;
    }
    // Chrome's key for the address field.
    if (account.anySite && account.id === activeId && key === 'l' && !input.shift && !input.alt && (IS_MAC ? input.meta : input.control)) {
      event.preventDefault();
      focusAddress();
      return;
    }
    const target = tabOrder()[Number(key) - 1];
    if (target) {
      event.preventDefault();
      switchAccount(target);
    } else if (key === 'tab') {
      event.preventDefault();
      switchAccount(nextAccountId(input.shift ? -1 : 1));
    } else if (key === 'r') {
      event.preventDefault();
      reloadAccount();
    }
  });
  contents.on('zoom-changed', (_event, direction) => adjustZoom(direction === 'in' ? 0.1 : -0.1));
  contents.on('context-menu', (_event, params) => {
    const template = [];
    if (params.isEditable) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        template.push({ label: suggestion, click: () => contents.replaceMisspelling(suggestion) });
      }
      if (template.length) template.push({ type: 'separator' });
      template.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    } else if (params.selectionText) template.push({ role: 'copy' });
    if (isExternalURL(params.linkURL)) {
      template.push({ label: 'Open link in browser', click: () => openExternal(params.linkURL) }, {
        label: 'Copy link', click: () => { Promise.resolve(clipboard.writeText(params.linkURL)).catch(console.error); }
      });
    }
    if (template.length) Menu.buildFromTemplate(template).popup({ window: win });
  });
  contents.loadURL(startOf(account)).catch((error) => failAccount(account, error));
}

function adjustZoom(delta) {
  const contents = accounts.get(activeId)?.view?.webContents;
  if (!contents) return;
  const next = delta === 0 ? 1 : Math.round((contents.getZoomFactor() + delta) * 10) / 10;
  contents.setZoomFactor(Math.min(2, Math.max(0.5, next)));
  queueSave();
  publish();
}

// The open tab's zoom in percent, for the status bar and the menu. Chrome keeps its own zoom.
function zoomPercent() {
  const account = accounts.get(activeId);
  const contents = account?.view?.webContents;
  if (editing || !contents || contents.isDestroyed() || account.docked) return null;
  return Math.round(contents.getZoomFactor() * 100);
}

function showHelp() {
  return ask({
    kind: 'help', title: 'Link your accounts', accept: 'Got it',
    detail: 'Each tab remembers its own sign-in when you reopen Relay.',
    shared: people.enabled
  });
}

async function resetAccount() {
  const account = accounts.get(activeId);
  if (!account?.view) return;
  const again = account.kind === 'whatsapp'
    ? 'Scan a new QR code to sign back in. Your phone messages and other tabs won’t change.'
    : 'You’ll need to sign back in. Your messages and other tabs won’t change.';
  const confirmed = await ask({
    kind: 'reset', title: `Reset your ${account.title} login?`,
    detail: `This clears the saved login for this tab on this computer. ${again}`,
    accept: 'Reset login'
  });
  if (!confirmed || !win || win.isDestroyed() || accounts.get(account.id) !== account) return;
  // The next login on this tab is asked again before using the microphone or camera.
  if (settings.allowedMedia) delete settings.allowedMedia[account.id];
  queueSave();
  const contents = account.view.webContents;
  account.ready = false;
  account.loading = true;
  account.error = '';
  account.unread = 0;
  account.seen = 0;
  layoutViews();
  publish();
  try {
    // Stop the app and its workers before clearing this partition, so they cannot rewrite credentials.
    await contents.loadURL('about:blank');
    const ses = contents.session;
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
    await ses.closeAllConnections();
    await contents.loadURL(account.url);
  } catch (error) { failAccount(account, error); }
}

function setOpenAtLogin(enabled) {
  settings.openAtLogin = enabled;
  app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] });
  queueSave();
}

// Only the installed app registers itself; a development run would register electron.exe.
function startupMenuItems() {
  if (!app.isPackaged || !['win32', 'darwin'].includes(process.platform)) return [];
  return [{ label: IS_MAC ? 'Open at login' : 'Start with Windows', type: 'checkbox', checked: settings.openAtLogin !== false, click: (item) => setOpenAtLogin(item.checked) }];
}

const aiProfile = () => people.enabled ? people.id : null;

function aiSetup() {
  const script = path.join(app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..'), 'mcp', 'server.mjs');
  return ai.setup(script, aiProfile(), !app.isPackaged, process.platform === 'win32');
}

async function copyAISetup(key) {
  const setup = aiSetup();
  const value = key === 'codex' || key === 'claude' ? setup[key] : setup.args.find((_, i) => key === 'arg' + i);
  if (!value) return false;
  await clipboard.writeText(value);
  return true;
}

async function connectAI(client, login = false) {
  if (!['claude', 'codex', 'desktop'].includes(client) || connectingAI) return 'failed';
  const epoch = sessionEpoch;
  const profile = aiProfile();
  const current = () => !quitting && !people.locked && epoch === sessionEpoch && profile === aiProfile() &&
    editing && settingsPage === 'ai' && win && !win.isDestroyed();
  if (!current()) return 'cancelled';
  const target = client === 'claude' ? 'claude' : 'codex';
  const name = target === 'claude' ? 'Claude Code' : 'ChatGPT desktop and Codex';
  connectingAI = new AbortController();
  const { signal } = connectingAI;
  try {
    if (login) {
      if (client === 'desktop') return 'failed';
      return await assistant.authentication(target, { login: true, signal }) === 'signed-in' ? 'signed-in' : 'login-failed';
    }
    const outcome = await assistant.connect(target, aiSetup().args, {
      current,
      async confirm(previous) {
        return ask({
          kind: 'replace', title: 'Replace the existing Relay connection?',
          detail: name + ' will use this Relay profile for your user account across all projects.',
          previous, accept: 'Replace', signal
        });
      }
    });
    // The desktop app has its own session, independent of CLI sign-in.
    if (client !== 'desktop' && current() && ['saved', 'existing'].includes(outcome) &&
        await assistant.authentication(target, { signal }) === 'signed-out') return 'signed-out';
    return outcome;
  } finally {
    connectingAI = null;
  }
}

function changeAI(field, value) {
  settings.aiAccess = ai.change(settings.aiAccess, field, value);
  // Older installations cannot enforce per-app or read-only limits. Fail closed on downgrade.
  settings.claudeAccess = false;
  saveSettings();
  startAI();
  publish();
}

function stopAI() {
  const old = aiBridge;
  aiBridge = null;
  old?.lifetime.abort();
  try { old?.door.stop(); } catch (error) { console.error('Could not remove local AI connection', error); }
}

function allowsAI(id, action) {
  return !people.locked && settings.aiAccess.profile === aiProfile() &&
    onVisibleBar(id) && ai.allows(settings.aiAccess, id, action);
}

function startAI() {
  stopAI();
  if (people.locked || settings.aiAccess.mode === 'off') return;
  const profile = aiProfile();
  const file = path.join(app.getPath('userData'), profile ? 'ai-door-' + profile + '.json' : 'claude-door.json');
  const lifetime = new AbortController();
  const current = () => !lifetime.signal.aborted && !people.locked && aiProfile() === profile;
  const bridge = { lifetime, status: 'starting', busy: new Set() };
  // Every request: the profile, access level and app still allow it, and one at a time per tab.
  async function guarded(id, action, request, run) {
    const account = accounts.get(id);
    const signal = request ? AbortSignal.any([lifetime.signal, request, AbortSignal.timeout(80000)]) : lifetime.signal;
    function check() {
      if (!current() || signal.aborted || !account || accounts.get(id) !== account || !allowsAI(id, action)) {
        throw Object.assign(new Error('Check the access level and allowed apps in Settings → AI access.'), { status: 403 });
      }
    }
    check();
    // An open or send must never race another operation on the same composer.
    if (bridge.busy.has(id) || (action === 'send' && bridge.confirming)) {
      throw Object.assign(new Error('Relay is busy. Try again shortly.'), { status: 409 });
    }
    bridge.busy.add(id);
    if (action === 'send') bridge.confirming = true;
    try {
      const result = await run(account, check, signal);
      check();
      return result;
    } finally {
      bridge.busy.delete(id);
      if (action === 'send') bridge.confirming = false;
    }
  }
  function perform(id, action, name, text, request, submit = true) {
    return guarded(id, action, request, async (account, check, signal) => {
      // Relay draws no page of its own here; only the browser_ tools reach the site.
      if (account.driven) {
        if (action !== 'read') return { id, opened: false, sent: false, reason: `Use the browser_ tools with tab "${id}" here.` };
        return await openForAI(account, check) ? drawnForAI(id, () => aiBrowse(id, { action: 'snapshot' }, check)) : { id, title: account.title, ready: false, error: notLoaded(account) };
      }
      if (action === 'send') {
        if (account.media || account.mail || account.kind === 'shopping') return { id, sent: false, reason: 'Sending is unavailable in ' + account.title + '.' };
        if (account.asleep) return { id, sent: false, reason: notLoaded(account) };
        // In the Browser, typing goes into a form field, and Enter can submit it. Ask only about a
        // field that is there and isn't a password field.
        if (account.anySite) {
          const contents = aiContents(account);
          if (!contents) return { id, sent: false, reason: notLoaded(account) };
          const field = await runInTab(contents, fieldInPage, 'find', name);
          check();
          if (!field?.ok) return { id, sent: false, reason: field?.reason || 'No field by that name on the page shown now.', ...(field?.visible ? { visible: field.visible } : {}) };
        }
        const approved = await ask(account.anySite
          ? { kind: 'send', accept: 'Type', signal, title: `Type in ${name} on ${account.title}${submit ? ' and press Enter' : ''}?`, detail: text }
          : { kind: 'send', accept: 'Send', signal, title: 'Send a message to ' + name + ' on ' + account.title + '?', detail: text });
        check();
        if (!approved) return { id, sent: false, reason: account.anySite ? 'Typing cancelled in Relay.' : 'Send cancelled in Relay.' };
      }
      return drawnForAI(id, () => {
        if (action === 'read') return aiRead(id, check);
        if (action === 'open') return aiOpen(id, name, check);
        return account.anySite ? aiType(id, name, text, submit, check) : aiSend(id, name, text, check);
      });
    });
  }
  // The Browser tab's own tools. Looking needs Read only; acting needs Full access; typing
  // also needs the user's approval in Relay, asked only for a field that is there and isn't a
  // password field.
  function browserAction(id, request, signal) {
    const look = ['snapshot', 'screenshot', 'scroll', 'wait'].includes(request.action);
    const action = look ? 'read' : ['type', 'fill'].includes(request.action) ? 'send' : 'open';
    return guarded(id, action, signal, async (account, check, aborted) => {
      if (!account.tools) throw Object.assign(new Error('The browser tools work in the Browser and Reddit tabs only.'), { status: 400 });
      if (!await openForAI(account, check)) return { id, done: false, reason: notLoaded(account) };
      if (['type', 'fill'].includes(request.action)) await aiPage(account).arrived?.();
      if (request.action === 'type') {
        const field = await aiPage(account).run(browserInPage, 'field', { ref: request.ref, field: request.field });
        check();
        if (!field?.ok) return { id, done: false, reason: field?.reason || 'No field by that name on the page shown now.', ...(field?.visible ? { visible: field.visible } : {}) };
        const submit = request.submit !== false;
        const approved = await ask({ kind: 'send', accept: 'Type', signal: aborted, title: `Type in ${field.name} on ${account.title}${submit ? ' and press Enter' : ''}?`, detail: request.text });
        check();
        if (!approved) return { id, done: false, reason: 'Typing cancelled in Relay.' };
      }
      if (request.action === 'fill') {
        // One approval for the whole form, after every field is found and none is a password field.
        const names = [];
        for (const item of request.fields) {
          const field = await aiPage(account).run(browserInPage, 'field', { ref: item.ref, field: item.field });
          check();
          if (!field?.ok) return { id, done: false, reason: `${item.field || item.ref}: ${field?.reason || 'No field by that name on the page shown now.'}`, ...(field?.visible ? { visible: field.visible } : {}) };
          names.push(field.name);
        }
        const submit = request.submit === true;
        const approved = await ask({
          kind: 'send', accept: 'Fill in', signal: aborted,
          title: `Fill in ${names.length === 1 ? names[0] : `${names.length} fields`} on ${account.title}${submit ? ' and press Enter' : ''}?`,
          detail: request.fields.map((item, index) => `${names[index]}: ${item.text}`).join('\n')
        });
        check();
        if (!approved) return { id, done: false, reason: 'Filling in cancelled in Relay.' };
      }
      return drawnForAI(id, () => aiBrowse(id, request, check));
    });
  }
  bridge.door = createClaudeDoor({
    file, listTabs: () => current() ? aiTabs() : [],
    readTab: id => perform(id, 'read'),
    openChat: (id, name) => perform(id, 'open', name),
    sendMessage: (id, name, text, signal, submit) => perform(id, 'send', name, text, signal, submit),
    browserAction
  });
  aiBridge = bridge;
  bridge.door.start().then(() => {
    if (!current()) return;
    bridge.status = 'ready';
    publish();
  }).catch(error => {
    if (!current()) return;
    bridge.status = 'failed';
    console.error('Could not enable AI access', error.message);
    publish();
  });
}

function showAISettings() {
  showWindow();
  setEditing(true, 'ai');
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const runInTab = (contents, fn, ...args) => contents.executeJavaScriptInIsolatedWorld(AI_WORLD, [{ code: `(${fn})(${args.map((arg) => JSON.stringify(arg)).join(', ')})` }]);

// A tab that isn't on screen (the window in the tray, or another tab chosen) draws no
// frames, so a list the site renders on its next frame, like WhatsApp's chats, stays empty.
// Capturing the page makes it draw one; stayHidden keeps it hidden to the site, so it
// never counts as seen. Keep it drawing for `ms`, then until the page looks drawn
// (drawnInPage), for at most DRAW_PATIENCE more.
async function drawFor(contents, ms) {
  const start = Date.now();
  for (;;) {
    // Only the paint is needed. Avoid copying a full-window bitmap every 100 ms.
    await contents.capturePage({ x: 0, y: 0, width: 1, height: 1 }, { stayHidden: true }).catch(() => {});
    await wait(100);
    const elapsed = Date.now() - start;
    if (elapsed >= ms && (elapsed >= ms + DRAW_PATIENCE || await runInTab(contents, drawnInPage).catch(() => true))) return;
  }
}
const sameText = (a, b) => String(a).replace(/\s+/g, '') === String(b).replace(/\s+/g, '');

function pressKey(contents, keyCode, modifiers = []) {
  contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  contents.sendInputEvent({ type: 'char', keyCode: keyCode === 'Return' ? '\r' : keyCode, modifiers });
  contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}

async function clearFocused(contents) {
  contents.selectAll();
  contents.delete();
  await wait(100);
}

function aiTabs() {
  return orderedAccounts().filter(account => allowsAI(account.id, 'read'))
    .map(({ id, label, title, ready, error, unread }) => ({ id, label, title, ready, error, unread, active: id === activeId }));
}

const notLoaded = (account) => account.apart && account.anySite ? 'The user is signing in to a site in Browser, so it is disconnected for now. Ask them to select Done signing in below the page, then try again.' : account.apart ? `The user is signing in to ${account.title}, so it is disconnected for now. Ask them to finish and close any sign-in window, then try again.` : account.docked && !account.driven ? `${account.title} runs in Chrome, where Relay can’t read it.` : account.error || (account.external ? `${account.title} opens in Chrome, outside Relay.` : !onVisibleBar(account.id) ? 'This app isn’t currently on the bar.' : account.asleep ? 'Open this tab in Relay to load it.' : 'This tab hasn’t finished loading.');

// The tab's page, if it is loaded and still on its own site.
function aiContents(account) {
  if (!allowsAI(account.id, 'read') || accounts.get(account.id) !== account) return null;
  const contents = account.view?.webContents;
  return onVisibleBar(account.id) && account.ready && contents && !contents.isDestroyed() && isAccountURL(account, contents.getURL()) ? contents : null;
}

// Opens the Browser tab for its tools when the user hasn't yet, behind the tab on screen, and
// waits for a page still loading for the first time (20 s at most). Opening needs Full access.
// When the page it was left on no longer opens, it goes to the start page instead.
async function openForAI(account, check) {
  const page = () => (allowsAI(account.id, 'read') && accounts.get(account.id) === account ? aiPage(account) : null);
  const loaded = async () => {
    const until = Date.now() + 20000;
    while (!page() && !account.error && Date.now() < until) {
      await wait(100);
      check();
    }
    return !!page();
  };
  if (account.apart) {
    if (!allowsAI(account.id, 'open') || account.dock.others || !win.isVisible() || (account.anySite && !rested(account))) return false;
    if (account.ready) void openDock(account, { again: true, url: afterSignIn(account) });
  }
  if (!allowsAI(account.id, 'open')) return !account.asleep && loaded();
  if (account.asleep) {
    // Chrome would open over whatever is on screen while Relay is in the tray.
    if (account.docked && !win.isVisible()) return false;
    wake(account);
    layoutViews();
    publish();
  }
  if (await loaded()) return true;
  if (account.docked || !account.error || account.ready || account.view.webContents.getURL() === account.url) return false;
  account.error = '';
  account.loading = true;
  account.view.webContents.loadURL(account.url).catch((error) => failAccount(account, error));
  return loaded();
}

// A tab that isn't the one shown draws nothing, not even for capturePage, so its page can be
// blank (WhatsApp lists no chats until it has been on screen once). For an AI request it is
// shown under the tab on screen, which covers it, and hidden again after.
async function drawnForAI(id, task) {
  const account = accounts.get(id);
  if (account?.driven) {
    account.dock.work(true);
    try { return await task(); } finally { account.dock.work(false); }
  }
  if (!account?.view || !onVisibleBar(id) || id === activeId || !win || win.isDestroyed()) return task();
  const active = accounts.get(activeId)?.view;
  const children = win.contentView.children;
  if (active && children.indexOf(account.view) > children.indexOf(active)) {
    const focused = active.webContents.isFocused();
    win.contentView.addChildView(active); // Re-adding a view makes it the topmost one.
    if (tipView) win.contentView.addChildView(tipView); // The tooltips stay above every site.
    if (focused) active.webContents.focus();
  }
  account.drawing = true;
  layoutViews();
  try {
    return await task();
  } finally {
    account.drawing = false;
    layoutViews();
  }
}

async function aiRead(id, check) {
  const account = accounts.get(id);
  if (!account || !onVisibleBar(id)) return null;
  const about = { id, title: account.title, unread: account.unread };
  const contents = aiContents(account);
  if (!contents) return { ...about, ready: false, error: notLoaded(account) };
  await drawFor(contents, READ_DRAW);
  check();
  const page = await runInTab(contents, account.anySite ? browserReadInPage : readInPage);
  return { ...about, ready: true, url: contents.getURL(), ...page };
}

// After a click or Enter in the Browser tab, wait for the page it started (15 s at most).
async function settle(contents) {
  const start = Date.now();
  await wait(300);
  while (!contents.isDestroyed() && contents.isLoading() && Date.now() - start < 15000) await wait(200);
  if (!contents.isDestroyed()) await drawFor(contents, READ_DRAW);
}

async function aiOpen(id, name, check) {
  const account = accounts.get(id);
  if (!account) return null;
  const contents = aiContents(account);
  if (!contents) return { id, opened: false, reason: notLoaded(account) };
  // A link to a page on the tab's own site (a Discord message link, say) opens that page. The
  // Browser takes any web address.
  if ((account.anySite ? /^https?:\/\//i : /^https:\/\//i).test(name)) {
    if (!isAccountURL(account, name)) return { id, opened: false, reason: `That link isn’t on ${account.title}’s own site.` };
    try {
      await contents.loadURL(name);
    } catch {
      return { id, opened: false, reason: 'That link didn’t open.' };
    }
    await drawFor(contents, OPEN_SETTLE);
    check();
    return { opened: true, chat: name, ...(await aiRead(id, check)) };
  }
  // In the Browser a name is a link, button or other control to click.
  if (account.anySite) {
    await drawFor(contents, READ_DRAW);
    check();
    const clicked = await runInTab(contents, clickInPage, name);
    check();
    if (!clicked?.opened) return { id, ...clicked };
    // A link that opens a new window opens in the tab, as the user's click would.
    if (clicked.href) {
      if (!isAccountURL(account, clicked.href)) return { id, opened: false, reason: 'That link isn’t a web page.' };
      try { await contents.loadURL(clicked.href); } catch { return { id, opened: false, reason: 'That link didn’t open.' }; }
    }
    await settle(contents);
    check();
    return { ...clicked, ...(await aiRead(id, check)) };
  }
  // On a store page a name could match Buy Now or Place your order, so Amazon opens links only.
  if (account.media || account.kind === 'shopping') return { id, opened: false, reason: `${account.title} has no chat list. Give an https link on its own site instead.` };
  await drawFor(contents, READ_DRAW);
  check();
  let result = await runInTab(contents, openInPage, name);
  check();
  if (!result?.opened && account.kind === 'whatsapp' && result?.visible && await runInTab(contents, focusSearchInPage)) {
    // Not among the chats shown: look it up with WhatsApp's own search, then clear the search.
    check();
    await clearFocused(contents);
    check();
    await contents.insertText(name);
    await drawFor(contents, SEARCH_SETTLE);
    check();
    result = await runInTab(contents, openInPage, name);
    check();
    if (await runInTab(contents, focusSearchInPage)) {
      check();
      await clearFocused(contents);
    }
  }
  if (!result?.opened) return { id, ...result };
  await drawFor(contents, OPEN_SETTLE);
  check();
  return { ...result, ...(await aiRead(id, check)) };
}

// Types into a form field in the Browser tab, replacing what it held, then presses Enter unless
// told not to. It never types into a password field, and doesn't press Enter when the field
// doesn't hold exactly the text given.
async function aiType(id, name, text, submit, check) {
  const account = accounts.get(id);
  if (!account) return null;
  const contents = aiContents(account);
  if (!contents) return { id, sent: false, reason: notLoaded(account) };
  await drawFor(contents, READ_DRAW);
  check();
  const field = await runInTab(contents, fieldInPage, 'focus', name);
  check();
  if (!field?.ok) return { id, sent: false, reason: field?.reason || 'Couldn’t put the cursor in that field.', ...(field?.visible ? { visible: field.visible } : {}) };
  await clearFocused(contents);
  check();
  await contents.insertText(text);
  await drawFor(contents, 300);
  check();
  const typed = await runInTab(contents, fieldInPage, 'text');
  if (!typed?.ok || !sameText(typed.text, text)) return { id, field: field.field, sent: false, reason: 'The field didn’t take the text exactly as written, so Enter wasn’t pressed.', typed: typed?.text };
  if (submit) {
    pressKey(contents, 'Return');
    await settle(contents);
    check();
  }
  return { ...(await aiRead(id, check)), field: field.field, typed: true, sent: submit };
}

// The point to act on: one given on the screenshot, or the one browserInPage finds for a ref or
// a text and scrolls into view. The mouse goes there first and the spot is measured again, since
// pointing can change the page (a hover menu opening, or closing where the mouse left it).
async function browserSpot(page, target, { point = true, scroll = true } = {}) {
  if (!target.ref && !target.text) return { ok: true, x: target.x, y: target.y, hit: true, name: `${target.x}, ${target.y}` };
  const locate = () => page.run(browserInPage, 'locate', { ref: target.ref, text: target.text, noScroll: !scroll });
  const spot = await locate();
  if (!spot?.ok || spot.href) return spot || { ok: false };
  if (!point) return spot;
  await wait(150); // Let the scroll that brought it into view finish.
  await page.move(spot.x, spot.y);
  await wait(150);
  const again = await locate();
  return again?.ok && !again.href ? again : spot;
}

// Types text into the field browserInPage finds, replacing what it held. Null when it took the
// text exactly, else the reason it didn't.
async function typeIntoField(page, target, text, check) {
  const field = await page.run(browserInPage, 'field', { ...target, focus: true });
  check();
  if (!field?.ok) return { reason: field?.reason || 'Couldn’t put the cursor in that field.' };
  await page.clear();
  check();
  await page.insert(text);
  await page.draw(300);
  check();
  const typed = await page.run(browserInPage, 'text');
  if (!typed?.ok || !sameText(typed.text, text)) return { reason: 'The field didn’t take the text exactly as written.', field: field.name, typed: typed?.text };
  return { ok: true, field: field.name };
}

// The page the browser_ tools drive in a tab, or null when it isn't loaded.
function aiPage(account) {
  if (account.driven) return account.ready && !account.asleep && !account.apart ? account.chrome : null;
  const contents = aiContents(account);
  return contents && relayPage({ contents, view: account.view, world: AI_WORLD, draw: drawFor });
}

// What a tool's address means: a web address or a search, and on Reddit also r/miami.
function aiAddress(account, text) {
  if (account.anySite || /^https?:\/\//i.test(text)) return addressFor(text);
  const path = /^\/?((?:r|u|user)\/\S+)$/i.exec(text.trim());
  return new URL(path ? `/${path[1]}` : `/search/?q=${encodeURIComponent(text.trim())}`, account.url).href;
}

// After a click or Enter, wait for the page it started (15 s at most).
async function settlePage(page) {
  const start = Date.now();
  await wait(300);
  while (Date.now() - start < 15000 && await page.loading()) await wait(200);
  await page.draw(READ_DRAW);
}

// The Browser tab's tools (see browserAction). Each action that changes the page answers with a
// short snapshot of the page it leads to.
async function aiBrowse(id, request, check) {
  const account = accounts.get(id);
  const page = account && aiPage(account);
  if (!page) return { id, done: false, reason: account ? notLoaded(account) : 'No such tab' };
  const stop = (reason, extra = {}) => ({ id, done: false, reason, ...extra });
  // A sign-in page that took the site's place, say, isn't for an assistant to see.
  const away = async () => !isAccountURL(account, await page.url());
  const elsewhere = `${account.title} is on another site’s page right now, such as a sign-in. Finish there in Relay, or go to a ${account.title} address.`;
  const answer = async (extra, brief = true) => {
    check();
    if (await away()) return stop(elsewhere, extra);
    return { id, ...extra, url: await page.url(), ...(await page.run(browserInPage, 'snapshot', { brief, start: request.start })) };
  };
  await page.arrived?.();
  await page.awake?.();
  await page.draw(READ_DRAW);
  check();
  if (request.action !== 'navigate' && await away()) return stop(elsewhere);
  switch (request.action) {
    case 'snapshot':
      return answer({}, false);
    case 'screenshot': {
      // In the page's own pixels, the ones browser_click takes as x and y.
      const shot = await page.picture();
      check();
      return { id, url: await page.url(), width: shot.getSize().width, height: shot.getSize().height, mimeType: 'image/jpeg', image: shot.toJPEG(80).toString('base64') };
    }
    case 'click': {
      const spot = await browserSpot(page, request);
      check();
      if (!spot.ok) return stop(spot.reason || 'Couldn’t find that on the page.', spot.visible ? { visible: spot.visible } : {});
      if (spot.href) {
        // A link that opens a new window opens in the tab, as the user's own click does.
        if (!isAccountURL(account, spot.href)) return stop(account.anySite ? 'That link isn’t a web page.' : 'That link leaves ' + account.title + '. Open it in the browser tab instead.', { href: spot.href });
        try { await page.open(spot.href); } catch { return stop('That link didn’t open.'); }
      } else if (spot.hit) {
        await page.move(spot.x, spot.y);
        await page.down(spot.x, spot.y);
        await page.up(spot.x, spot.y);
      } else {
        // Something covers it, a banner say: click it from script instead.
        await page.run(browserInPage, 'press', { ref: request.ref, text: request.text });
      }
      await settlePage(page);
      return answer({ done: true, clicked: spot.name, ...(spot.hit === false && !spot.href ? { note: 'Something covered it on screen, so it was clicked from script.' } : {}) });
    }
    case 'type': {
      const typed = await typeIntoField(page, { ref: request.ref, field: request.field }, request.text, check);
      if (!typed.ok) return stop(`${typed.reason} Enter wasn’t pressed.`, typed.field ? { field: typed.field, typed: typed.typed } : {});
      if (request.submit !== false) {
        await page.key('Enter');
        await settlePage(page);
      }
      return answer({ done: true, field: typed.field, typed: true, submitted: request.submit !== false });
    }
    case 'fill': {
      const filled = [];
      for (const item of request.fields) {
        const typed = await typeIntoField(page, { ref: item.ref, field: item.field }, item.text, check);
        if (!typed.ok) return answer({ done: false, filled, reason: `${item.field || item.ref}: ${typed.reason} The rest wasn’t filled in and Enter wasn’t pressed.` });
        filled.push(typed.field);
      }
      if (request.submit === true) {
        await page.key('Enter');
        await settlePage(page);
      }
      return answer({ done: true, filled, submitted: request.submit === true });
    }
    case 'hover': {
      const spot = await browserSpot(page, request);
      check();
      if (!spot.ok || spot.href) return stop(spot.reason || 'Couldn’t find a spot to point at.', spot.visible ? { visible: spot.visible } : {});
      await page.move(spot.x, spot.y);
      await wait(400);
      return answer({ done: true, hovered: spot.name });
    }
    case 'drag': {
      // Point at the start first, then measure the end where it is now, without scrolling away.
      const from = await browserSpot(page, request.from);
      check();
      if (!from.ok || from.href) return stop(`Start: ${from.reason || 'couldn’t find it.'}`);
      const to = await browserSpot(page, request.to, { point: false, scroll: false });
      check();
      if (!to.ok || to.href) return stop(`End: ${to.reason || 'couldn’t find it.'}`);
      await page.move(from.x, from.y);
      await page.down(from.x, from.y);
      // In steps, so the page sees a drag rather than a jump.
      for (let step = 1; step <= 10; step += 1) {
        await page.move(from.x + (to.x - from.x) * step / 10, from.y + (to.y - from.y) * step / 10, true);
        await wait(30);
      }
      await page.up(to.x, to.y);
      await settlePage(page);
      return answer({ done: true, dragged: { from: from.name, to: to.name } });
    }
    case 'wait': {
      // For text to show or go, or a number of seconds, at most 30.
      const until = Date.now() + (request.seconds || 30) * 1000;
      const has = async (text) => (await page.run(browserInPage, 'read')).text.toLowerCase().includes(text.toLowerCase());
      for (;;) {
        check();
        if (request.text && await has(request.text)) return answer({ done: true, found: request.text });
        if (request.gone && !(await has(request.gone))) return answer({ done: true, gone: request.gone });
        if (Date.now() >= until) {
          if (!request.text && !request.gone) return answer({ done: true, waited: request.seconds });
          return answer({ done: false, reason: request.text ? `“${request.text}” didn’t show within ${request.seconds || 30} seconds.` : `“${request.gone}” was still there after ${request.seconds || 30} seconds.` });
        }
        await page.draw(400);
      }
    }
    case 'select': {
      const chosen = await page.run(browserInPage, 'select', { ref: request.ref, field: request.field, option: request.option });
      check();
      if (!chosen?.ok) return stop(chosen?.reason || 'Couldn’t choose that option.', chosen?.options ? { options: chosen.options } : chosen?.visible ? { visible: chosen.visible } : {});
      await settlePage(page);
      return answer({ done: true, field: chosen.name, chose: chosen.option });
    }
    case 'press': {
      await page.key(request.key);
      await settlePage(page);
      return answer({ done: true, pressed: request.key });
    }
    case 'scroll': {
      let { x, y } = request;
      if (request.ref) {
        const spot = await page.run(browserInPage, 'locate', { ref: request.ref });
        if (!spot?.ok) return stop(spot?.reason || 'Couldn’t find that on the page.');
        ({ x, y } = spot);
      }
      const { width, height } = await page.size();
      if (x === undefined || y === undefined) [x, y] = [width / 2, height / 2];
      // A wheel turn of about most of a screen.
      await page.wheel(x, y, Math.round(height * 0.8) * (request.direction === 'up' ? 1 : -1));
      await wait(400);
      await settlePage(page);
      return answer({ done: true, scrolled: request.direction || 'down' });
    }
    case 'navigate': {
      if (request.url === 'back' || request.url === 'forward') {
        const step = request.url === 'back' ? -1 : 1;
        if ((!account.driven && !canBrowse(account, step)) || !await page.go(step)) return stop(`There is no page to go ${request.url} to.`);
      } else if (request.url === 'reload') {
        await page.reload();
      } else {
        const url = aiAddress(account, request.url);
        if (!url || !isAccountURL(account, url)) return stop(account.anySite ? 'Give an http or https address.' : `That address isn’t on ${account.title}. Open it in the browser tab instead.`);
        try { await page.open(url); } catch { return stop('That page didn’t open.'); }
      }
      await settlePage(page);
      return answer({ done: true });
    }
    default:
      return stop('Unknown browser action.');
  }
}

// Sends one text message the way the user would: open the chat, type, press Send. It stops
// before sending when the open chat isn't the one asked for, the message box holds the
// user's draft, or the box doesn't hold exactly the text given.
async function aiSend(id, name, text, check) {
  const account = accounts.get(id);
  if (!account) return null;
  const opened = await aiOpen(id, name, check);
  check();
  if (!opened.opened) return { ...opened, sent: false };
  const contents = aiContents(account);
  const stop = (reason, extra = {}) => ({ id, chat: opened.chat, sent: false, reason, ...extra });
  if (!contents) return stop('The tab stopped before the message could be typed.');
  if (opened.chat?.trim().toLowerCase() !== name.toLowerCase()) return stop('The matching chat has a different name. Use the exact chat name.');
  const shown = account.kind === 'whatsapp' ? `${opened.open?.chat || ''} ${opened.open?.status || ''}` : opened.text || '';
  if (!shown.toLowerCase().includes(String(opened.chat).toLowerCase())) return stop(`The chat on screen isn’t "${opened.chat}". Nothing was sent.`);
  const focus = await runInTab(contents, composerInPage, 'focus');
  if (!focus.ok) return stop(focus.reason || 'Couldn’t put the cursor in the message box. Nothing was sent.', focus.draft ? { draft: focus.draft } : {});
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    check();
    if (index) pressKey(contents, 'Return', ['shift']);
    if (line) await contents.insertText(line);
  }
  await drawFor(contents, 300);
  const typed = await runInTab(contents, composerInPage, 'text');
  check();
  if (!typed.ok || !sameText(typed.text, text)) {
    await clearFocused(contents);
    return stop('The message box didn’t take the text exactly as written, so it was cleared and nothing was sent.', { typed: typed.text });
  }
  const stillTyped = async () => !!(await runInTab(contents, composerInPage, 'text')).text;
  if ((await runInTab(contents, composerInPage, 'send')).ok) {
    // Give a slow site a second chance to empty the box, so Enter can't send it twice.
    await drawFor(contents, SEND_SETTLE);
    if (await stillTyped()) await drawFor(contents, SEND_SETTLE * 2);
  }
  // No Send button, or it ignored the click: Enter sends.
  if (await stillTyped()) {
    check();
    pressKey(contents, 'Return');
    await drawFor(contents, SEND_SETTLE);
  }
  const left = await runInTab(contents, composerInPage, 'text');
  if (left.text) return stop('The message is still in the message box. It may not have gone out.', { typed: left.text });
  check();
  return { ...(await aiRead(id, check)), chat: opened.chat, sent: true };
}

function setupUpdates() {
  return createUpdates({
    updater: installedUpdater(app), publish, notify: setStatus,
    session: () => !win || win.isDestroyed() || quitting || people.locked ? null : sessionEpoch,
    async confirm({ restart, version, size }) {
      return ask({
        kind: restart ? 'restart' : 'update', size: Math.ceil(size / 1048576),
        cancel: 'Later', accept: restart ? 'Restart and update' : 'Download',
        title: restart ? 'Restart to install Relay ' + version + '?' : 'Download Relay ' + version + '?',
        detail: restart ? 'Save your drafts first. Relay will close, install the update and reopen.'
          : 'You can keep using Relay while the update downloads from GitHub.'
      });
    },
    async beforeInstall() {
      // Save before handing off to NSIS. The normal before-quit handler does the final
      // flush and closes Chrome helpers only once the updater actually requests a quit.
      saveSettings();
      if (!await sessionPersistence.flush()) throw Error('Could not save sessions');
    }
  });
}

function updateMenuItems() {
  if (!updates) return [];
  const { phase, version, percent } = updates.state;
  const labels = {
    idle: 'Check for updates…', checking: 'Checking for updates…',
    available: 'Download Relay ' + version + '…', downloading: 'Downloading update · ' + percent + '%',
    ready: 'Restart to update…', verifying: 'Verifying update…', installing: 'Installing update…'
  };
  return [{ label: labels[phase], enabled: ['idle', 'available', 'ready'].includes(phase), click: () => {
    if (people.locked || phase !== updates.state.phase) return;
    showWindow();
    void updates.act();
  } }];
}

function showMenu() {
  const label = accounts.get(activeId)?.label;
  // Chrome zooms its own pages (Ctrl and the wheel), and its login is the user's everyday one.
  const ours = !!label && !accounts.get(activeId).docked;
  const zoom = zoomPercent();
  Menu.buildFromTemplate([
    { label: `Reload ${label || 'tab'}`, enabled: !!label, accelerator: 'CmdOrCtrl+R', click: reloadAccount },
    { label: 'Linking help', click: showHelp },
    { type: 'separator' },
    { label: 'Zoom in', enabled: ours, accelerator: 'CmdOrCtrl+Plus', click: () => adjustZoom(0.1) },
    { label: 'Zoom out', enabled: ours, accelerator: 'CmdOrCtrl+-', click: () => adjustZoom(-0.1) },
    { label: zoom && zoom !== 100 ? `Actual size, 100% (now ${zoom}%)` : 'Actual size, 100%', enabled: ours, accelerator: 'CmdOrCtrl+0', click: () => adjustZoom(0) },
    { type: 'separator' },
    { label: 'Move tab left', enabled: !!label && tabOrder()[0] !== activeId, click: () => moveActiveTab(-1) },
    { label: 'Move tab right', enabled: !!label && tabOrder().at(-1) !== activeId, click: () => moveActiveTab(1) },
    { label: 'Add or remove apps…', click: () => setEditing(true, 'apps') },
    { label: 'Notifications…', click: () => setEditing(true, 'notifications') },
    { label: 'Themes…', click: () => setEditing(true, 'themes') },
    { label: 'Sessions…', click: () => setEditing(true, 'sessions') },
    { label: 'AI access…', click: showAISettings },
    { type: 'separator' },
    { label: 'Open downloads folder', click: () => shell.openPath(app.getPath('downloads')) },
    { label: `Reset ${label || 'tab'} login…`, enabled: ours, click: resetAccount },
    { type: 'separator' },
    ...updateMenuItems(),
    ...startupMenuItems(),
    { label: 'Quit Relay', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() }
  ]).popup({ window: win });
}

// Right-clicking a tab.
function showTabMenu(id) {
  if (!tabOrder().includes(id)) return;
  const { title } = accounts.get(id);
  Menu.buildFromTemplate([
    { label: `Remove ${title} from the bar`, enabled: appBar.siteOrder(workspace).some((site) => site !== id), click: () => { setOnBar(id, false); setStatus(`${title} is off the bar. Bring it back in Settings → Apps. You’re still signed in.`); } },
    { type: 'separator' },
    { label: 'Add or remove apps…', click: () => setEditing(true, 'apps') }
  ]).popup({ window: win });
}

function buildTrayMenu() {
  if (people.locked) return Menu.buildFromTemplate([
    { label: 'Unlock Relay', click: showWindow },
    { label: 'Quit Relay', click: () => app.quit() }
  ]);
  return Menu.buildFromTemplate([
    { label: 'Open Relay', click: showWindow },
    ...(people.enabled ? [{ label: 'Lock Relay', click: lockRelay }] : []),
    { type: 'separator' },
    ...orderedAccounts().map((account) => ({ label: `${account.label}${account.unread ? ` (${account.unread})` : ''}`, click: () => showAccount(account.id) })),
    { type: 'separator' },
    { label: 'AI access…', click: showAISettings },
    ...updateMenuItems(),
    ...startupMenuItems(),
    { label: 'Quit Relay', click: () => app.quit() }
  ]);
}

function createTray() {
  // On a Mac the Dock icon does the tray's job: its badge counts unread messages, a click
  // reopens the window and its menu jumps to a tab.
  if (IS_MAC) return;
  try {
    tray = new Tray(TRAY_ICON_PATH);
  } catch (error) {
    console.error('Could not create the tray icon:', error.message);
    return;
  }
  tray.setToolTip('Relay');
  tray.on('click', showWindow);
  tray.on('right-click', () => tray.popUpContextMenu(buildTrayMenu()));
}

function paintLockFrame() {
  if (!win || win.isDestroyed()) return;
  const dark = nativeTheme.shouldUseDarkColors;
  const color = dark ? '#151719' : '#f8f9f7';
  win.setBackgroundColor(color);
  if (!IS_MAC) win.setTitleBarOverlay({ color, symbolColor: dark ? '#eff1ef' : '#27312e', height: 40 });
}

// Closing a focused tab can leave the window active with no keyboard target.
// Only return focus to the lock page when Relay itself is in the foreground.
function focusLockPage() {
  if (!people.locked || !win || win.isDestroyed() || !win.isVisible() || win.isMinimized() || !win.isFocused()) return;
  const page = win.webContents;
  if (page.getURL() === LOCK_URL && !page.isFocused()) page.focus();
}

// Locking removes every native surface, including docked Chrome and tooltips.
// A lock document gets its own IPC allowlist and no account state.
function showLock() {
  Menu.setApplicationMenu(null);
  if (IS_MAC) {
    app.dock?.setMenu(Menu.buildFromTemplate([]));
    app.dock?.setBadge('');
  }
  win.setTitle('Relay · Locked');
  tray?.setToolTip('Relay · Locked');
  paintLockFrame();
  return win.loadURL(LOCK_URL).then(() => {
    if (!people.locked || !win || win.isDestroyed()) return;
    win.webContents.navigationHistory.clear();
    focusLockPage();
  });
}

function lockRelay(requested) {
  if (!win || win.isDestroyed() || !people.enabled) return;
  closeModeMenu();
  if (people.locked) {
    sessionEpoch++;
    people.lock(); // Also cancel an unlock in progress on suspend.
    win.webContents.send('duo:clear-pin');
    return;
  }
  clearTimeout(savingTimer);
  saveSettings();
  // Only Settings → Switch has already asked which person to unlock.
  preferredPerson = typeof requested === 'string' ? requested : undefined;
  people.lock();
  sessionEpoch++;
  prompts.cancelAll();
  restoreSiteFocus = false;
  connectingAI?.abort();
  win.webContents.send('duo:cover');
  clearTimeout(statusTimer);
  clearTimeout(themeTimer);
  clearTimeout(tipTimer);
  deniedMedia.clear();
  setDockShortcuts(false);
  dockInFront = null;
  stopAI();
  browserHistory = null;
  historyOpen = false;
  const old = [...accounts.values()];
  accounts.clear();
  for (const account of old) {
    account.asleep = true;
    cancelAlerts(account);
    clearTimeout(account.clearTimer);
    account.dock?.hide();
    closeView(account);
  }
  if (tipView) {
    win.contentView.removeChildView(tipView);
    tipView.webContents.close();
    tipView = null;
  }
  draining = Promise.all([sessionPersistence.flush(), finishDocks()]);
  docks = null;
  ownDocks = new Map();
  editing = false;
  mode = 'normal';
  transientStatus = '';
  settingsPage = 'apps';
  activeId = null;
  if (win.isFullScreen()) win.setFullScreen(false);
  void showLock().catch(error => {
    console.error('Could not display the lock screen', error);
    win?.hide();
  });
}

async function openSession() {
  const epoch = sessionEpoch;
  setApplicationMenu();
  browserHistory = createHistory({ file: path.join(people.folder, 'browser-history.json'), home: ACCOUNTS.find((account) => account.anySite).url });
  for (const definition of ACCOUNTS) registerAccount(definition);
  for (const account of orderedAccounts()) {
    if (!account.docked && shouldLoad(account)) wake(account);
  }
  tipReady = createTipView().catch((error) => console.error('Could not load the tooltips:', error.message));
  layoutViews();
  try {
    await win.loadURL(SHELL_URL);
  } catch (error) {
    if (epoch === sessionEpoch) throw error;
    return;
  }
  if (epoch !== sessionEpoch || !win || win.isDestroyed()) return;
  win.webContents.navigationHistory.clear();
  // Settings may already have turned AI access on while the window loaded; restarting it would
  // drop a request already under way.
  if (!aiBridge) startAI();
  if (accounts.get(activeId)?.docked && win.isVisible()) wake(accounts.get(activeId));
  publish();
}

async function profileAction(action, data) {
  const epoch = sessionEpoch;
  if (action === 'unlock' || action === 'recover') await draining;
  if (epoch !== sessionEpoch) return 'Session changed.';
  let result;
  try { result = await people.request(action, data); }
  catch { return 'Could not save your profile. Please try again.'; }
  if (epoch !== sessionEpoch) return 'Session changed.';
  if (typeof result === 'string' || action === 'recover') return result;
  if (action === 'issueRecovery') {
    publish(); // Publish only the enabled flag. The code goes to the requester once.
    return result;
  }
  if (action === 'unlock') {
    readSettings();
    refreshTheme(true);
    void openSession().catch(() => lockRelay());
  } else if (action === 'setup') {
    // Reopen under the new Chrome profile before any other person can use Relay.
    lockRelay();
  } else {
    if (action === 'disable') {
      setApplicationMenu();
      settings.aiAccess = ai.preferences(settings, aiProfile());
      changeAI('mode', 'off');
    }
    publish();
  }
}

function setApplicationMenu() {
  const labels = Object.fromEntries(ACCOUNTS.map((account) => [account.id, account.label]));
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [...tabOrder().map((id, index) => ({ label: labels[id], ...(index < 9 ? { accelerator: `CmdOrCtrl+${index + 1}` } : {}), click: () => showAccount(id) })), { type: 'separator' }, IS_MAC ? { role: 'close' } : { role: 'quit' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ label: 'Reload account', accelerator: 'CmdOrCtrl+R', click: reloadAccount }, { label: 'Next account', accelerator: 'Ctrl+Tab', click: () => switchAccount(nextAccountId(1)) }, { label: 'Previous account', accelerator: 'Ctrl+Shift+Tab', click: () => switchAccount(nextAccountId(-1)) }, { type: 'separator' }, { label: 'Zoom in', accelerator: 'CmdOrCtrl+Plus', click: () => adjustZoom(0.1) }, { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: () => adjustZoom(-0.1) }, { label: 'Actual size', accelerator: 'CmdOrCtrl+0', click: () => adjustZoom(0) }, { role: 'togglefullscreen' }] },
    ...(IS_MAC ? [{ role: 'windowMenu' }] : []),
    { label: 'Help', submenu: [{ label: 'Link your accounts', click: showHelp }] }
  ];
  if (people.enabled) template.find(item => item.label === 'File').submenu.unshift(
    { label: 'Lock Relay', accelerator: 'CmdOrCtrl+Shift+L', click: lockRelay }, { type: 'separator' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  if (IS_MAC) app.dock?.setMenu(Menu.buildFromTemplate(tabOrder().map((id) => ({ label: labels[id], click: () => showAccount(id) }))));
}

async function createWindow() {
  exitFlushPromise = undefined;
  exitFlushed = false;
  quitPending = false;
  readSettings();
  const bounds = settings.bounds || {};
  refreshTheme(true);
  const theme = THEMES[frameMode()];
  win = new BrowserWindow({
    width: Math.max(960, Math.min(bounds.width || 1380, 2400)),
    height: Math.max(680, Math.min(bounds.height || 920, 1600)),
    minWidth: 960, minHeight: 680,
    title: 'Relay', backgroundColor: frameColor(),
    icon: ICON_PATH,
    show: false, autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    // macOS keeps its traffic lights, centred in the 36 px title row; Windows gets an overlay.
    ...(IS_MAC ? { trafficLightPosition: { x: 16, y: 11 } } : { titleBarOverlay: { color: frameColor(), symbolColor: theme.symbols, height: 40 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  readSystemMode = watchSystemMode(win, needsSystemMode, mode => {
    if (people.locked || mode === systemMode) return;
    systemMode = mode;
    applyTheme();
    publish();
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== (people.locked ? LOCK_URL : SHELL_URL)) event.preventDefault();
  });
  win.on('resize', () => { closeModeMenu(); layoutViews(); queueSave(); });
  // Maximizing can settle a moment later, two pixels taller, without another 'resize'.
  win.contentView.on('bounds-changed', layoutViews);
  win.on('move', () => { if (accounts.get(activeId)?.docked) layoutViews(); queueSave(); });
  win.on('show', () => { if (accounts.get(activeId)?.docked) wake(accounts.get(activeId)); layoutViews(); });
  win.on('hide', () => { closeModeMenu(); prompts.cancelAll(); layoutViews(); });
  win.webContents.on('render-process-gone', prompts.cancelAll);
  win.on('restore', layoutViews);
  win.on('maximize', queueSave);
  win.on('unmaximize', queueSave);
  win.on('enter-full-screen', layoutViews);
  win.on('leave-full-screen', layoutViews);
  for (const event of ['focus', 'show', 'restore']) win.on(event, focusLockPage);
  win.on('focus', () => {
    markSeen();
    updates?.onFocus();
  });
  win.on('blur', () => { closeModeMenu(); void sessionPersistence.flush(); });
  win.on('minimize', () => { if (people.minimize) lockRelay(); else void sessionPersistence.flush(); });
  const saveForWindowsShutdown = () => {
    quitting = true;
    clearTimeout(savingTimer);
    saveSettings();
    void finishDocks();
    void sessionPersistence.flush();
  };
  // These events run on Windows restart/logoff, when before-quit may not run.
  // Do not block or cancel the user's Windows shutdown.
  win.on('query-session-end', saveForWindowsShutdown);
  win.on('session-end', saveForWindowsShutdown);
  const closingWindow = win;
  let closePending = false;
  win.on('close', (event) => {
    // The overlay loses its webContents before the window's 'closed' event.
    closeModeMenu();
    if (!quitting && (tray || IS_MAC)) {
      // Keep running in the tray so notifications keep arriving.
      event.preventDefault();
      hideToTray();
      return;
    }
    if (!exitFlushed) {
      event.preventDefault();
      if (!closePending) {
        closePending = true;
        void flushBeforeExit().then(() => { if (!closingWindow.isDestroyed()) closingWindow.close(); });
      }
      return;
    }
    for (const account of accounts.values()) {
      const contents = account.view?.webContents;
      if (contents && !contents.isDestroyed()) contents.close();
    }
    if (tipView && !tipView.webContents.isDestroyed()) tipView.webContents.close();
  });
  win.on('closed', () => {
    prompts.cancelAll();
    stopAI();
    for (const account of accounts.values()) {
      clearTimeout(account.alertTimer);
      clearTimeout(account.clearTimer);
    }
    clearTimeout(tipTimer);
    clearTimeout(themeTimer);
    readSystemMode = null;
    win = null;
    tipView = null;
    docks = null;
    ownDocks = new Map();
    accounts.clear();
  });
  if (people.locked) await showLock();
  else await openSession();
  if (launchHidden && (tray || IS_MAC)) {
    pendingMaximize = !!settings.maximized;
  } else {
    if (settings.maximized) win.maximize();
    win.show();
  }
  launchHidden = false;
  publish();
}

function registerIPC() {
  function handle(channel, handler, locked = false) {
    ipcMain.handle(channel, (event, ...args) => {
      if (people.locked !== locked || !win || event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== (locked ? LOCK_URL : SHELL_URL)) {
        throw new Error('Untrusted IPC sender');
      }
      return handler(...args);
    });
  }
  handle('duo:people', () => ({ people: people.list(), preferred: preferredPerson }), true);
  handle('duo:unlock', data => profileAction('unlock', data), true);
  handle('duo:recover', data => profileAction('recover', data), true);
  handle('duo:profile', profileAction);
  handle('duo:lock', lockRelay);
  handle('duo:state', getState);
  handle('duo:update', () => updates?.act());
  handle('duo:answer-prompt', prompts.answer);
  handle('duo:workspace', switchWorkspace);
  handle('duo:notifications', setNotifications);
  handle('duo:switch', (id) => { switchAccount(id); return getState(); });
  handle('duo:reorder', (ids) => { reorderTabs(ids); return getState(); });
  handle('duo:group-apps', setGroupApps);
  handle('duo:memory-saver', setMemorySaver);
  handle('duo:sleep-background', sleepBackgroundApps);
  handle('duo:set-mode', setMode);
  handle('duo:mode-menu', openModeMenu);
  ipcMain.on('duo:mode-choice', (event, choice, focus) => {
    if (!finishModeMenu || people.locked || event.sender !== tipView?.webContents ||
        event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== TIP_URL) return;
    closeModeMenu(focus === 'next' || focus === 'previous' ? focus : 'button');
    if (choice) setMode(choice);
  });
  handle('duo:reload', reloadAccount);
  handle('duo:browse', browse);
  handle('duo:go', go);
  handle('duo:history', historyAction);
  handle('duo:signed-in', doneSigningIn);
  handle('duo:zoom', (step) => { if ([-1, 0, 1].includes(step)) adjustZoom(step / 10); });
  handle('duo:help', showHelp);
  handle('duo:menu', showMenu);
  handle('duo:tip', showTip);
  handle('duo:tab-menu', showTabMenu);
  handle('duo:edit', setEditing);
  handle('duo:ai', changeAI);
  handle('duo:connect-ai', client => connectAI(client));
  handle('duo:login-ai', client => connectAI(client, true));
  handle('duo:copy-ai', copyAISetup);
  handle('duo:theme', setTheme);
  handle('duo:theme-schedule', setThemeSchedule);
  handle('duo:site-mode', setSiteMode);
  handle('duo:theme-motion', setThemeMotion);
  handle('duo:on-bar', setOnBar);
  // A docked Chrome window covers the tooltips, so it makes room for each one.
  ipcMain.on('duo:tip-drawn', (event, { x, y, width, height, menu }) => {
    if (event.sender === tipView?.webContents && !!finishModeMenu === !!menu) {
      accounts.get(activeId)?.dock?.cut({ x, y: TIP_TOP + y, width, height, radius: menu ? 16 : 8 });
    }
  });
  // Sent by service-preload.cjs when a site shows or clicks one of its own notifications.
  ipcMain.on('duo:notification', (event, kind) => {
    const account = [...accounts.values()].find((candidate) => candidate.view?.webContents === event.sender);
    if (!account || event.senderFrame !== event.sender.mainFrame || !isAccountURL(account, event.senderFrame?.url)) return;
    if (!canNotify(account.id)) return;
    if (kind === 'show') account.nativeShownAt = Date.now();
    else if (kind === 'click') showAccount(account.id);
  });
  // Sent by service-preload.cjs when a site sets its app badge; only Telegram's and Outlook's count.
  ipcMain.on('duo:badge', (event, count) => {
    const account = [...accounts.values()].find((candidate) => candidate.view?.webContents === event.sender);
    if (!account?.badgeUnread || event.senderFrame !== event.sender.mainFrame || !isAccountURL(account, event.senderFrame?.url)) return;
    if (!Number.isSafeInteger(count) || count < 0) return;
    // Outlook sets the same flag again for each new mail, and each one deserves its notification.
    if (account.badgeDot && count) account.seen = 0;
    else if (count === account.unread) return;
    setUnread(account, count);
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('before-quit', (event) => {
    quitting = true;
    closeModeMenu();
    prompts.cancelAll();
    if (exitFlushed) return;
    event.preventDefault();
    if (!quitPending) {
      quitPending = true;
      void flushBeforeExit().then(() => app.quit());
    }
  });
  app.on('will-quit', () => {
    clearInterval(idleTimer);
    connectingAI?.abort();
    updates?.stop();
    stopAI();
    sessionPersistence.stop();
    clearTimeout(savingTimer);
    clearTimeout(statusTimer);
  });
  app.on('second-instance', showWindow);
  app.whenReady().then(async () => {
    // Development and test runs (plain electron.exe) get their own ID. Sharing the installed
    // app's ID let Windows show electron.exe's icon on the installed app's taskbar button.
    app.setAppUserModelId(app.isPackaged ? APP_ID : `${APP_ID}.dev`);
    if (IS_MAC && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin) launchHidden = true;
    sessionPersistence.track(session.defaultSession);
    sessionPersistence.start();
    people = createPeople(app.getPath('userData'));
    powerMonitor.on('lock-screen', lockRelay);
    powerMonitor.on('suspend', () => {
      if (people.enabled) lockRelay();
      else { saveSettings(); void sessionPersistence.flush(); }
    });
    powerMonitor.on('resume', () => { if (win && !people.locked) refreshTheme(); });
    idleTimer = setInterval(() => {
      if (people.idle && powerMonitor.getSystemIdleTime() >= people.idle) lockRelay();
    }, 1000);
    nativeTheme.on('updated', () => {
      if (people.locked) return paintLockFrame();
      applyTheme();
      publish();
    });
    updates = setupUpdates();
    createTray();
    registerIPC();
    await createWindow();
    updates?.start();
    if (!people.locked && app.isPackaged && ['win32', 'darwin'].includes(process.platform)) setOpenAtLogin(settings.openAtLogin !== false);
    // A Dock click reopens the hidden window.
    app.on('activate', () => {
      if (win && !win.isDestroyed()) showWindow();
      else createWindow().catch(console.error);
    });
  }).catch((error) => { dialog.showErrorBox('Relay couldn’t start', error.message); app.quit(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
