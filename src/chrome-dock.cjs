'use strict';

// Shows a site in a real Chrome window that sits inside Relay's own window, where the open app
// goes. For YouTube, Reddit and Gmail: Google refuses sign-ins on pages an app draws itself, but this is
// the user's own Chrome, already signed in. Windows only. The window belongs to Relay's (it stays
// just above it and minimizes with it), and its title bar is cut off. The user's other Chrome
// windows are left alone. chrome-dock-helper.cjs does the work, in a process of its own.
const path = require('node:path');
const { screen, utilityProcess } = require('electron');

// Where the user's own Chrome keeps its profiles.
const CHROME_FOLDER = path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data');
const FINISH_PATIENCE = 4000;

// The private line into Relay's own Chrome, in Chrome's DevTools protocol. It only follows which
// windows are open and at what address, until Relay or an assistant uses a page (ai-pages.cjs).
// While it is connected Chrome tells every site that a program controls it, and Google then refuses
// sign-ins: see reopen.
const ANSWER_PATIENCE = 20000;
function createLine(send) {
  let last = 0;
  const waiting = new Map();
  const others = new Map(); // Every window but the site's own: whether it was judged by its first address.
  const files = new Map(); // Downloads under way, by name.
  const self = {
    main: null, // The site's own window.
    opened: null,
    moved: null,
    saved: null,
    expect() { self.main = null; },
    ask(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const id = ++last;
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} got no answer.`)); }, ANSWER_PATIENCE);
        waiting.set(id, { resolve, reject, timer });
        send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
    hear({ text, ready, gone }) {
      if (ready) {
        others.clear();
        self.expect();
        self.ask('Target.setDiscoverTargets', { discover: true }).catch(() => {});
        if (self.saved) self.ask('Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: true }).catch(() => {});
        return;
      }
      if (gone) {
        for (const { reject, timer } of waiting.values()) { clearTimeout(timer); reject(new Error('Chrome is closed.')); }
        waiting.clear();
        return;
      }
      const { id, result, error, method, params } = JSON.parse(text);
      if (id) {
        const call = waiting.get(id);
        waiting.delete(id);
        clearTimeout(call?.timer);
        if (error) call?.reject(new Error(error.message));
        else call?.resolve(result);
        return;
      }
      if (method === 'Browser.downloadWillBegin') files.set(params.guid, params.suggestedFilename);
      if (method === 'Browser.downloadProgress' && params.state !== 'inProgress') {
        self.saved(files.get(params.guid), params.state === 'completed');
        files.delete(params.guid);
      }
      if (method !== 'Target.targetCreated' && method !== 'Target.targetInfoChanged') return;
      const { targetId, type, url, openerId } = params.targetInfo;
      if (type !== 'page') return;
      if (!self.main && !openerId && !others.has(targetId)) self.main = targetId;
      const web = /^https?:/.test(url);
      if (targetId === self.main) {
        if (web) self.moved?.(url);
        return;
      }
      if (others.get(targetId)) return;
      // Ctrl+T and Ctrl+N open an empty window of Chrome's own.
      const known = web || /^chrome:\/\/new-?tab/.test(url);
      others.set(targetId, known);
      if (known && self.opened?.(url)) self.ask('Target.closeTarget', { targetId }).catch(() => {});
    }
  };
  return self;
}

// `radius` rounds the corners like Relay's other sites. With `line`, `folder` is a Chrome of
// Relay's own, which an assistant can use: see createLine. It starts out with `preferences`.
// `extra` is for tests.
function createDocks({ win, folder = CHROME_FOLDER, radius, line: wantsLine = false, preferences, extra = [] }) {
  const docks = new Map();
  let helper;
  let finished;
  const line = wantsLine ? createLine((text) => helper?.postMessage({ act: 'line', text })) : null;

  function start() {
    const options = { owner: Number(win.getNativeWindowHandle().readBigUInt64LE()), folder, ownFolder: folder !== CHROME_FOLDER, radius, line: wantsLine, preferences, extra };
    const started = utilityProcess.fork(path.join(__dirname, 'chrome-dock-helper.cjs'), [JSON.stringify(options)], { serviceName: 'Relay Chrome windows' });
    started.on('message', ({ id, ...message }) => (id === 'line' ? line.hear(message) : docks.get(id)?.(message)));
    started.on('exit', () => {
      if (helper === started) helper = null;
      line?.hear({ gone: true });
      if (!finished) for (const hear of docks.values()) hear({ change: 'lost' });
    });
    helper = started;
  }
  start();

  const toScreen = (rect) => {
    const { x, y } = win.getContentBounds();
    return screen.dipToScreenRect(win, { ...rect, x: x + rect.x, y: y + rect.y });
  };

  return {
    // Calls into Relay's own Chrome, and who hears of the windows its sites open, where the site's own
    // window goes, and the files it saved.
    ask: line?.ask,
    main: () => line.main,
    onWindow(hear) { line.opened = hear; },
    onMove(hear) { line.moved = hear; },
    onSaved(hear) { line.saved = hear; },
    // `changed` hears 'focus', 'blur', 'full-screen', 'closed' when the user closed the window, and
    // 'called' when Chrome brings a hidden one forward (a click on one of the site's notifications).
    add(id, url, changed) {
      const state = { isOpen: false, fullScreen: false, others: false };
      let opening;
      const ask = (act, details) => helper?.postMessage({ id, act, ...details });
      docks.set(id, ({ change, opened, fullScreen, others }) => {
        if (change === 'opened') {
          state.isOpen = opened;
          opening?.resolve(opened);
          opening = null;
          return;
        }
        if (change === 'others') { state.others = others; return; }
        if (change === 'full-screen') state.fullScreen = fullScreen;
        if (change === 'closed' || change === 'lost') {
          const wasOpen = state.isOpen;
          Object.assign(state, { isOpen: false, fullScreen: false, others: false });
          opening?.resolve(false);
          opening = null;
          if (wasOpen) changed('closed');
        } else changed(change);
      });
      return {
        get isOpen() { return state.isOpen; },
        get fullScreen() { return state.fullScreen; },
        // Other windows are open in it, such as Google's sign-in. Only known while it is `apart`.
        get others() { return state.others; },
        // Resolves to false when Chrome is missing or didn't open the site.
        open(area, to = url) {
          if (state.isOpen) return Promise.resolve(true);
          if (!opening) {
            if (!helper) start();
            line?.expect();
            opening = Promise.withResolvers();
            const { x, y } = win.getContentBounds();
            ask('open', { url: to, at: { ...area, x: x + area.x, y: y + area.y } });
          }
          return opening.promise;
        },
        // Starts Relay's own Chrome again at `to`: `apart` from its line so the user can sign in, or back on it.
        reopen(area, { url: to, apart }) {
          if (opening) return opening.promise;
          Object.assign(state, { isOpen: false, fullScreen: false, others: false });
          if (!helper) start();
          opening = Promise.withResolvers();
          const { x, y } = win.getContentBounds();
          ask('reopen', { url: to, apart, at: { ...area, x: x + area.x, y: y + area.y } });
          return opening.promise;
        },
        show(area) {
          const card = toScreen(area);
          const display = screen.dipToScreenRect(win, screen.getDisplayMatching(win.getBounds()).bounds);
          ask('show', { place: { card, display, scale: card.width / area.width } });
        },
        hide: () => ask('hide'),
        cut(bubble) {
          const hole = bubble && toScreen(bubble);
          ask('cut', { bubble: hole && { ...hole, corner: Math.round(bubble.radius * 2 * hole.width / bubble.width) } });
        },
        // Lets an assistant use the site while it is hidden, with nothing of it on screen.
        work: (on) => ask('work', { on }),
        focus: () => ask('focus'),
        reload: () => ask('reload'),
        // Back (-1) or Forward (1), for a Chrome that Relay has no line into.
        step: (offset) => ask('step', { offset }),
        close() {
          Object.assign(state, { isOpen: false, fullScreen: false });
          ask('close');
        }
      };
    },
    // Closes every window. Resolves when the helper is done with them.
    finish() {
      finished ??= new Promise((resolve) => {
        if (!helper) return resolve();
        helper.once('exit', resolve);
        helper.postMessage({ act: 'finish' });
        setTimeout(resolve, FINISH_PATIENCE);
      });
      return finished;
    }
  };
}

module.exports = { createDocks };
