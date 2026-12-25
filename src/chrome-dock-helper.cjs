'use strict';

// Runs in a process of its own, started by chrome-dock.cjs: finds and places the Chrome windows that
// sit inside Relay's. These Windows functions can call back into the windows of the thread that uses
// them, which crashed Relay itself once; this process has no windows, and Relay outlives it.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const { findChrome } = require('./find-chrome.cjs');

// `line`: this Chrome is Relay's own (its folder isn't the user's), and Relay keeps a private line
// into it: a pipe only the process that started it holds, never a port other programs could use.
// `preferences` are the settings that Chrome starts out with.
const { owner, folder, ownFolder, radius, line: wantsLine, preferences, extra } = JSON.parse(process.argv[2]);
const GWLP_HWNDPARENT = -8;
const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const GW_OWNER = 4;
const GW_ENABLEDPOPUP = 6;
// Clicks go through it.
const WS_EX_TRANSPARENT = 0x20;
// Title bar, resize border, minimize and maximize buttons.
const FRAME_STYLES = 0x00c00000 | 0x00040000 | 0x00020000 | 0x00010000;
const SWP_NOSIZE = 0x1;
const SWP_NOMOVE = 0x2;
const SWP_NOZORDER = 0x4;
const SWP_NOACTIVATE = 0x10;
const SWP_FRAMECHANGED = 0x20;
const SW_HIDE = 0;
const SW_SHOWNA = 8;
const WM_CLOSE = 0x10;
const WM_QUERYENDSESSION = 0x11;
const WM_ENDSESSION = 0x16;
const ENDSESSION_CLOSEAPP = 1;
const SMTO_ABORTIFHUNG = 2;
const WM_APPCOMMAND = 0x319;
const APPCOMMAND_BROWSER_BACKWARD = 1;
const APPCOMMAND_BROWSER_FORWARD = 2;
const APPCOMMAND_BROWSER_REFRESH = 3;
const HWND_MESSAGE = -3;
const RGN_DIFF = 4;
const START_PATIENCE = 20000;
// Less than Relay waits for this process (FINISH_PATIENCE in chrome-dock.cjs).
const CLOSE_PATIENCE = 3500;
// Chrome shows a new window a moment after it is found here, and may touch one that was just hidden.
const SETTLE = 3000;
// How often to check for a full-screen video, or a window the user closed.
const WATCH = 50;
// Marks the windows Relay took, so the next start can close any that a killed Relay left behind.
const MARK = 'RelayDocked';

let api;
function windows() {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const gdi32 = koffi.load('gdi32.dll');
  const dwmapi = koffi.load('dwmapi.dll');
  const handle = 'intptr_t';
  const rect = koffi.struct({ left: 'int', top: 'int', right: 'int', bottom: 'int' });
  const margins = koffi.struct({ left: 'int', right: 'int', top: 'int', bottom: 'int' });
  const out = (type) => koffi.out(koffi.pointer(type));
  const setProp = user32.func('__stdcall', 'SetPropW', 'bool', [handle, 'str16', handle]);
  const threadProcess = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32', [handle, out('uint32')]);
  const windowRect = user32.func('__stdcall', 'GetWindowRect', 'bool', [handle, out(rect)]);
  const regionBox = user32.func('__stdcall', 'GetWindowRgnBox', 'int', [handle, out(rect)]);
  const windowText = user32.func('__stdcall', 'GetWindowTextW', 'int', [handle, koffi.out('uint16_t *'), 'int']);
  const rectRegion = gdi32.func('__stdcall', 'CreateRectRgn', handle, ['int', 'int', 'int', 'int']);
  const read = (fn, hwnd) => { const value = {}; fn(hwnd, value); return value; };
  api = {
    find: user32.func('__stdcall', 'FindWindowExW', handle, [handle, handle, 'str16', 'str16']),
    processOf: (hwnd) => { const id = [0]; threadProcess(hwnd, id); return id[0]; },
    titleOf: (hwnd) => { const text = new Uint16Array(256); return String.fromCharCode(...text.subarray(0, windowText(hwnd, text, text.length))); },
    mark: (hwnd) => setProp(hwnd, MARK, 1),
    marked: user32.func('__stdcall', 'GetPropW', handle, [handle, 'str16']),
    rectOf: (hwnd) => read(windowRect, hwnd),
    regionOf: (hwnd) => read(regionBox, hwnd),
    exists: user32.func('__stdcall', 'IsWindow', 'bool', [handle]),
    minimized: user32.func('__stdcall', 'IsIconic', 'bool', [handle]),
    visible: user32.func('__stdcall', 'IsWindowVisible', 'bool', [handle]),
    related: user32.func('__stdcall', 'GetWindow', handle, [handle, 'uint32']),
    dpi: user32.func('__stdcall', 'GetDpiForWindow', 'uint32', [handle]),
    show: user32.func('__stdcall', 'ShowWindow', 'bool', [handle, 'int']),
    position: user32.func('__stdcall', 'SetWindowPos', 'bool', [handle, handle, 'int', 'int', 'int', 'int', 'uint32']),
    getLong: user32.func('__stdcall', 'GetWindowLongPtrW', handle, [handle, 'int']),
    setLong: user32.func('__stdcall', 'SetWindowLongPtrW', handle, [handle, 'int', handle]),
    setRegion: user32.func('__stdcall', 'SetWindowRgn', 'int', [handle, handle, 'bool']),
    post: user32.func('__stdcall', 'PostMessageW', 'bool', [handle, 'uint32', handle, handle]),
    send: user32.func('__stdcall', 'SendMessageTimeoutW', handle, [handle, 'uint32', handle, handle, 'uint32', 'uint32', 'void *']),
    foreground: user32.func('__stdcall', 'GetForegroundWindow', handle, []),
    desktop: user32.func('__stdcall', 'GetShellWindow', handle, []),
    toFront: user32.func('__stdcall', 'SetForegroundWindow', 'bool', [handle]),
    emptyRegion: () => rectRegion(0, 0, 0, 0),
    roundRegion: gdi32.func('__stdcall', 'CreateRoundRectRgn', handle, ['int', 'int', 'int', 'int', 'int', 'int']),
    combine: gdi32.func('__stdcall', 'CombineRgn', 'int', [handle, handle, handle, 'int']),
    release: gdi32.func('__stdcall', 'DeleteObject', 'bool', [handle]),
    attribute: dwmapi.func('__stdcall', 'DwmSetWindowAttribute', 'int', [handle, 'uint32', koffi.pointer('int'), 'uint32']),
    extendFrame: dwmapi.func('__stdcall', 'DwmExtendFrameIntoClientArea', 'int', [handle, koffi.pointer(margins)])
  };
  return api;
}

// Chrome keeps one hidden window per profile folder, named after the folder.
function chromeProcess() {
  const hwnd = windows().find(HWND_MESSAGE, 0, 'Chrome_MessageWindow', folder);
  return hwnd ? windows().processOf(hwnd) : 0;
}

// Only while the page is on screen: Chrome parks it elsewhere when its window is hidden or covered.
const pageOf = (hwnd) => windows().find(hwnd, 0, 'Chrome_RenderWidgetHostHWND', null);

function chromeWindows() {
  const process = chromeProcess();
  const found = [];
  if (!process) return found;
  for (let hwnd = 0; (hwnd = windows().find(0, hwnd, 'Chrome_WidgetWin_1', null));) {
    if (windows().processOf(hwnd) === process) found.push(hwnd);
  }
  return found;
}

// The site's window has only the page's title; an ordinary one's ends with "Google Chrome".
function isSite(hwnd) {
  const title = windows().titleOf(hwnd);
  return title && !title.endsWith('Google Chrome') && pageOf(hwnd);
}

function closeLeftovers() {
  for (const hwnd of chromeWindows()) if (windows().marked(hwnd, MARK)) windows().post(hwnd, WM_CLOSE, 0, 0);
}

// One window opens at a time, so each can tell which new one is its own.
let turn = Promise.resolve();
const tell = (id, message) => process.parentPort.postMessage({ id, ...message });

// The private line, while Relay's own Chrome runs. Chrome quits by itself when it breaks.
let line = null;
function connect(child) {
  const [, , , out, back] = child.stdio;
  const mine = { send: (text) => out.write(`${text}\0`) };
  const text = new StringDecoder('utf8');
  let rest = '';
  const drop = () => { if (line === mine) { line = null; tell('line', { gone: true }); } };
  back.on('data', (chunk) => {
    const parts = (rest + text.write(chunk)).split('\0');
    rest = parts.pop();
    for (const part of parts) tell('line', { text: part });
  });
  for (const end of [out, back]) { end.on('error', drop); end.on('close', drop); }
  child.on('exit', drop);
  line = mine;
  tell('line', { ready: true });
}

// Relay's own Chrome saves every sign-in as it quits: asked over the line, or without one the way
// Windows asks programs to make room for an update. Closing its window instead would end the
// sign-ins that last until Chrome closes.
function askOwnChromeToQuit() {
  if (line) return void line.send(JSON.stringify({ id: 0, method: 'Browser.close' }));
  for (const hwnd of chromeWindows()) {
    windows().send(hwnd, WM_QUERYENDSESSION, 0, ENDSESSION_CLOSEAPP, SMTO_ABORTIFHUNG, 1000, null);
    windows().post(hwnd, WM_ENDSESSION, 1, ENDSESSION_CLOSEAPP);
  }
}

// Without a line, a Chrome left over from before would take the new window and leave it unreachable.
// Its windows are only closed if it lingers.
let ownChrome = null;
async function quitOwnChrome() {
  askOwnChromeToQuit();
  const running = () => chromeProcess() || (ownChrome && ownChrome.exitCode === null && ownChrome.signalCode === null);
  for (let tries = 0; running() && tries < 60; tries += 1) {
    if (tries && tries % 10 === 0) for (const hwnd of chromeWindows()) windows().post(hwnd, WM_CLOSE, 0, 0);
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  return !running();
}

function writePreferences() {
  const file = path.join(folder, 'Default', 'Preferences');
  if (!preferences || fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(preferences));
}

function createDock(id) {
  let hwnd = 0;
  let place = null; // { card, display, scale }, in screen pixels; null while the site is hidden.
  let hole = null; // The tooltip's bubble, cut out so it shows above the site.
  let frame; // What Chrome draws around the page, at `dpi`.
  let fullScreen = false;
  let focused = false;
  let timer;
  let settled = 0; // When a hidden window can be taken to have been called forward.
  let answer = 0; // Until when Relay may still show the window that was.
  let working = false; // An assistant uses the hidden site: awake, with nothing of it on screen.
  let apart = false; // Relay's own Chrome, open without its line: see reopen.
  let moreOpen = false; // It has more windows open, such as Google's sign-in.
  let looks = 0;

  function wanted() {
    const { card, scale } = place;
    const grown = windows().dpi(hwnd) / frame.dpi;
    const [left, top, right, bottom] = [frame.left, frame.top, frame.right, frame.bottom].map((side) => Math.round(side * grown));
    return {
      window: { left: card.x - left, top: card.y - top, right: card.x + card.width + right, bottom: card.y + card.height + bottom },
      region: { left, top, right: left + card.width, bottom: top + card.height },
      corner: Math.round(radius * 2 * scale)
    };
  }

  const same = (a, b) => ['left', 'top', 'right', 'bottom'].every((side) => a[side] === b[side]);

  function clip({ window, region, corner }) {
    const { roundRegion, combine, release, setRegion } = windows();
    // These regions leave out their last row and column.
    const shape = roundRegion(region.left, region.top, region.right + 1, region.bottom + 1, corner, corner);
    if (hole) {
      const left = hole.x - window.left;
      const top = hole.y - window.top;
      const bubble = roundRegion(left, top, left + hole.width + 1, top + hole.height + 1, hole.corner, hole.corner);
      combine(shape, shape, bubble, RGN_DIFF);
      release(bubble);
    }
    setRegion(hwnd, shape, true); // Windows owns the region from here on.
  }

  function settle() {
    if (!hwnd || !place || fullScreen || windows().minimized(owner)) return;
    const target = wanted();
    const { left, top, right, bottom } = target.window;
    if (!same(windows().rectOf(hwnd), target.window)) windows().position(hwnd, 0, left, top, right - left, bottom - top, SWP_NOZORDER | SWP_NOACTIVATE);
    clip(target);
  }

  function coversScreen() {
    const rect = windows().rectOf(hwnd);
    const { x, y, width, height } = place.display;
    return rect.left <= x && rect.top <= y && rect.right >= x + width && rect.bottom >= y + height;
  }

  // Chrome shows a hovered link's address in a little window of its own, and Windows leaves it up
  // when the site's window is hidden, or goes with Relay's when it is minimized: it would sit over
  // Relay's other apps, or the desktop. Only those that clicks go through; Chrome's prompts stay.
  function hideBubbles() {
    const { related, find, visible, getLong, show } = windows();
    if (!related(hwnd, GW_ENABLEDPOPUP)) return; // None up, the usual case.
    for (let popup = 0; (popup = find(0, popup, 'Chrome_WidgetWin_1', null));) {
      if (related(popup, GW_OWNER) === hwnd && visible(popup) && Number(getLong(popup, GWL_EXSTYLE)) & WS_EX_TRANSPARENT) show(popup, SW_HIDE);
    }
  }

  function letGo() {
    clearInterval(timer);
    hwnd = 0;
    fullScreen = false;
    if (focused) tell(id, { change: 'blur' });
    focused = false;
  }

  function watch() {
    if (!windows().exists(hwnd)) {
      letGo();
      tell(id, { change: 'closed' });
      return;
    }
    if (!windows().visible(hwnd) || (working && !place)) hideBubbles();
    if (apart && (looks += 1) % 10 === 0) {
      const { visible, titleOf, related } = windows();
      const more = chromeWindows().some((other) => other !== hwnd && visible(other) && titleOf(other) && !related(other, GW_OWNER));
      if (more !== moreOpen) tell(id, { change: 'others', others: moreOpen = more });
    }
    const inFront = windows().foreground() === hwnd;
    const called = inFront && !focused && Date.now() > settled;
    if (inFront !== focused) {
      focused = inFront;
      tell(id, { change: inFront ? 'focus' : 'blur' });
    }
    if (!place) {
      const visible = windows().visible(hwnd);
      if (working && !called) return;
      if (called || (visible && Date.now() > settled)) {
        settled = Date.now() + SETTLE;
        answer = Date.now() + SETTLE / 3;
        tell(id, { change: 'called' });
      } else if (visible && Date.now() > answer) windows().show(hwnd, SW_HIDE);
      return;
    }
    if (windows().minimized(owner)) {
      if (called) tell(id, { change: 'called' });
      return;
    }
    const full = coversScreen();
    if (full !== fullScreen) {
      fullScreen = full;
      if (full) windows().setRegion(hwnd, 0, true);
      tell(id, { change: 'full-screen', fullScreen });
    }
    if (full) return;
    // Chrome puts its own region and size back now and then (after full screen, on another display).
    const target = wanted();
    if (!same(windows().rectOf(hwnd), target.window) || !same(windows().regionOf(hwnd), target.region)) settle();
  }

  // Chrome pauses a hidden page: no clicks, no pictures. Shown with an empty outline it runs, and
  // nobody sees it or loses the keyboard to it.
  function wake() {
    windows().setRegion(hwnd, windows().emptyRegion(), true);
    if (!windows().visible(hwnd)) windows().show(hwnd, SW_SHOWNA);
  }

  // Take the title bar off and hang the window on Relay's.
  function adopt(found) {
    const { mark, setLong, getLong, attribute, extendFrame, position, rectOf, dpi } = windows();
    hwnd = found;
    settled = Date.now() + SETTLE;
    mark(hwnd);
    setLong(hwnd, GWLP_HWNDPARENT, owner);
    attribute(hwnd, 38, [1], 4); // No see-through material behind the title bar.
    extendFrame(hwnd, { left: 0, right: 0, top: 0, bottom: 0 });
    setLong(hwnd, GWL_STYLE, Number(getLong(hwnd, GWL_STYLE)) & ~FRAME_STYLES);
    position(hwnd, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    const outer = rectOf(hwnd);
    const page = rectOf(pageOf(hwnd));
    frame = { left: page.left - outer.left, top: page.top - outer.top, right: outer.right - page.right, bottom: outer.bottom - page.bottom, dpi: dpi(hwnd) };
  }

  async function start(url, { x, y, width, height }, withoutLine) {
    const chrome = findChrome();
    if (!chrome) return false;
    apart = wantsLine && !!withoutLine;
    moreOpen = false;
    const joins = wantsLine && !apart && !line;
    if (joins) await quitOwnChrome();
    writePreferences();
    const others = chromeWindows();
    // Its own Chrome keeps running while another program's window covers it, or an assistant's click
    // would land on nothing, and skips the AI models an everyday Chrome downloads, gigabytes of them.
    // It opens no page ahead of time in a window of its own, and with --restore-last-session it keeps
    // the sign-ins that last until Chrome closes; the pages it had open stay closed.
    const own = wantsLine ? [...(joins ? ['--remote-debugging-pipe'] : []), '--restore-last-session',
      '--disable-features=CalculateNativeWinOcclusion,OptimizationGuideModelDownloading,OptimizationGuideOnDeviceModel,Prerender2', ...extra] : [];
    // Detached: when Relay is what started the user's Chrome, closing Relay must not end it.
    const child = childProcess.spawn(chrome, [...(ownFolder ? [`--user-data-dir=${folder}`, '--no-first-run', '--no-default-browser-check'] : []), ...own,
      `--window-position=${x},${y}`, `--window-size=${width},${height}`, `--app=${url}`], { detached: true, stdio: joins ? ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] : 'ignore' }).on('error', () => {});
    if (joins) connect(child);
    if (joins || apart) ownChrome = child;
    child.unref();
    const deadline = Date.now() + START_PATIENCE;
    while (Date.now() < deadline) {
      const found = chromeWindows().find((open) => !others.includes(open) && isSite(open));
      if (found) {
        adopt(found);
        if (place) settle();
        else if (working) wake();
        else windows().show(hwnd, SW_HIDE);
        // A site opened behind another gives the keyboard back.
        if (!place && windows().foreground() === hwnd) windows().toFront(owner);
        timer = setInterval(watch, WATCH);
        return true;
      }
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    return false;
  }

  return {
    shown: () => place && hwnd,
    open({ url, at }) {
      turn = turn.then(() => hwnd ? true : start(url, at)).catch((error) => { console.error(error); return false; })
        .then((opened) => tell(id, { change: 'opened', opened }));
    },
    // Chrome has to start again for its line to be cut or connected.
    reopen({ url, at, apart: withoutLine }) {
      turn = turn.then(async () => {
        if (hwnd) letGo();
        return await quitOwnChrome() && start(url, at, withoutLine);
      }).catch((error) => { console.error(error); return false; }).then((opened) => tell(id, { change: 'opened', opened }));
    },
    show({ place: next }) {
      place = next;
      if (!hwnd) return;
      settle();
      if (!windows().visible(hwnd)) windows().show(hwnd, SW_SHOWNA);
    },
    hide() {
      place = null;
      if (!hwnd || !windows().visible(hwnd)) return;
      settled = Math.max(settled, Date.now() + SETTLE / 3);
      // A hidden window would keep the keyboard. Hand it straight to the site that takes its place:
      // by way of Relay, Windows sometimes brought the two forward in the wrong order.
      if (windows().foreground() === hwnd) {
        const next = [...docks.values()].find((dock) => dock.shown())?.shown();
        windows().toFront(next || (windows().visible(owner) ? owner : windows().desktop()));
      }
      if (working) wake();
      else windows().show(hwnd, SW_HIDE);
    },
    work({ on }) {
      working = on;
      if (!hwnd || place) return;
      settled = Date.now() + SETTLE / 3;
      if (on) wake();
      else { hideBubbles(); windows().show(hwnd, SW_HIDE); }
    },
    cut({ bubble }) {
      hole = bubble;
      settle();
    },
    focus() { if (hwnd) windows().toFront(hwnd); },
    reload() { if (hwnd) windows().post(hwnd, WM_APPCOMMAND, hwnd, APPCOMMAND_BROWSER_REFRESH << 16); },
    // Back or Forward, as a keyboard's or a mouse's own keys ask for them. Chrome ignores a step it can't take.
    step({ offset }) { if (hwnd) windows().post(hwnd, WM_APPCOMMAND, hwnd, (offset < 0 ? APPCOMMAND_BROWSER_BACKWARD : APPCOMMAND_BROWSER_FORWARD) << 16); },
    close() {
      if (!hwnd) return;
      const open = hwnd;
      letGo();
      windows().post(open, WM_CLOSE, 0, 0);
    }
  };
}

const docks = new Map();
closeLeftovers();
process.parentPort.on('message', ({ data: { id, act, ...details } }) => {
  if (act === 'finish') {
    // Relay's own Chrome saves its sign-ins as it closes, so let it. Breaking the line first
    // would cut that short.
    if (wantsLine) askOwnChromeToQuit();
    else for (const dock of docks.values()) dock.close();
    const until = Date.now() + (wantsLine ? CLOSE_PATIENCE : 0);
    const leave = () => { if (Date.now() < until && chromeProcess()) setTimeout(leave, 30); else process.exit(0); };
    leave();
    return;
  }
  if (act === 'line') {
    if (line) line.send(details.text);
    else tell('line', { gone: true });
    return;
  }
  if (!docks.has(id)) docks.set(id, createDock(id));
  docks.get(id)[act](details);
});
