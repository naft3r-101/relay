'use strict';

// Local service for MCP clients. Relay checks the current profile, mode and app on each request.
// The app still refuses a debugging port, which would hand any program every page and
// cookie. This door can list the tabs, read what a tab shows, open a chat by name (or a
// link on the tab's own site) and send a text message in a chat, nothing else. In the Browser
// tab, opening also takes any web address or clicks a link or button, and sending types into a
// field, never a password field; the browser route adds snapshots with refs, real clicks,
// dropdowns, keys, scrolling, going to an address and screenshots there. It listens
// on 127.0.0.1 only, needs the token
// written to the user's own profile (rotated when permissions change), and
// turns away web pages (an Origin header or a Host other than 127.0.0.1).
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');

const MAX_BODY = 32768;
const MAX_TEXT = 4000;
// A chat name, or a web address to open, which can be long.
const MAX_NAME = 2048;

class DoorError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// What the Browser tab's tools may ask for, checked before Relay sees the request.
const BROWSER_KEYS = ['Enter', 'Tab', 'Shift+Tab', 'Escape', 'Backspace', 'Delete', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'];
function browserRequest(body) {
  const { action } = body;
  const text = (value, max) => value === undefined || (typeof value === 'string' && value.trim() && value.length <= max);
  const spot = (value) => value === undefined || (Number.isFinite(value) && value >= 0 && value <= 20000);
  const ref = (value) => value === undefined || (typeof value === 'string' && /^e\d{1,6}$/.test(value));
  // Where to point: a ref, the text or label of something, or a point on the screenshot.
  const target = (value) => value && typeof value === 'object' && !Array.isArray(value) && ref(value.ref) && text(value.text, 500) && spot(value.x) && spot(value.y) &&
    (value.ref || value.text || (value.x !== undefined && value.y !== undefined));
  const fields = (list) => Array.isArray(list) && list.length >= 1 && list.length <= 30 &&
    list.every((item) => item && typeof item === 'object' && ref(item.ref) && text(item.field, 500) && (item.ref || item.field) && typeof item.text === 'string' && item.text.length <= MAX_TEXT);
  const ok = ['snapshot', 'screenshot', 'click', 'type', 'fill', 'select', 'press', 'scroll', 'navigate', 'hover', 'drag', 'wait'].includes(action) &&
    ref(body.ref) && text(body.text, action === 'type' ? MAX_TEXT : 500) && text(body.field, 500) && text(body.option, 500) && text(body.url, MAX_NAME) &&
    text(body.gone, 500) && (body.seconds === undefined || (Number.isFinite(body.seconds) && body.seconds > 0 && body.seconds <= 30)) &&
    spot(body.x) && spot(body.y) && (body.start === undefined || (Number.isInteger(body.start) && body.start >= 0)) &&
    (body.submit === undefined || typeof body.submit === 'boolean') &&
    (body.key === undefined || BROWSER_KEYS.includes(body.key)) && (body.direction === undefined || ['up', 'down'].includes(body.direction)) &&
    (action !== 'drag' || (target(body.from) && target(body.to))) && (action !== 'fill' || fields(body.fields));
  if (!ok) throw new DoorError(400, 'That browser request isn’t valid.');
  if (action === 'type' && !body.text) throw new DoorError(400, 'Give the text to type.');
  if ((action === 'click' || action === 'hover') && !body.ref && !body.text && (body.x === undefined || body.y === undefined)) throw new DoorError(400, 'Give a ref, a text or label, or x and y.');
  if (action === 'wait' && !body.text && !body.gone && !body.seconds) throw new DoorError(400, 'Give text to wait for, text to wait to go, or seconds.');
  if (action === 'fill') for (const item of body.fields) item.text = item.text.replace(/\r\n?/g, '\n');
  if (action === 'select' && !body.option) throw new DoorError(400, 'Give the option to choose.');
  if (action === 'press' && !body.key) throw new DoorError(400, 'Give the key to press.');
  if (action === 'navigate' && !body.url) throw new DoorError(400, 'Give a web address, or back, forward or reload.');
  if (action === 'type') body.text = body.text.replace(/\r\n?/g, '\n');
  return body;
}

function createClaudeDoor({ file, listTabs, readTab, openChat, sendMessage, browserAction }) {
  let server = null;
  let token = '';
  let port = 0;

  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  function allowed(req) {
    if (req.headers.origin !== undefined || req.headers.host !== `127.0.0.1:${port}`) return false;
    const given = Buffer.from(String(req.headers.authorization || ''));
    const expected = Buffer.from(`Bearer ${token}`);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY) reject(new DoorError(413, 'Request too large'));
        else chunks.push(chunk);
      });
      req.on('end', () => {
        try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
        catch { reject(new DoorError(400, 'Body must be JSON')); }
      });
      req.on('error', reject);
    });
  }

  async function route(req, signal) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const [first, id, action, ...rest] = url.pathname.split('/').filter(Boolean);
    if (first !== 'tabs' || rest.length) throw new DoorError(404, 'Not found');
    if (!id && req.method === 'GET') return { tabs: listTabs() };
    if (id && !action && req.method === 'GET') return readTab(id);
    if (id && (action === 'open' || action === 'send') && req.method === 'POST') {
      const { name, text, submit } = await readBody(req);
      if (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME) throw new DoorError(400, 'Give the chat name');
      if (action === 'open') return openChat(id, name.trim());
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) throw new DoorError(400, `Give the message text (up to ${MAX_TEXT} characters)`);
      // Browser only: Enter after typing, unless the request says false.
      return sendMessage(id, name.trim(), text.replace(/\r\n?/g, '\n').trim(), signal, submit !== false);
    }
    if (id && action === 'browser' && req.method === 'POST' && browserAction) return browserAction(id, browserRequest(await readBody(req)), signal);
    throw new DoorError(404, 'Not found');
  }

  async function handle(req, res) {
    if (!allowed(req)) {
      send(res, 403, { error: 'Forbidden' });
      return;
    }
    try {
      const request = new AbortController();
      res.once('close', () => request.abort());
      const result = await route(req, request.signal);
      if (result === null) send(res, 404, { error: 'No such tab' });
      else send(res, 200, result);
    } catch (error) {
      send(res, error.status || 500, { error: error.message || 'Something went wrong' });
    }
  }

  async function start() {
    if (server) return;
    token = crypto.randomBytes(32).toString('base64url');
    const starting = http.createServer((req, res) => { void handle(req, res); });
    server = starting;
    try {
      await new Promise((resolve, reject) => {
        starting.once('error', reject);
        starting.once('close', resolve);
        starting.listen(0, '127.0.0.1', resolve);
      });
      if (server !== starting) {
        starting.close();
        return;
      }
      port = starting.address().port;
      const temp = `${file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ port, token, pid: process.pid }), { mode: 0o600 });
      fs.renameSync(temp, file);
    } catch (error) {
      starting.close();
      if (server === starting) server = null;
      throw error;
    }
  }

  function stop() {
    if (!server) return;
    server.close();
    server.closeAllConnections();
    server = null;
    token = '';
    fs.rmSync(file, { force: true });
  }

  return { start, stop, isOpen: () => !!server };
}

// Runs inside a tab, in an isolated world the site's own scripts can't reach or fake.
// WhatsApp gets structure (chat list, open chat, messages); other sites give their text.
function readInPage() {
  const LIMIT = 40000;
  const tidy = (text) => String(text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const oneLine = (text) => tidy(text).split('\n').map((line) => line.trim()).filter(Boolean).join(' | ');
  const cap = (text) => (text.length > LIMIT ? `${text.slice(0, LIMIT)}\n[cut]` : text);
  // Like innerText, but keeps emoji, which WhatsApp draws as images with the emoji as alt.
  const textOf = (root) => {
    let out = '';
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { out += node.nodeValue; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.namespaceURI === 'http://www.w3.org/2000/svg') return; // icons, whose titles are icon names
      if (node.tagName === 'IMG') { out += node.alt || ''; return; }
      if (node.tagName === 'BR') { out += '\n'; return; }
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return;
      const block = !style.display.startsWith('inline') && style.display !== 'contents';
      if (block) out += '\n';
      for (const child of node.childNodes) walk(child);
      if (block) out += '\n';
    };
    if (root) walk(root);
    return out;
  };
  if (location.hostname !== 'web.whatsapp.com') {
    return { text: cap(tidy((document.querySelector('main, [role="main"]') || document.body)?.innerText)), page: cap(tidy(document.body?.innerText)) };
  }
  // WhatsApp's class names change often, so rows are found by shape: the element whose
  // children most often pass `test` holds the list. Rows are put in on-screen order.
  const rowsIn = (root, test) => {
    let list = null;
    let most = 0;
    for (const element of [root, ...root.querySelectorAll('*')]) {
      let count = 0;
      for (const child of element.children) if (test(child)) count += 1;
      if (count > most) { list = element; most = count; }
    }
    return list ? [...list.children].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top) : [];
  };
  const side = document.querySelector('#pane-side');
  if (!side) return { linked: false, text: cap(tidy(document.body?.innerText)) };
  const chats = rowsIn(side, (child) => child.querySelector('span[title]')).map((row) => oneLine(textOf(row))).filter(Boolean);
  const list = chats.length ? {} : { listText: cap(tidy(side.innerText)) };
  const main = document.querySelector('#main');
  if (!main) return { linked: true, chats, ...list, open: null };
  const header = tidy(textOf(main.querySelector('header'))).split('\n').map((line) => line.trim()).filter(Boolean);
  // A contact without a photo shows initials ("TR") before the name.
  if (header.length > 1 && /^\p{Lu}{1,3}$/u.test(header[0])) header.shift();
  const messages = rowsIn(main, (child) => child.querySelector('[data-pre-plain-text]')).map((row) => {
    const stamp = row.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text') || '';
    return `${stamp}${oneLine(textOf(row))}`;
  }).filter(Boolean);
  return {
    linked: true,
    chats,
    ...list,
    open: { chat: header[0] || '', status: header.slice(1).join(' | '), messages: messages.length ? messages : undefined, text: messages.length ? undefined : cap(tidy(main.innerText)) }
  };
}

// Opens the conversation whose name matches, the way a click would. Returns what it did.
function openInPage(name) {
  const wanted = name.toLowerCase();
  const press = (target) => {
    for (const type of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  };
  if (location.hostname === 'web.whatsapp.com') {
    const side = document.querySelector('#pane-side');
    if (!side) return { opened: false, reason: 'This WhatsApp tab is not linked.' };
    // The same row finder as readInPage; each row's first span[title] is the chat's name
    // (a later one holds the last message).
    let list = null;
    let most = 0;
    for (const element of [side, ...side.querySelectorAll('*')]) {
      let count = 0;
      for (const child of element.children) if (child.querySelector('span[title]')) count += 1;
      if (count > most) { list = element; most = count; }
    }
    const names = (list ? [...list.children] : []).map((row) => row.querySelector('span[title]')).filter((span) => span?.title.trim());
    const match = names.find((span) => span.title.toLowerCase() === wanted)
      || names.find((span) => span.title.toLowerCase().includes(wanted));
    if (!match) return { opened: false, reason: 'No chat by that name in the chat list shown now.', visible: [...new Set(names.map((span) => span.title))].slice(0, 40) };
    press(match);
    return { opened: true, chat: match.title };
  }
  const lines = (element) => String(element.innerText || '').split('\n').map((line) => line.trim().toLowerCase()).filter(Boolean);
  const clickable = [...document.querySelectorAll('a, [role="link"], [role="row"], [role="listitem"], [role="button"], [role="gridcell"], li')]
    .filter((element) => element.offsetParent !== null);
  const exact = clickable.filter((element) => lines(element).includes(wanted));
  const loose = exact.length ? exact : clickable.filter((element) => lines(element).some((line) => line.includes(wanted)));
  const target = loose.sort((a, b) => a.innerText.length - b.innerText.length)[0];
  if (!target) return { opened: false, reason: 'No conversation by that name on the page shown now.' };
  press(target);
  return { opened: true, chat: lines(target)[0] || name };
}

// False while WhatsApp's chat list (or the open chat's messages) hasn't been drawn: it
// blanks the list when new data arrives and draws it again on the next frame.
function drawnInPage() {
  // A Discord channel shows its messages a moment after the page is up.
  if (location.hostname === 'discord.com' && /^\/channels\/[^/]+\/\d+/.test(location.pathname)) return !!document.querySelector('[id^="chat-messages-"]');
  if (location.hostname !== 'web.whatsapp.com') return true;
  const side = document.querySelector('#pane-side');
  if (!side) return true;
  const main = document.querySelector('#main');
  return side.querySelectorAll('span[title]').length > 1 && (!main || !!main.querySelector('[data-pre-plain-text]'));
}

// Puts the cursor in WhatsApp's chat search, for a chat that isn't in the list shown.
function focusSearchInPage() {
  const box = document.querySelector('#side [contenteditable="true"], #side input[type="text"], #side input[role="textbox"]');
  if (!box) return false;
  box.focus();
  return document.activeElement === box || box.contains(document.activeElement);
}

// The open chat's message box: 'focus' puts the cursor there (refusing when it holds a
// draft, so nothing the user was typing goes out), 'text' says what it holds (emoji
// included), 'send' presses the site's own Send button.
function composerInPage(action) {
  const visible = (element) => element.getClientRects().length > 0;
  const whatsapp = location.hostname === 'web.whatsapp.com';
  const scope = whatsapp ? document.querySelector('#main footer') : (document.querySelector('main, [role="main"]') || document.body);
  const box = scope && [...scope.querySelectorAll('[contenteditable="true"], textarea')].filter(visible).at(-1);
  if (!box) return { ok: false, reason: 'There is no message box. Open a chat first.' };
  let text = box.value;
  if (text === undefined) {
    const copy = box.cloneNode(true);
    for (const image of copy.querySelectorAll('img[alt]')) image.replaceWith(image.alt);
    text = copy.textContent;
  }
  text = text.trim();
  if (action === 'text') return { ok: true, text };
  if (action === 'focus') {
    if (text) return { ok: false, reason: 'The message box already holds a draft. Send or clear it first.', draft: text };
    box.focus();
    return { ok: document.activeElement === box || box.contains(document.activeElement) };
  }
  const area = box.closest('form, footer') || scope;
  const label = (element) => `${element.getAttribute('aria-label') || ''}\n${element.innerText || ''}`.split('\n').map((line) => line.trim().toLowerCase());
  const button = [...area.querySelectorAll('button, [role="button"]')].filter(visible)
    .find((element) => label(element).includes('send') || element.querySelector('[data-icon="send"], [data-icon*="-send"]'));
  if (!button) return { ok: false };
  button.click();
  return { ok: true };
}

// The Browser tab's page: its text, links, buttons and form fields. A password field shows
// that it is one, never what it holds, even after "show password" makes it a text field.
function browserReadInPage() {
  const LIMIT = 40000;
  const tidy = (text) => String(text || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const line = (text, max = 160) => { const one = String(text || '').replace(/\s+/g, ' ').trim(); return one.length > max ? `${one.slice(0, max)}…` : one; };
  const shown = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  const isPassword = (element) => element.type === 'password' || /password/i.test(element.getAttribute('autocomplete') || '') || /passw|pwd|passcode/i.test(`${element.name || ''} ${element.id || ''}`);
  const labelOf = (element) => {
    const byIds = (ids) => String(ids || '').split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
    const label = element.labels?.[0]?.cloneNode(true);
    for (const control of label ? label.querySelectorAll('input, select, textarea, button') : []) control.remove();
    return [element.getAttribute('aria-label'), byIds(element.getAttribute('aria-labelledby')), label?.textContent, element.placeholder, element.title, element.name]
      .map((text) => line(text, 120)).find(Boolean) || '';
  };
  const text = tidy(document.body?.innerText);
  const links = [];
  const seen = new Set();
  for (const link of document.querySelectorAll('a[href]')) {
    if (links.length >= 150) break;
    if (!/^https?:/i.test(link.href) || seen.has(link.href) || !shown(link)) continue;
    const label = line(link.innerText || link.getAttribute('aria-label') || link.title || link.querySelector('img[alt]')?.alt, 120);
    if (!label) continue;
    seen.add(link.href);
    links.push({ text: label, href: link.href });
  }
  const buttons = [...new Set([...document.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')].filter(shown)
    .map((button) => line(button.innerText || button.value || button.getAttribute('aria-label') || button.title, 80)).filter(Boolean))].slice(0, 80);
  const fields = [...document.querySelectorAll('input, textarea, select, [contenteditable="true"], [contenteditable=""]')]
    .filter((field) => shown(field) && !['hidden', 'submit', 'button', 'reset', 'image'].includes(field.type)).slice(0, 60).map((field) => {
      const about = { label: labelOf(field), type: field.tagName === 'INPUT' ? field.type : field.tagName.toLowerCase() };
      if (isPassword(field)) return { label: about.label, password: true };
      if (field.type === 'checkbox' || field.type === 'radio') return { ...about, checked: field.checked };
      const value = field.tagName === 'SELECT' ? field.selectedOptions[0]?.text : field.value ?? field.innerText;
      return { ...about, value: line(value, 300) };
    });
  return { pageTitle: document.title, text: text.length > LIMIT ? `${text.slice(0, LIMIT)}\n[cut]` : text, links, buttons, fields };
}

// Clicks the link, button, tab or box whose text or label matches, the smallest one first.
// A link that would open a new window comes back as its address, for Relay to open in the tab.
function clickInPage(name) {
  const wanted = String(name).replace(/\s+/g, ' ').trim().toLowerCase();
  const shown = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  const labels = (element) => [element.innerText, element.value, element.getAttribute('aria-label'), element.title, element.querySelector('img[alt]')?.alt]
    .flatMap((text) => String(text || '').split('\n')).map((text) => text.replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean);
  const candidates = [...document.querySelectorAll('a[href], button, input[type="submit"], input[type="button"], input[type="checkbox"], input[type="radio"], summary, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"]')]
    .filter((element) => shown(element) && !element.disabled);
  const exact = candidates.filter((element) => labels(element).includes(wanted));
  const found = exact.length ? exact : candidates.filter((element) => labels(element).some((text) => text.includes(wanted)));
  const target = found.sort((a, b) => String(a.innerText || '').length - String(b.innerText || '').length)[0];
  if (!target) return { opened: false, reason: 'Nothing on the page shown now has that text or label.', visible: [...new Set(candidates.map((element) => labels(element)[0]).filter(Boolean))].slice(0, 60) };
  const clicked = labels(target)[0] || name;
  if (target.matches('a[href]') && /^https?:/i.test(target.href) && ['_blank', '_new'].includes(target.target)) return { opened: true, clicked, href: target.href };
  target.scrollIntoView({ block: 'center' });
  target.click();
  return { opened: true, clicked };
}

// A form field in the Browser tab: 'find' looks for the field whose label, placeholder or name
// matches, 'focus' also puts the cursor in it, and 'text' says what the focused field holds.
// Password fields are never focused or read.
function fieldInPage(action, name) {
  const isPassword = (element) => element.type === 'password' || /password/i.test(element.getAttribute('autocomplete') || '') || /passw|pwd|passcode/i.test(`${element.name || ''} ${element.id || ''}`);
  const editable = (element) => (element.matches('textarea, [contenteditable="true"], [contenteditable=""]') ||
    (element.tagName === 'INPUT' && !['hidden', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio', 'file', 'range', 'color'].includes(element.type))) &&
    !element.disabled && !element.readOnly && element.getClientRects().length > 0;
  if (action === 'text') {
    const field = document.activeElement;
    if (!field || !editable(field) || isPassword(field)) return { ok: false };
    return { ok: true, text: String(field.value ?? field.innerText ?? '').trim() };
  }
  const line = (text) => String(text || '').replace(/\s+/g, ' ').trim();
  const labelOf = (element) => {
    const byIds = (ids) => String(ids || '').split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
    const label = element.labels?.[0]?.cloneNode(true);
    for (const control of label ? label.querySelectorAll('input, select, textarea, button') : []) control.remove();
    return [element.getAttribute('aria-label'), byIds(element.getAttribute('aria-labelledby')), label?.textContent, element.placeholder, element.title, element.name]
      .map(line).find(Boolean) || '';
  };
  const wanted = line(name).toLowerCase();
  const fields = [...document.querySelectorAll('input, textarea, [contenteditable="true"], [contenteditable=""]')].filter(editable)
    .map((element) => ({ element, label: labelOf(element) }));
  const match = fields.find((field) => field.label.toLowerCase() === wanted) || fields.find((field) => field.label.toLowerCase().includes(wanted));
  if (!match) return { ok: false, reason: 'No field by that name on the page shown now.', visible: [...new Set(fields.map((field) => field.label).filter(Boolean))].slice(0, 40) };
  if (isPassword(match.element)) return { ok: false, reason: 'Relay never types into a password field. Ask the user to type it.' };
  if (action !== 'focus') return { ok: true, field: match.label };
  match.element.focus();
  return { ok: document.activeElement === match.element || match.element.contains(document.activeElement), field: match.label };
}

// The Browser tab's tools, run in Relay's isolated world, where the site's scripts can't see or
// fake them. 'snapshot' gives the page text and a numbered list of what can be clicked or filled;
// the refs (e1, e2…) stay with their elements until the page changes, kept in this world's own
// global. 'locate' scrolls a target into view and gives the point to click, 'press' clicks it
// from script when something covers it, 'field' finds (and with focus, enters) a field, 'text'
// reads the focused field, 'select' picks a dropdown option, 'read' gives the page text alone.
// Same-site frames are included, and so is what web components draw inside themselves (Reddit).
// A password field (by type, autocomplete, or a name or id that says password) is never read,
// entered or typed into.
function browserInPage(command, args = {}) {
  const store = globalThis.__relayBrowser || (globalThis.__relayBrowser = { ids: new WeakMap(), refs: new Map(), next: 1, doc: null });
  if (store.doc !== document) Object.assign(store, { ids: new WeakMap(), refs: new Map(), next: 1, doc: document });
  const line = (text, max = 160) => { const one = String(text || '').replace(/\s+/g, ' ').trim(); return one.length > max ? `${one.slice(0, max)}…` : one; };
  const isPassword = (element) => element.type === 'password' || /password/i.test(element.getAttribute?.('autocomplete') || '') || /passw|pwd|passcode/i.test(`${element.name || ''} ${element.id || ''}`);
  const shown = (element) => {
    if (!element.getClientRects().length) return false;
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0;
  };
  // The page as it is drawn: a web component's own parts, with what the page put in its slots.
  let components = false;
  const nodesOf = (node) => {
    if (node.shadowRoot) { components = true; return [...node.shadowRoot.childNodes]; }
    const slotted = node.tagName === 'SLOT' ? node.assignedNodes() : [];
    return slotted.length ? slotted : [...node.childNodes];
  };
  const partsOf = (element) => nodesOf(element).filter((node) => node.nodeType === Node.ELEMENT_NODE);
  const outer = (element) => element.assignedSlot || element.parentElement || element.getRootNode().host || null;
  const inside = (element, wanted) => { for (let at = element; at; at = outer(at)) if (at === wanted) return true; return false; };
  const deepest = (root, pick) => { let at = pick(root); while (at?.shadowRoot) { const next = pick(at.shadowRoot); if (!next || next === at) break; at = next; } return at; };
  const drawnText = (root) => {
    let text = '';
    const add = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { text += node.nodeValue.replace(/\s+/g, ' '); return; }
      if (node.nodeType !== Node.ELEMENT_NODE || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'svg'].includes(node.tagName)) return;
      if (node.tagName === 'BR') { text += '\n'; return; }
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return;
      const block = !style.display.startsWith('inline') && style.display !== 'contents';
      if (block) text += '\n';
      for (const child of nodesOf(node)) add(child);
      if (block) text += '\n';
    };
    if (root) add(root);
    return text.replace(/ *\n */g, '\n').replace(/ {2,}/g, ' ');
  };
  const docs = [];
  const frames = [];
  const framesIn = (element, found = []) => {
    if (element.tagName === 'IFRAME' || element.tagName === 'FRAME') found.push(element);
    for (const part of partsOf(element)) framesIn(part, found);
    return found;
  };
  const walk = (doc) => {
    docs.push(doc);
    for (const frame of framesIn(doc.documentElement)) {
      let inner = null;
      try { inner = frame.contentDocument; } catch { inner = null; }
      if (inner?.body) walk(inner);
      else if (frame.src && /^https?:/i.test(frame.src)) frames.push(frame.src);
    }
  };
  walk(document);
  // innerText leaves out what components draw, and the page's own words in their slots.
  const wordsOf = (element) => (components && (element.shadowRoot || element.getRootNode() !== element.ownerDocument || [...element.querySelectorAll('*')].some((part) => part.shadowRoot)) ? drawnText(element) : element.innerText);
  const textOf = (element) => line(wordsOf(element) || element.textContent, 120);
  // A label's own words, without the options or values of the controls inside it.
  const labelText = (label) => {
    const copy = label.cloneNode(true);
    for (const control of copy.querySelectorAll('input, select, textarea, button')) control.remove();
    return line(copy.textContent, 120);
  };
  const nameOf = (element) => {
    const root = element.getRootNode();
    const byIds = (ids) => String(ids || '').split(/\s+/).map((id) => root.getElementById?.(id)?.innerText || '').join(' ');
    const own = element.matches('input, textarea, select') ? '' : textOf(element);
    return [element.getAttribute('aria-label'), byIds(element.getAttribute('aria-labelledby')), element.labels?.[0] && labelText(element.labels[0]),
      own, element.matches('input[type="submit"], input[type="button"]') ? element.value : '', element.placeholder, element.title,
      element.querySelector?.('img[alt]')?.alt, element.alt, element.name].map((text) => line(text, 120)).find(Boolean) || '';
  };
  const TEXT_INPUT = (element) => element.tagName === 'INPUT' && !['hidden', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio', 'file', 'range', 'color'].includes(element.type);
  const editable = (element) => (TEXT_INPUT(element) || element.matches('textarea, [contenteditable="true"], [contenteditable=""]') || /^(textbox|searchbox)$/.test(element.getAttribute('role') || '')) && !element.disabled && !element.readOnly;
  const roleOf = (element) => {
    const role = element.getAttribute('role');
    if (role) return role;
    const tag = element.tagName;
    if (tag === 'A') return 'link';
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
    if (tag === 'SELECT') return 'combobox';
    if (tag === 'TEXTAREA' || element.isContentEditable) return 'textbox';
    if (tag === 'INPUT') return { checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', image: 'button', range: 'slider', number: 'spinbutton', search: 'searchbox', file: 'file' }[element.type] || 'textbox';
    return 'clickable';
  };
  const CONTROLS = 'a[href], button, input:not([type="hidden"]), textarea, select, summary, [contenteditable="true"], [contenteditable=""], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], [role="combobox"], [role="textbox"], [role="searchbox"], [role="slider"], [role="spinbutton"], [role="treeitem"], [tabindex]:not([tabindex="-1"])';
  // What a person could click or fill: real controls, plus the outermost pointer-cursor elements
  // that sites draw as buttons without saying so.
  const controls = () => {
    const found = [];
    const visit = (element, within, pointed) => {
      const control = element.matches(CONTROLS);
      let points = false;
      if (control) {
        if (shown(element)) found.push(element);
      } else if (!within) {
        points = element.ownerDocument.defaultView.getComputedStyle(element).cursor === 'pointer';
        if (points && !pointed && shown(element) && nameOf(element) && textOf(element).length <= 100) found.push(element);
      }
      for (const part of partsOf(element)) visit(part, within || control, points);
    };
    for (const doc of docs) if (doc.body) visit(doc.body, false, false);
    return found;
  };
  const refOf = (element) => {
    let ref = store.ids.get(element);
    if (!ref) { ref = `e${store.next++}`; store.ids.set(element, ref); }
    store.refs.set(ref, element);
    return ref;
  };
  // Ads carry links of thousands of characters, which only fill an assistant's reading space.
  const cut = (href) => (href.length > 300 ? href.slice(0, 100) + '…' : href);
  const describe = (element) => {
    const item = { ref: refOf(element), role: roleOf(element), name: nameOf(element) };
    if (isPassword(element)) return { ...item, password: true };
    if (element.disabled) item.disabled = true;
    if (element.matches('a[href]') && /^https?:/i.test(element.href)) item.href = cut(element.href);
    if (element.type === 'checkbox' || element.type === 'radio') item.checked = element.checked;
    else if (element.getAttribute('aria-checked')) item.checked = element.getAttribute('aria-checked') === 'true';
    if (element.getAttribute('aria-selected') === 'true') item.selected = true;
    if (element.getAttribute('aria-expanded')) item.expanded = element.getAttribute('aria-expanded') === 'true';
    if (element.tagName === 'SELECT') {
      item.value = element.selectedOptions[0]?.text || '';
      item.options = [...element.options].slice(0, 50).map((option) => line(option.text, 80));
    } else if (editable(element) || TEXT_INPUT(element)) item.value = line(element.value ?? element.innerText, 300);
    return item;
  };
  // A ref, the text or label of something to click, or a field's label or placeholder.
  const find = ({ ref, text, field }) => {
    if (ref) {
      const element = store.refs.get(ref);
      if (!element) return { error: `There is no ${ref} on this page. Take a new snapshot.` };
      if (!element.isConnected || !shown(element)) return { error: `${ref} is no longer on the page. Take a new snapshot.` };
      return { element };
    }
    const wanted = line(text || field, 500).toLowerCase();
    if (!wanted) return { error: 'Give a ref from browser_snapshot, or the text or label to look for.' };
    const pool = controls().filter((element) => (field ? editable(element) || element.tagName === 'SELECT' || isPassword(element) : true));
    const names = (element) => [nameOf(element), ...String(wordsOf(element) || '').split('\n')].map((name) => line(name, 500).toLowerCase()).filter(Boolean);
    const exact = pool.filter((element) => names(element).includes(wanted));
    const loose = exact.length ? exact : pool.filter((element) => names(element).some((name) => name.includes(wanted)));
    const element = loose.sort((a, b) => String(a.innerText || '').length - String(b.innerText || '').length)[0];
    if (!element) return { error: field ? 'No field by that name on the page shown now.' : 'Nothing on the page shown now has that text or label.', visible: [...new Set(pool.map(nameOf).filter(Boolean))].slice(0, 60) };
    return { element };
  };
  const pageText = () => docs.map((doc, index) => (index ? `\n[frame ${doc.location.href}]\n` : '') + String((components ? drawnText(doc.body) : doc.body?.innerText) || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()).join('\n');
  if (command === 'read') return { text: pageText() };
  if (command === 'snapshot') {
    // Some assistants get only the start of an answer over 50,000 characters, so all of one stays
    // under that: a part of a long text, and of many controls the ones nearest the screen.
    const LIMIT = 20000;
    const ROOM = 22000;
    const text = pageText();
    const start = Math.max(0, Math.min(Number(args.start) || 0, text.length));
    const short = args.brief ? 4000 : LIMIT;
    const away = (element) => { const { top, bottom } = element.getBoundingClientRect(); return Math.max(0, top - innerHeight, -bottom); };
    const all = controls().map((element, at) => ({ element, at, away: away(element) }));
    const listed = [];
    let used = 0;
    for (const one of [...all].sort((a, b) => a.away - b.away || a.at - b.at)) {
      one.item = describe(one.element);
      used += JSON.stringify(one.item).length + 4;
      if (used > ROOM) break;
      listed.push(one);
    }
    const elements = listed.sort((a, b) => a.at - b.at).map(({ item }) => item);
    const scroller = document.scrollingElement || document.documentElement;
    return {
      pageTitle: document.title,
      text: text.slice(start, start + short), textStart: start, textLength: text.length,
      ...(start + short < text.length ? { more: args.brief ? 'Cut short: call browser_snapshot for all of it.' : `More text: call browser_snapshot with start ${start + short}.` } : {}),
      ...(frames.length ? { otherFrames: frames.slice(0, 20).map(cut) } : {}),
      ...(elements.length < all.length ? { moreElements: `Listed ${elements.length} of ${all.length}, the nearest to the screen. Click others by their text, or scroll to them and take a new snapshot.` } : {}),
      elements,
      scroll: { top: Math.round(scroller.scrollTop), height: scroller.scrollHeight, view: innerHeight }
    };
  }
  if (command === 'locate' || command === 'press') {
    const { element, error, visible } = find(args);
    if (error) return { ok: false, reason: error, ...(visible ? { visible } : {}) };
    const name = nameOf(element) || args.text || args.ref;
    if (command === 'press') { element.click(); return { ok: true, name }; }
    let link = element;
    while (link && !link.matches('a[href]')) link = outer(link);
    if (link && /^https?:/i.test(link.href) && ['_blank', '_new'].includes(link.target)) return { ok: true, name, href: link.href };
    if (!args.noScroll) element.scrollIntoView({ block: 'center', inline: 'center' });
    const box = element.getBoundingClientRect();
    const view = element.ownerDocument.defaultView;
    const localX = Math.min(Math.max(box.left + box.width / 2, 1), view.innerWidth - 1);
    const localY = Math.min(Math.max(box.top + box.height / 2, 1), view.innerHeight - 1);
    const hit = deepest(element.ownerDocument, (root) => root.elementFromPoint(localX, localY));
    let x = localX;
    let y = localY;
    for (let current = view; current.frameElement; current = current.parent) {
      const frame = current.frameElement.getBoundingClientRect();
      x += frame.left + current.frameElement.clientLeft;
      y += frame.top + current.frameElement.clientTop;
    }
    return { ok: true, name, x, y, hit: !!hit && (inside(hit, element) || (hit.tagName === 'LABEL' && inside(element, hit))) };
  }
  if (command === 'field') {
    const { element, error, visible } = find({ ...args, field: args.field || undefined });
    if (error) return { ok: false, reason: error, ...(visible ? { visible } : {}) };
    if (isPassword(element)) return { ok: false, reason: 'Relay never types into a password field. Ask the user to type it.' };
    if (!editable(element)) return { ok: false, reason: element.tagName === 'SELECT' ? 'That is a dropdown: use browser_select.' : 'That isn’t a field you can type in.' };
    const name = nameOf(element) || args.field || args.ref;
    if (!args.focus) return { ok: true, name };
    element.scrollIntoView({ block: 'center' });
    element.focus();
    const active = deepest(element.ownerDocument, (root) => root.activeElement);
    return { ok: !!active && inside(active, element), name };
  }
  if (command === 'text') {
    let element = deepest(document, (root) => root.activeElement);
    while (element?.tagName === 'IFRAME' || element?.tagName === 'FRAME') {
      try { element = deepest(element.contentDocument, (root) => root.activeElement); } catch { element = null; }
    }
    if (!element || !editable(element) || isPassword(element)) return { ok: false };
    return { ok: true, text: String(element.value ?? element.innerText ?? '').trim() };
  }
  if (command === 'select') {
    const { element, error, visible } = find({ ...args, field: args.field || undefined });
    if (error) return { ok: false, reason: error, ...(visible ? { visible } : {}) };
    if (element.tagName !== 'SELECT') return { ok: false, reason: 'That isn’t a dropdown list. Click it, then click the option you want.' };
    if (element.disabled) return { ok: false, reason: 'That dropdown is turned off.' };
    const wanted = line(args.option, 300).toLowerCase();
    const options = [...element.options];
    const option = options.find((item) => line(item.text).toLowerCase() === wanted || item.value.toLowerCase() === wanted) ||
      options.find((item) => line(item.text).toLowerCase().includes(wanted));
    if (!option) return { ok: false, reason: 'No option by that name.', options: options.slice(0, 50).map((item) => line(item.text, 80)) };
    element.focus();
    element.value = option.value;
    for (const type of ['input', 'change']) element.dispatchEvent(new Event(type, { bubbles: true }));
    return { ok: true, name: nameOf(element), option: line(option.text, 80) };
  }
  return { ok: false, reason: 'Unknown browser command.' };
}

module.exports = { BROWSER_KEYS, createClaudeDoor, readInPage, openInPage, drawnInPage, focusSearchInPage, composerInPage, browserReadInPage, clickInPage, fieldInPage, browserInPage };
