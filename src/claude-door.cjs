'use strict';

// Local service for MCP clients. Relay checks the current profile, mode and app on each request.
// The app still refuses a debugging port, which would hand any program every page and
// cookie. This door can list the tabs, read what a tab shows, open a chat by name (or a
// link on the tab's own site) and send a text message in a chat, nothing else. It listens
// on 127.0.0.1 only, needs the token
// written to the user's own profile (rotated when permissions change), and
// turns away web pages (an Origin header or a Host other than 127.0.0.1).
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');

const MAX_BODY = 32768;
const MAX_TEXT = 4000;

class DoorError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createClaudeDoor({ file, listTabs, readTab, openChat, sendMessage }) {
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
      const { name, text } = await readBody(req);
      if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new DoorError(400, 'Give the chat name');
      if (action === 'open') return openChat(id, name.trim());
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) throw new DoorError(400, `Give the message text (up to ${MAX_TEXT} characters)`);
      return sendMessage(id, name.trim(), text.replace(/\r\n?/g, '\n').trim(), signal);
    }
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

module.exports = { createClaudeDoor, readInPage, openInPage, drawnInPage, focusSearchInPage, composerInPage };
