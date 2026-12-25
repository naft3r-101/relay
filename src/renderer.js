'use strict';

const $ = (id) => document.getElementById(id);
const tablist = document.querySelector('[role=tablist]');
const tabFrame = $('tab-frame');
const tabsOnBar = () => [...tablist.querySelectorAll('[data-account]:not([hidden])')];
const tabIds = () => tabsOnBar().map((tab) => tab.dataset.account);
const tips = {
  shopping: ['Your own shopping session.', 'Amazon Shopping opens here with a separate login. Use the arrows below to go back and forward.'],
  browser: ['Go anywhere.', 'Type an address or a search in the field below the page. Sites can’t use your camera, microphone or notifications here, and Google won’t sign you in.'],
  browserInChrome: ['Go anywhere.', 'Type an address or a search in the field below the page. Browser runs in a Chrome of Relay’s own, apart from yours. To sign in with Google or Apple, Relay offers to reopen it first.'],
  whatsapp: ['Your phone makes the introduction.', 'Open Linked devices on your phone, then scan the QR code here.'],
  meta: ['Log in once.', 'Use your Facebook or Instagram login. This tab keeps you signed in, even after a restart.'],
  linkedin: ['Sign in once.', 'Use your LinkedIn email and password. This tab keeps you signed in, even after a restart.'],
  telegram: ['Your phone makes the introduction.', 'In Telegram on your phone, open Settings → Devices → Add Device, then scan the QR code here.'],
  discord: ['Sign in once.', 'Use your Discord email and password, or scan the QR code with the Discord app on your phone. This tab keeps you signed in, even after a restart.'],
  stream: ['Sign in if you like.', 'Streams play right away. Use your username and password here: the Google, Apple and Amazon buttons can’t sign this tab in.'],
  reddit: window.duo.platform === 'darwin'
    ? ['Sign in if you like.', 'Reddit works right away. To sign in, use your Reddit username or email and password: the Google and Apple buttons can’t sign this tab in.']
    : ['Sign in once.', 'Reddit runs in a Chrome of Relay’s own, apart from yours. For Google or Apple, Relay offers to reopen it first. You stay signed in.'],
  youtube: ['The same login as Chrome.', 'YouTube runs in your own Chrome here, so you’re signed in if you are there.'],
  gmail: ['The same login as Chrome.', 'Gmail runs in your own Chrome here, so you’re signed in if you are there.'],
  fandango: ['The same login as Chrome.', 'Fandango runs in your own Chrome here, so you’re signed in if you are there. Use the arrows below to go back and forward.'],
  yahoo: ['Sign in once.', 'Press Sign in, then use your Yahoo email and password. Sign in with Google can’t sign this tab in.'],
  outlook: ['Sign in once.', 'Use your Outlook, Hotmail or Microsoft 365 email. This tab keeps you signed in, even after a restart.']
};
// Shortcuts follow the platform: ⌘1 and ⌘R on a Mac, Ctrl+1 and Ctrl+R elsewhere.
const isMac = window.duo.platform === 'darwin';
const shortcutKeys = (key) => [isMac ? '⌘' : 'Ctrl', String(key)];
const ariaShortcut = (key) => `${isMac ? 'Meta' : 'Control'}+${key}`;
document.documentElement.classList.toggle('mac', isMac);
$('reload').setAttribute('aria-keyshortcuts', ariaShortcut('R'));
let state;
let drag;
// A drag only reorders; it must not also open the tab when the pointer is released.
let suppressClick = false;

// Outlook says only that there is new mail, not how many (badgeDot): a plain dot, no number.
const unreadText = ({ unread, badgeDot }) => (!unread ? '' : badgeDot ? 'new mail' : `${unread} unread`);
function tabNote(account) {
  if (account.external) return 'opens in Chrome';
  if (state.memorySaver && account.asleep && !account.docked) return 'sleeping';
  return unreadText(account);
}

// Category dividers and the compact bar change the distances between tabs.
// Measure the final slot, ignoring any temporary drag or slide transform.
function positionUnderline() {
  const tab = tabFrame.parentElement;
  if (drag?.moved || tab.getAttribute('aria-selected') !== 'true') return;
  tablist.style.setProperty('--selected-center', `${tab.offsetLeft + tab.offsetWidth / 2}px`);
}
new ResizeObserver(positionUnderline).observe(tablist);

function renderVersion({ appVersion, update }) {
  const button = $('app-version');
  const notice = $('update-notice');
  const phase = update?.phase;
  const version = 'Relay v' + appVersion;
  const label = {
    available: 'Update available', downloading: 'Downloading ' + update?.percent + '%',
    ready: 'Restart to update', verifying: 'Verifying…', installing: 'Installing…'
  }[phase];
  const action = phase === 'available' ? 'Download Relay ' + update.version
    : phase === 'ready' ? 'Restart and install Relay ' + update.version : '';
  const caption = phase === 'checking' ? version + ' · Checking…' : version;
  if (button.textContent !== caption) button.textContent = caption;
  button.disabled = phase !== 'idle' && !action;
  button.title = action || (phase === 'idle' ? 'Check for updates' : '');
  button.setAttribute('aria-label', button.title ? version + ' · ' + button.title : caption);

  notice.hidden = !label;
  if (!label) return;
  notice.disabled = !action;
  notice.title = action;
  notice.classList.toggle('restart', phase === 'ready' || phase === 'installing' || phase === 'verifying');
  const text = notice.querySelector('span');
  if (text.textContent !== label) text.textContent = label;
}

function render(next) {
  renderVersion(next);
  renderPrompt(next.prompt);
  if (state && (state.activeWorkspace !== next.activeWorkspace || state.mode !== next.mode)) {
    hideTip();
    if (drag) {
      drag.tab.classList.remove('dragging');
      drag.tab.style.transform = '';
      drag = undefined;
      suppressClick = true;
    }
  }
  const previous = state;
  const switched = previous && previous.activeId !== next.activeId;
  state = next;
  const active = state.accounts.find((account) => account.id === state.activeId);
  // Only an intentionally empty bar can render without a selected app.
  if (!active && state.activeId !== null) return;
  const order = state.accounts.map((account) => account.id);
  if (previous?.mode !== state.mode) {
    const button = $('focus-mode');
    const { label, icon } = relayModes[state.mode];
    button.dataset.mode = state.mode;
    button.setAttribute('aria-label', 'Mode, ' + label);
    button.querySelector('.mode-label').textContent = label;
    button.querySelector('path').setAttribute('d', icon);
    $('focus-status').textContent = state.mode === 'dnd' ? 'Do Not Disturb · Alerts paused' : 'Focus · Personal alerts silenced';
    $('focus-status').hidden = state.mode === 'normal';
    $('switch-hint').hidden = state.mode !== 'normal';
  }
  $('focus-empty').hidden = state.editing || !!active;
  $('reload').disabled = !active;
  $('site-nav').hidden = !state.browse;
  $('site-back').disabled = !state.browse?.back;
  $('site-forward').disabled = !state.browse?.forward;
  // The Browser tab's address field, left alone while the user types in it.
  const address = $('address');
  address.hidden = typeof state.browse?.address !== 'string';
  if (document.activeElement !== address || !document.hasFocus()) address.value = state.browse?.address ?? '';
  // Signing in, Chrome is on its own: Relay can't see its address until the user is done.
  address.placeholder = state.browse?.apart ? 'Signing in. Type an address to carry on.' : 'Search Google or type an address';
  $('signed-in').hidden = !state.browse?.apart;
  renderHistory(state);
  // The zoom shows only when the open tab isn't at 100%, with the way back one click away.
  const zoomed = !!state.zoom && state.zoom !== 100;
  $('zoom-control').hidden = !zoomed;
  if (zoomed) {
    $('zoom-level').textContent = `${state.zoom}%`;
    $('zoom-out').disabled = state.zoom <= 50;
    $('zoom-in').disabled = state.zoom >= 200;
  }
  tablist.hidden = !order.length;
  const title = $('active-title');
  const name = state.editing ? $('settings-title').textContent : active?.title || 'Focus';
  if (title.textContent !== name) {
    title.textContent = name;
    if (previous && motionEnabled()) {
      const direction = Math.sign(order.indexOf(state.activeId) - order.indexOf(previous.activeId));
      const translate = state.editing ? '0 -5px' : previous.editing ? '0 5px' : `${direction * 9}px 0`;
      title.animate([{ opacity: 0, translate }, { opacity: 1, translate: '0 0' }],
        { duration: 170, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  // The window's native title bar buttons share this base color.
  document.documentElement.style.setProperty('--frame', state.frame);
  for (const { id, category } of state.apps) {
    const tab = $(`tab-${id}`);
    tab.hidden = !order.includes(id);
    if (tab.hidden) {
      tab.setAttribute('aria-selected', 'false');
      tab.tabIndex = -1;
      tab.removeAttribute('aria-keyshortcuts');
    }
    tab.setAttribute('aria-description', category);
    document.body.classList.toggle(`${id}-active`, id === state.activeId);
  }
  for (const button of workspaceButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.workspace === state.activeWorkspace));
  }
  renderSettings(previous);
  renderSessions(state);
  renderAI(state);
  // Follow the saved tab order, unless the user is dragging a tab right now.
  if (!drag?.moved && order.join() !== tabIds().join()) {
    const focused = document.activeElement;
    for (const id of order) tablist.appendChild($(`tab-${id}`));
    if (focused?.dataset?.account) focused.focus();
  }
  if (!drag?.moved) renderDividers(order);
  state.accounts.forEach((account, index) => {
    const tab = $(`tab-${account.id}`);
    const selected = account.id === state.activeId;
    tab.setAttribute('aria-selected', String(selected));
    // Move the frame only when switching, so unread updates don't replay it.
    if (selected && tabFrame.parentElement !== tab) tab.prepend(tabFrame);
    tab.tabIndex = selected ? 0 : -1;
    // Ctrl+0 resets the zoom, so a tenth tab has no shortcut.
    if (index < 9) tab.setAttribute('aria-keyshortcuts', ariaShortcut(index + 1));
    else tab.removeAttribute('aria-keyshortcuts');
    const badge = $(`unread-${account.id}`);
    badge.hidden = !account.unread;
    // A tile has room for one digit; the tooltip and the spoken label carry the exact count.
    badge.textContent = account.badgeDot ? '' : account.unread > 9 ? '9+' : String(account.unread);
    badge.classList.toggle('dot', account.badgeDot);
    const note = tabNote(account);
    tab.setAttribute('aria-label', note ? `${account.label}, ${note}` : account.label);
  });
  positionUnderline();
  $('account-panel').setAttribute('aria-labelledby', state.editing ? 'settings-title' : active ? `tab-${active.id}` : 'focus-title');
  $('placeholder').hidden = state.editing || !active || (active.ready && !active.error);
  $('reload').classList.toggle('loading', !!active?.loading);
  $('status-dot').classList.toggle('error', !!active?.error);
  $('status-dot').classList.toggle('loading', !!active?.loading && !active.error);
  if (!active) {
    $('status-text').textContent = 'No visible apps';
    return;
  }
  // Play once at launch. Use the still image for later loads and retries.
  if (switched || $('placeholder').hidden || active.error) $('intro')?.remove();
  $('placeholder-eyebrow').hidden = !active.error;
  $('placeholder-eyebrow').textContent = `YOUR ${active.id.toUpperCase()} SPACE`;
  $('placeholder-title').textContent = active.error ? 'Let’s get you reconnected.' : 'Relay';
  $('placeholder-description').textContent = active.error || `Opening ${active.title}`;
  [$('tip-title').textContent, $('tip-text').textContent] = tips[active.kind === 'browser' && active.docked ? 'browserInChrome' : active.kind] || tips.whatsapp;
  $('loading-indicator').hidden = !!active.error;
  $('retry').hidden = !active.error;
  $('status-text').textContent = state.status || (active.error ? `${active.label} · Connection interrupted` : active.loading ? `Opening ${active.title}…` : active.media || active.mail || active.docked || ['shopping', 'browser'].includes(active.kind) ? active.title : `${active.title} Web`);
}

// Keep separators in fixed slots while the user drags icons across groups.
// Category names stay in Settings and in each tab's accessible description.
let dividerOrder;
function renderDividers(order) {
  const key = state.groupApps ? order.join() : null;
  if (key === dividerOrder) return;
  dividerOrder = key;
  tablist.closest('header').classList.toggle('grouped', state.groupApps);
  for (const divider of tablist.querySelectorAll('.tab-divider')) divider.remove();
  if (!state.groupApps) return;

  const visible = state.apps.filter(app => order.includes(app.id));
  let column = 1;
  for (const group of Object.values(Object.groupBy(visible, app => app.category))) {
    if (column > 1) {
      const divider = document.createElement('span');
      divider.className = 'tab-divider';
      divider.setAttribute('aria-hidden', 'true');
      divider.style.gridColumn = column++;
      tablist.prepend(divider);
    }
    column += group.length;
  }
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const motionEnabled = () => state.themeMotion && !reducedMotion.matches;
function renderMotion() {
  if (!state) return;
  const enabled = motionEnabled();
  document.documentElement.classList.toggle('motion', enabled);
  if (!enabled || document.hidden) settingsExit?.finish();
  document.documentElement.classList.toggle('play-scenes', enabled && !document.hidden && !state.fullScreenVideo);
  $('theme-motion').setAttribute('aria-checked', String(enabled));
  $('theme-motion').disabled = reducedMotion.matches;
  $('motion-note').hidden = !reducedMotion.matches;
}
reducedMotion.addEventListener('change', renderMotion);
document.addEventListener('visibilitychange', renderMotion);

const themeRadios = [...$('themes').querySelectorAll('input[name=theme]')];
const themeNames = new Map(themeRadios.map(radio => [radio.value, radio.labels[0].textContent.trim()]));
const slots = [];

function createScheduleSlot(index) {
  const row = document.createElement('div');
  row.className = 'schedule-slot';
  const time = document.createElement('relay-picker');
  time.setAttribute('label', `Start time ${index + 1}`);
  const theme = document.createElement('relay-picker');
  theme.setAttribute('label', `Scheduled theme ${index + 1}`);
  theme.options = [...themeNames];
  row.append(time, theme);
  $('schedule-slots').append(row);
  return { row, time, theme };
}

function renderThemeOptions() {
  const { themeSchedule, activeSlot } = state;
  $('site-mode').value = state.siteMode;
  $('theme-schedule').setAttribute('aria-checked', String(themeSchedule.enabled));
  $('manual-note').hidden = !themeSchedule.enabled;
  const note = themeSchedule.enabled
    ? `All workspaces · ${themeNames.get(state.activeTheme)} is active`
    : 'Use local times across all workspaces.';
  if ($('schedule-note').textContent !== note) $('schedule-note').textContent = note;
  themeSchedule.slots.forEach((slot, index) => {
    const { row, time, theme } = slots[index] ??= createScheduleSlot(index);
    row.setAttribute('aria-current', String(activeSlot === index));
    // An unread count, for example, can arrive while two start times are still the same.
    if (!$('schedule-error').hidden) return;
    time.removeAttribute('aria-invalid');
    if (time.value !== slot.time) {
      time.options = timesOfDay(slot.time);
      time.value = slot.time;
    }
    if (theme.value !== slot.theme) theme.value = slot.theme;
  });
}

function updateSchedule() {
  const next = slots.map(({ time, theme }) => ({ time: time.value, theme: theme.value }));
  const times = next.map(slot => slot.time);
  const invalid = times.map(time => times.indexOf(time) !== times.lastIndexOf(time));
  slots.forEach(({ time }, index) => time.setAttribute('aria-invalid', String(invalid[index])));
  const valid = !invalid.includes(true);
  $('schedule-error').hidden = valid;
  if (valid) run(() => window.duo.setThemeSchedule({ enabled: state.themeSchedule.enabled, slots: next }));
}

const settingsPages = [...document.querySelectorAll('.settings-head nav button')];
let settingsExit;

function clearSettingsExit() {
  settingsExit?.cancel();
  settingsExit = undefined;
  $('settings').inert = false;
}

// The native site covers Settings as soon as edit(false) reaches the main
// process. Let the panel leave first. A tab shortcut can still interrupt it.
async function closeSettings() {
  if (settingsExit || !state.editing) return;
  if (motionEnabled() && !document.hidden) {
    const panel = $('settings');
    settingsExit = panel.animate(
      [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -12px' }],
      { duration: 125, easing: 'cubic-bezier(.4,0,.8,.5)', fill: 'forwards' }
    );
    panel.inert = true;
    try {
      await settingsExit.finished;
    } catch (error) {
      if (error.name === 'AbortError') return; // A tab shortcut interrupted the exit.
      throw error;
    }
  }
  try {
    await window.duo.edit(false);
  } finally {
    clearSettingsExit();
  }
}

function renderSettings(previous) {
  const root = document.documentElement;
  root.dataset.mode = state.frameMode;
  // Unread counts and tab switches publish new state frequently. Keep the animation running.
  if (root.dataset.theme !== state.activeTheme) {
    root.dataset.theme = state.activeTheme;
    const scene = makeScene(state.activeTheme, 'frame');
    $('frame-scene').hidden = !scene;
    $('frame-scene').replaceChildren(...(scene ? [scene] : []));
    root.classList.toggle('has-scene', !!scene);
  }
  renderMotion();
  const panel = $('settings');
  const opened = !previous?.editing && state.editing;
  const selectedPage = $(state.settingsPage + '-page');
  const changed = previous?.settingsPage !== state.settingsPage;
  if (settingsExit && (!state.editing || changed)) clearSettingsExit();
  if (opened) panel.dataset.enter = 'top';
  else if (state.editing && changed) {
    const from = settingsPages.indexOf($(previous.settingsPage + '-page'));
    panel.dataset.enter = settingsPages.indexOf(selectedPage) > from ? 'right' : 'left';
  }
  panel.hidden = !state.editing;
  $('edit').setAttribute('aria-expanded', String(state.editing));
  for (const button of settingsPages) {
    const selected = button === selectedPage;
    button.setAttribute('aria-pressed', String(selected));
    $(button.getAttribute('aria-controls')).hidden = !state.editing || !selected;
  }
  if ($('themes').hidden) $('schedule-error').hidden = true;
  if (!state.editing) return;
  if (state.settingsPage === 'themes') {
    renderThemeOptions();
    for (const radio of themeRadios) {
      radio.checked = radio.value === state.theme;
      const preview = radio.nextElementSibling;
      if (preview.classList.contains('scene') && !preview.firstChild) preview.append(makeScene(radio.value, 'sample'));
    }
  } else if (state.settingsPage === 'notifications') renderNotifications();
  else if (state.settingsPage === 'apps') renderEditor();
  if (opened) selectedPage.focus();
}

// The page for choosing the bar's apps: one switch per app.
function renderEditor() {
  $('editor-title').textContent = 'Apps in ' + workspaceName();
  $('apps-hint').textContent = state.activeWorkspace === 'default'
    ? 'Turn off an app to stop it and its notifications. You’ll stay signed in.'
    : 'Show apps in this workspace. Other workspaces keep their own layouts.';
  $('apps-hint').hidden = state.focusMode;
  $('focus-hint').hidden = !state.focusMode;
  $('group-apps').setAttribute('aria-checked', String(state.groupApps));
  $('memory-saver').setAttribute('aria-checked', String(state.memorySaver));
  $('sleep-background').hidden = !state.memorySaver;
  $('sleep-background').disabled = !state.backgroundApps;
  $('order-hint').textContent = state.groupApps
    ? 'Drag icons to reorder them. Moving an icon across categories switches to a custom order.'
    : 'Drag icons on the bar to change their order. Turn on grouping to bring related apps together.';
  for (const [category, apps] of Object.entries(Object.groupBy(state.apps, app => app.category))) {
    let section = $(`category-${category}`);
    if (!section) {
      section = document.createElement('section');
      section.id = `category-${category}`;
      section.className = 'app-category';
      const heading = Object.assign(document.createElement('h3'), { id: `heading-${category}`, textContent: category });
      section.setAttribute('aria-labelledby', heading.id);
      heading.append(document.createElement('span'));
      section.append(heading);
      $('app-list').append(section);
    }
    section.querySelector('h3 span').textContent = `${apps.filter(app => app.onBar).length} of ${apps.length}`;
    for (const app of apps) renderAppRow(section, app);
  }
}

function appSwitch({ id, title, external }, prefix) {
  const row = document.createElement('button');
  row.id = prefix + '-' + id;
  row.className = 'app-row';
  row.setAttribute('role', 'switch');
  // Each copy of a logo needs its own gradients, even with the original tab hidden.
  const icon = $('tab-' + id).querySelector('.tab-icon').cloneNode(true);
  icon.innerHTML = icon.innerHTML.replaceAll('tile-', prefix + '-tile-');
  const name = Object.assign(document.createElement('span'), { className: 'app-name', textContent: title });
  if (external) name.append(Object.assign(document.createElement('small'), { textContent: 'Opens in Chrome' }));
  const knob = Object.assign(document.createElement('span'), { className: 'switch' });
  knob.setAttribute('aria-hidden', 'true');
  row.append(icon, name, knob);
  return row;
}

function renderNotifications() {
  $('notifications-title').textContent = workspaceName() + ' notifications';
  $('allow-notifications').setAttribute('aria-checked', String(state.notifications));
  const help = {
    dnd: 'Do Not Disturb pauses all Relay alerts. Your choices are saved for Normal mode.',
    focus: 'Focus silences personal and entertainment alerts without changing these switches.',
    normal: state.memorySaver
      ? 'Memory saver is on. Open an app in this workspace to start its alerts and badges.'
      : 'Only apps in this workspace can notify you. Unread badges stay on.'
  };
  $('notification-help').textContent = state.notifications
    ? help[state.mode] : 'Desktop alerts are off. Your app choices and unread badges are saved.';
  // An external app's alerts come from Chrome, not Relay.
  for (const app of state.apps.filter(app => !app.external && !app.docked)) {
    const { id, onBar, notifications } = app;
    let row = $('notify-' + id);
    if (!row) {
      row = appSwitch(app, 'notify');
      row.addEventListener('click', () => run(() => window.duo.setNotifications(row.getAttribute('aria-checked') !== 'true', id)));
      $('notification-list').append(row);
    }
    row.hidden = !onBar;
    row.disabled = !state.notifications;
    row.setAttribute('aria-checked', String(notifications));
  }
}

function renderAppRow(section, app) {
  const { id, external, onBar } = app;
  let row = $('app-' + id);
  if (!row) {
    row = appSwitch(app, 'app');
    row.addEventListener('click', () => { if (row.getAttribute('aria-disabled') !== 'true') run(() => window.duo.setOnBar(id, row.getAttribute('aria-checked') !== 'true')); });
    section.append(row);
  }
  row.setAttribute('aria-checked', String(onBar));
  // The bar keeps at least one app that shows in this window, even one hidden by Focus.
  row.setAttribute('aria-disabled', String(onBar && !external && !state.apps.some(other => other.onBar && !other.external && other.id !== id)));
}

function run(action) {
  Promise.resolve().then(action).catch((error) => {
    console.error(error);
    $('status-text').textContent = 'Something went wrong. Please try again.';
  });
}

// Tooltips. The first waits a moment; moving on to the next button shows its tooltip at once.
const TIP_DELAY = 400;
const TIP_LINGER = 90;
let tipTimer;
let tipFor;

function tipContent(button) {
  const index = state?.accounts.findIndex((account) => account.id === button.dataset.account);
  if (index >= 0) {
    const account = state.accounts[index];
    return { name: account.title, note: tabNote(account), keys: index < 9 ? shortcutKeys(index + 1) : [] };
  }
  if (button.id === 'reload') return { name: 'Reload this tab', keys: shortcutKeys('R') };
  if (button.id === 'menu') return { name: 'More options', keys: [] };
  if (button.id === 'edit') return { name: 'Settings', keys: [] };
  // In a wide window this button spells out its own name.
  return button.id === 'help' && matchMedia('(max-width:1150px)').matches ? { name: 'Linking help', keys: [] } : null;
}

function showTip(button) {
  clearTimeout(tipTimer);
  const content = tipContent(button);
  if (!content || drag) return hideTip();
  tipTimer = setTimeout(() => {
    if (!button.isConnected || drag) return;
    tipFor = button;
    const { left, width } = button.getBoundingClientRect();
    run(() => window.duo.tip({ ...content, x: left + width / 2, windowWidth: innerWidth }));
  }, tipFor ? 0 : TIP_DELAY);
}

function hideTip(linger = 0) {
  clearTimeout(tipTimer);
  if (!tipFor) return;
  tipTimer = setTimeout(() => { tipFor = undefined; run(() => window.duo.tip(null)); }, linger);
}

// Slide a tab from where it was drawn to its new place after the DOM moved it.
function slide(tab, fromLeft) {
  const delta = fromLeft - tab.getBoundingClientRect().left;
  if (!delta) return;
  tab.style.transition = 'none';
  tab.style.transform = `translateX(${delta}px)`;
  tab.getBoundingClientRect();
  tab.style.transition = '';
  tab.style.transform = '';
}

function startDrag(event) {
  const tab = event.target.closest('[data-account]');
  if (!tab || event.button !== 0) return;
  suppressClick = false;
  drag = { tab, pointerId: event.pointerId, startX: event.clientX, grab: event.clientX - tab.getBoundingClientRect().left, shift: 0, moved: false };
}

function moveDrag(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.moved) {
    if (Math.abs(event.clientX - drag.startX) < 6) return;
    drag.moved = true;
    drag.tab.setPointerCapture(event.pointerId);
    drag.tab.classList.add('dragging');
  }
  const bounds = tablist.getBoundingClientRect();
  const x = Math.min(bounds.right - 1, Math.max(bounds.left + 1, event.clientX));
  // Swap with a neighbour once the pointer passes its middle.
  for (const other of tabsOnBar()) {
    if (other === drag.tab) continue;
    const rect = other.getBoundingClientRect();
    const middle = rect.left + rect.width / 2;
    const after = drag.tab.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
    if ((after && x > middle) || (!after && x < middle)) {
      tablist.insertBefore(drag.tab, after ? other.nextSibling : other);
      slide(other, rect.left);
    }
  }
  const natural = drag.tab.getBoundingClientRect().left - drag.shift;
  drag.shift = x - drag.grab - natural;
  drag.tab.style.transform = `translateX(${drag.shift}px)`;
}

function endDrag(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const { tab, moved } = drag;
  drag = undefined;
  if (!moved) return;
  suppressClick = true;
  const drawnLeft = tab.getBoundingClientRect().left;
  tab.classList.remove('dragging');
  tab.style.transform = '';
  slide(tab, drawnLeft);
  const order = tabIds();
  if (order.join() !== state.accounts.map((account) => account.id).join()) run(() => window.duo.reorder(order));
}

function moveWithKeyboard(tab, step) {
  const order = tabIds();
  const from = order.indexOf(tab.dataset.account);
  const to = from + step;
  if (to < 0 || to >= order.length) return;
  [order[from], order[to]] = [order[to], order[from]];
  run(async () => { render(await window.duo.reorder(order)); tab.focus(); });
}

tablist.addEventListener('pointerdown', startDrag);
window.addEventListener('pointermove', moveDrag);
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

for (const tab of tablist.querySelectorAll('[data-account]')) {
  tab.addEventListener('click', () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    run(() => window.duo.switchAccount(tab.dataset.account));
  });
  tab.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    hideTip();
    run(() => window.duo.tabMenu(tab.dataset.account));
  });
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if ((event.ctrlKey || (isMac && event.metaKey)) && event.shiftKey && event.key.startsWith('Arrow')) {
      moveWithKeyboard(tab, event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    const ids = tabIds();
    const index = ids.indexOf(tab.dataset.account);
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    const nextId = event.key === 'Home' ? ids[0] : event.key === 'End' ? ids.at(-1) : ids[(index + step + ids.length) % ids.length];
    // Arrowing onto an external app only moves the focus; Enter opens it.
    const { external } = state.accounts.find((account) => account.id === nextId);
    run(async () => { if (!external) await window.duo.switchAccount(nextId); $(`tab-${nextId}`).focus(); });
  });
}
for (const button of document.querySelectorAll('.account-tab, .settings-button, .icon-button, .help-button')) {
  button.addEventListener('pointerenter', () => showTip(button));
  button.addEventListener('pointerleave', () => hideTip(TIP_LINGER));
  button.addEventListener('pointerdown', () => hideTip());
  button.addEventListener('focus', () => { if (button.matches(':focus-visible')) showTip(button); });
  button.addEventListener('blur', () => hideTip());
}
window.addEventListener('blur', () => hideTip());
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  hideTip();
  if (modeButton.ariaExpanded === 'true') run(() => window.duo.modeMenu(null));
  else if (state?.editing) run(closeSettings);
});
$('reload').addEventListener('click', () => run(() => window.duo.reload()));
for (const [id, step, name, windows, mac] of [['site-back', -1, 'Back', 'Left', '['], ['site-forward', 1, 'Forward', 'Right', ']']]) {
  $(id).title = `${name} (${isMac ? '⌘' + mac : 'Alt+' + windows})`;
  $(id).setAttribute('aria-keyshortcuts', isMac ? `Meta+${mac}` : `Alt+Arrow${windows}`);
  $(id).addEventListener('click', () => run(() => window.duo.browse(step)));
}
for (const [id, step, name, windows, mac] of [
  ['zoom-out', -1, 'Zoom out', 'Ctrl+Minus', '⌘−'],
  ['zoom-in', 1, 'Zoom in', 'Ctrl+Plus', '⌘+'],
  ['zoom-reset', 0, 'Back to the default size', 'Ctrl+0', '⌘0']
]) {
  $(id).title = `${name} (${isMac ? mac : windows})`;
  $(id).addEventListener('click', () => run(() => window.duo.zoom(step)));
}
$('address').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    const text = event.target.value;
    event.target.blur();
    run(() => window.duo.go(text));
  } else if (event.key === 'Escape') {
    event.stopPropagation();
    event.target.value = state?.browse?.address ?? '';
    event.target.blur();
  }
});
// As in Chrome, clicking into the address selects all of it.
$('address').addEventListener('focus', ({ target }) => setTimeout(() => target.select()));
const focusAddress = () => { if (!$('address').hidden) $('address').focus(); };
window.duo.onFocusAddress(focusAddress);
window.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() === 'l' && (isMac ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey && !$('address').hidden) {
    event.preventDefault();
    focusAddress();
  }
});
$('signed-in').addEventListener('click', () => run(() => window.duo.signedIn()));
$('retry').addEventListener('click', () => run(() => window.duo.reload()));
$('help').addEventListener('click', () => run(() => window.duo.help()));
$('menu').addEventListener('click', () => run(() => window.duo.menu()));
$('edit').addEventListener('click', () => run(state.editing ? closeSettings : () => window.duo.edit(true)));
const workspaceButtons = [...$('workspaces').querySelectorAll('button')];
const workspaceName = () => workspaceButtons.find(button => button.dataset.workspace === state.activeWorkspace).textContent;
for (const button of workspaceButtons) {
  button.addEventListener('click', () => {
    hideTip();
    run(() => window.duo.switchWorkspace(button.dataset.workspace));
  });
}
$('notifications-page').addEventListener('click', () => run(() => window.duo.edit(true, 'notifications')));
for (const id of ['ai-page', 'ai-indicator']) {
  $(id).addEventListener('click', () => run(() => window.duo.edit(true, 'ai')));
}
for (const id of ['app-version', 'update-notice']) {
  $(id).addEventListener('click', () => run(() => window.duo.update()));
}
$('sessions-page').addEventListener('click', () => run(() => window.duo.edit(true, 'sessions')));
$('allow-notifications').addEventListener('click', () => run(() => window.duo.setNotifications(!state.notifications)));
const modeButton = $('focus-mode');
async function showModePicker() {
  if (modeButton.ariaExpanded === 'true') return window.duo.modeMenu(null);
  hideTip();
  const box = modeButton.getBoundingClientRect();
  modeButton.ariaExpanded = 'true';
  try {
    const focus = await window.duo.modeMenu(box.left + box.width / 2);
    if (focus === 'previous') $('edit').focus();
    else if (focus === 'next') ($('reload').disabled ? $('help') : $('reload')).focus();
    else if (focus === 'button') modeButton.focus();
  } finally {
    modeButton.ariaExpanded = 'false';
  }
}
modeButton.addEventListener('click', () => run(showModePicker));
modeButton.addEventListener('keydown', event => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  if (!event.repeat) run(showModePicker);
});
document.addEventListener('pointerdown', event => {
  if (modeButton.ariaExpanded === 'true' && !modeButton.contains(event.target)) run(() => window.duo.modeMenu(null));
});
$('focus-exit').addEventListener('click', () => run(() => window.duo.setMode('normal')));
$('focus-apps').addEventListener('click', () => run(() => window.duo.edit(true, 'apps')));
$('apps-page').addEventListener('click', () => run(() => window.duo.edit(true, 'apps')));
$('themes-page').addEventListener('click', () => run(() => window.duo.edit(true, 'themes')));
for (const radio of themeRadios) radio.addEventListener('change', () => run(() => window.duo.setTheme(radio.value)));
$('theme-schedule').addEventListener('click', () => {
  $('schedule-error').hidden = true;
  const schedule = state.themeSchedule;
  run(() => window.duo.setThemeSchedule({ ...schedule, enabled: !schedule.enabled }));
});
$('schedule-slots').addEventListener('change', updateSchedule);
$('site-mode').options = [['follow', 'Follow Relay'], ['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];
$('site-mode').addEventListener('change', ({ target }) => run(() => window.duo.setSiteMode(target.value)));
$('theme-motion').addEventListener('click', () => run(() => window.duo.setThemeMotion(!state.themeMotion)));
$('group-apps').addEventListener('click', () => run(() => window.duo.setGroupApps(!state.groupApps)));
$('memory-saver').addEventListener('click', () => run(() => window.duo.setMemorySaver(!state.memorySaver)));
$('sleep-background').addEventListener('click', () => run(() => window.duo.sleepBackgroundApps()));
$('done').addEventListener('click', () => run(closeSettings));
window.duo.onState(render);
run(async () => render(await window.duo.getState()));
