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
const FINISH_PATIENCE = 2000;

// `radius` rounds the corners like Relay's other sites.
function createDocks({ win, folder = CHROME_FOLDER, radius }) {
  const docks = new Map();
  let helper;
  let finished;

  function start() {
    const options = { owner: Number(win.getNativeWindowHandle().readBigUInt64LE()), folder, ownFolder: folder !== CHROME_FOLDER, radius };
    const started = utilityProcess.fork(path.join(__dirname, 'chrome-dock-helper.cjs'), [JSON.stringify(options)], { serviceName: 'Relay Chrome windows' });
    started.on('message', ({ id, ...message }) => docks.get(id)?.(message));
    started.on('exit', () => {
      if (helper === started) helper = null;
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
    // `changed` hears 'focus', 'blur', 'full-screen', 'closed' when the user closed the window, and
    // 'called' when Chrome brings a hidden one forward (a click on one of the site's notifications).
    add(id, url, changed) {
      const state = { isOpen: false, fullScreen: false };
      let opening;
      const ask = (act, details) => helper?.postMessage({ id, act, ...details });
      docks.set(id, ({ change, opened, fullScreen }) => {
        if (change === 'opened') {
          state.isOpen = opened;
          opening?.resolve(opened);
          opening = null;
          return;
        }
        if (change === 'full-screen') state.fullScreen = fullScreen;
        if (change === 'closed' || change === 'lost') {
          const wasOpen = state.isOpen;
          Object.assign(state, { isOpen: false, fullScreen: false });
          opening?.resolve(false);
          opening = null;
          if (wasOpen) changed('closed');
        } else changed(change);
      });
      return {
        get isOpen() { return state.isOpen; },
        get fullScreen() { return state.fullScreen; },
        // Resolves to false when Chrome is missing or didn't open the site.
        open(area) {
          if (state.isOpen) return Promise.resolve(true);
          if (!opening) {
            if (!helper) start();
            opening = Promise.withResolvers();
            const { x, y } = win.getContentBounds();
            ask('open', { url, at: { ...area, x: x + area.x, y: y + area.y } });
          }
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
        focus: () => ask('focus'),
        reload: () => ask('reload'),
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
