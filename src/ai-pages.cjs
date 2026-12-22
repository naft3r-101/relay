'use strict';

// One way to drive a page for the browser_ tools, whoever draws it: Relay itself (the Browser tab)
// or Relay's own Chrome (Reddit and Browser on Windows, over chrome-dock.cjs's private line). Points
// are in the page's own pixels. The caller decides what may be read or done; nothing here checks
// permissions.
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const callOf = (fn, args) => `(${fn})(${args.map((arg) => JSON.stringify(arg)).join(', ')})`;

// The keys the tools may press: Electron's name, and the code and text Chrome wants.
const KEYS = {
  Enter: ['Return', 13, '\r'], Tab: ['Tab', 9], 'Shift+Tab': ['Tab', 9], Escape: ['Escape', 27], Backspace: ['Backspace', 8], Delete: ['Delete', 46],
  Space: ['Space', 32, ' '], ArrowUp: ['Up', 38], ArrowDown: ['Down', 40], ArrowLeft: ['Left', 37], ArrowRight: ['Right', 39],
  PageUp: ['PageUp', 33], PageDown: ['PageDown', 34], Home: ['Home', 36], End: ['End', 35]
};

// A page Relay draws. `world` keeps our scripts out of the site's reach; `draw` makes it paint.
function relayPage({ contents, view, world, draw }) {
  const at = (x, y) => { const zoom = contents.getZoomFactor(); return { x: Math.round(x * zoom), y: Math.round(y * zoom) }; };
  const size = async () => { const zoom = contents.getZoomFactor(); const { width, height } = view.getBounds(); return { width: Math.round(width / zoom), height: Math.round(height / zoom) }; };
  const send = (event) => contents.sendInputEvent(event);
  return {
    url: async () => contents.getURL(),
    run: (fn, ...args) => contents.executeJavaScriptInIsolatedWorld(world, [{ code: callOf(fn, args) }]),
    draw: (ms) => draw(contents, ms),
    size,
    move: async (x, y, pressed) => send({ type: 'mouseMove', ...at(x, y), ...(pressed ? { modifiers: ['leftButtonDown'] } : {}) }),
    down: async (x, y) => send({ type: 'mouseDown', ...at(x, y), button: 'left', clickCount: 1 }),
    up: async (x, y) => send({ type: 'mouseUp', ...at(x, y), button: 'left', clickCount: 1 }),
    // A positive turn scrolls up.
    wheel: async (x, y, turn) => send({ type: 'mouseWheel', ...at(x, y), deltaX: 0, deltaY: Math.round(turn * contents.getZoomFactor()), canScroll: true }),
    insert: (text) => contents.insertText(text),
    clear: async () => { contents.selectAll(); contents.delete(); await wait(100); },
    key: async (name) => {
      const [keyCode, , text] = KEYS[name];
      const modifiers = name === 'Shift+Tab' ? ['shift'] : [];
      send({ type: 'keyDown', keyCode, modifiers });
      if (text) send({ type: 'char', keyCode: text, modifiers });
      send({ type: 'keyUp', keyCode, modifiers });
    },
    picture: async () => (await contents.capturePage()).resize({ ...await size(), quality: 'good' }),
    open: (url) => contents.loadURL(url),
    go: async (step) => { const history = contents.navigationHistory; if (!history.canGoToOffset(step)) return false; history.goToOffset(step); return true; },
    reload: async () => contents.reload(),
    loading: async () => !contents.isDestroyed() && contents.isLoading()
  };
}

// The site's page in Relay's own Chrome. `line(method, params, session)` is the private line.
// `main` is the window Relay opened, not a sign-in window or another one the site opened.
// Relay joins the page only once it is used, and leaves again after a quiet while.
const QUIET = 120000;
function createChromePage({ line, main, isSite, imageFrom }) {
  let session = null;
  let target = null;
  let quiet;
  const leave = () => {
    clearTimeout(quiet);
    const old = session;
    session = target = null;
    if (old) line('Target.detachFromTarget', { sessionId: old }).catch(() => {});
  };
  async function join() {
    clearTimeout(quiet);
    quiet = setTimeout(leave, QUIET);
    const { targetInfos } = await line('Target.getTargets');
    const page = targetInfos.find((info) => info.targetId === main());
    if (!page) throw new Error('The page is closed.');
    if (session && target === page.targetId) return page;
    if (session) leave();
    session = (await line('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId;
    target = page.targetId;
    return page;
  }
  const ask = async (method, params) => { await join(); return line(method, params, session); };
  async function run(fn, ...args) {
    for (let left = 4; ; left -= 1) {
      try {
        const { frameTree } = await ask('Page.getFrameTree');
        const { executionContextId } = await line('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'Relay' }, session);
        const { result, exceptionDetails } = await line('Runtime.evaluate', { expression: callOf(fn, args), contextId: executionContextId, returnByValue: true, awaitPromise: true }, session);
        if (exceptionDetails) throw Object.assign(new Error(exceptionDetails.exception?.description || exceptionDetails.text), { final: true });
        return result.value;
      } catch (error) {
        // The page moved on in between.
        if (error.final || !left) throw error;
        await wait(250);
      }
    }
  }
  const mouse = (type, x, y, more) => ask('Input.dispatchMouseEvent', { type, x, y, ...more });
  const press = (type, key, code, vk, more) => ask('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, ...more });
  const page = {
    leave,
    url: async () => (await join()).url,
    run,
    draw: wait,
    size: () => run(() => ({ width: innerWidth, height: innerHeight })),
    move: (x, y, pressed) => mouse('mouseMoved', x, y, pressed ? { button: 'left', buttons: 1 } : { button: 'none' }),
    down: (x, y) => mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 }),
    up: (x, y) => mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 }),
    wheel: (x, y, turn) => mouse('mouseWheel', x, y, { deltaX: 0, deltaY: -turn }),
    insert: (text) => ask('Input.insertText', { text }),
    clear: async () => {
      await press('keyDown', 'a', 'KeyA', 65, { modifiers: 2, commands: ['selectAll'] });
      await press('keyUp', 'a', 'KeyA', 65, { modifiers: 2 });
      await page.key('Backspace');
      await wait(100);
    },
    key: async (name) => {
      const [, vk, text] = KEYS[name];
      const code = name === 'Shift+Tab' ? 'Tab' : name;
      const key = name === 'Space' ? ' ' : code;
      const more = name === 'Shift+Tab' ? { modifiers: 8 } : {};
      await press(text ? 'keyDown' : 'rawKeyDown', key, code, vk, { ...more, ...(text ? { text } : {}) });
      await press('keyUp', key, code, vk, more);
    },
    picture: async () => {
      const { data } = await ask('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
      return imageFrom(Buffer.from(data, 'base64')).resize({ ...await page.size(), quality: 'good' });
    },
    open: async (url) => { const { errorText } = await ask('Page.navigate', { url }); if (errorText) throw new Error(errorText); },
    go: async (step) => {
      const { currentIndex, entries } = await ask('Page.getNavigationHistory');
      const entry = entries[currentIndex + step];
      if (!entry || !isSite(entry.url)) return false;
      await ask('Page.navigateToHistoryEntry', { entryId: entry.id });
      return true;
    },
    // The page's title, and whether there is a page to go back or forward to.
    place: async () => {
      const { currentIndex, entries } = await ask('Page.getNavigationHistory');
      const leads = (step) => { const entry = entries[currentIndex + step]; return !!entry && isSite(entry.url); };
      return { url: entries[currentIndex].url, title: entries[currentIndex].title, back: leads(-1), forward: leads(1) };
    },
    reload: () => ask('Page.reload'),
    loading: async () => { try { return await run(() => document.readyState !== 'complete' || location.href === 'about:blank'); } catch { return true; } },
    // Just woken (chrome-dock.cjs, work), the page has to be drawn again before a click can land.
    awake: () => Promise.race([wait(1500), run(() => new Promise((drawn) => { requestAnimationFrame(() => requestAnimationFrame(() => drawn(true))); }))]),
    // A window that just opened is empty at first, and its page then arrives in parts.
    arrived: async () => {
      const until = Date.now() + 15000;
      const here = () => run(() => location.href !== 'about:blank' && document.readyState !== 'loading' && !!document.body?.childElementCount).catch(() => false);
      while (Date.now() < until && !await here()) await wait(150);
    }
  };
  return page;
}

module.exports = { relayPage, createChromePage };
