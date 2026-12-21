'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { createClaudeDoor } = require('../src/claude-door.cjs');

function openDoor() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duo-door-'));
  const file = path.join(folder, 'claude-door.json');
  const opened = [];
  const sent = [];
  const door = createClaudeDoor({
    file,
    listTabs: () => [{ id: 'personal', unread: 2 }],
    readTab: (id) => (id === 'personal' ? { id, chats: ['Freddy | hi'] } : null),
    openChat: (id, name) => { opened.push([id, name]); return { id, opened: true, chat: name }; },
    sendMessage: (id, name, text) => { sent.push([id, name, text]); return { id, chat: name, sent: true }; }
  });
  return { door, file, folder, opened, sent };
}

// A raw request, so the test controls every header (fetch would add its own).
function request(port, { method = 'GET', pathname = '/tabs', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers, setHost: false }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('the door answers only with its token, from 127.0.0.1, and never to a web page', async (t) => {
  const { door, file, folder, opened, sent } = openDoor();
  t.after(() => { door.stop(); fs.rmSync(folder, { recursive: true, force: true }); });
  await door.start();
  const { port, token } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const host = `127.0.0.1:${port}`;
  const auth = `Bearer ${token}`;

  assert.equal((await request(port, { headers: { host } })).status, 403, 'no token');
  assert.equal((await request(port, { headers: { host, authorization: 'Bearer wrong' } })).status, 403, 'wrong token');
  assert.equal((await request(port, { headers: { host, authorization: auth, origin: 'https://evil.test' } })).status, 403, 'a web page');
  assert.equal((await request(port, { headers: { host: `evil.test:${port}`, authorization: auth } })).status, 403, 'DNS rebinding');

  const ok = await request(port, { headers: { host, authorization: auth } });
  assert.deepEqual(ok, { status: 200, body: { tabs: [{ id: 'personal', unread: 2 }] } });
  assert.deepEqual((await request(port, { pathname: '/tabs/personal', headers: { host, authorization: auth } })).body, { id: 'personal', chats: ['Freddy | hi'] });
  assert.equal((await request(port, { pathname: '/tabs/nope', headers: { host, authorization: auth } })).status, 404);
  assert.equal((await request(port, { method: 'DELETE', pathname: '/tabs/personal', headers: { host, authorization: auth } })).status, 404);
  assert.equal((await request(port, { method: 'POST', pathname: '/tabs/personal/open', headers: { host, authorization: auth }, body: '{}' })).status, 400);
  const open = await request(port, { method: 'POST', pathname: '/tabs/personal/open', headers: { host, authorization: auth }, body: JSON.stringify({ name: ' Freddy ' }) });
  assert.equal(open.status, 200);
  assert.deepEqual(opened, [['personal', 'Freddy']]);

  const post = (body) => request(port, { method: 'POST', pathname: '/tabs/business/send', headers: { host, authorization: auth }, body: JSON.stringify(body) });
  assert.equal((await post({ name: 'Freddy' })).status, 400, 'no text');
  assert.equal((await post({ name: 'Freddy', text: '   ' })).status, 400, 'blank text');
  assert.equal((await post({ name: 'Freddy', text: 'x'.repeat(4001) })).status, 400, 'too long');
  assert.equal((await post({ text: 'hi' })).status, 400, 'no chat');
  assert.equal((await post({ name: 'Freddy', text: ' see you\r\nat 5 ' })).status, 200);
  assert.deepEqual(sent, [['business', 'Freddy', 'see you\nat 5']]);
});

test('closing the door removes its file and stops answering; a new door gets a new token', async () => {
  const { door, file, folder } = openDoor();
  await door.start();
  const first = JSON.parse(fs.readFileSync(file, 'utf8'));
  door.stop();
  assert.equal(fs.existsSync(file), false);
  await assert.rejects(request(first.port));
  await door.start();
  const second = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.notEqual(second.token, first.token);
  door.stop();
  fs.rmSync(folder, { recursive: true, force: true });
});

test('revoking access during startup cannot restore a token', async t => {
  const { door, file, folder } = openDoor();
  t.after(() => { door.stop(); fs.rmSync(folder, { recursive: true, force: true }); });
  const pending = door.start();
  door.stop();
  await pending;
  assert.equal(door.isOpen(), false);
  assert.equal(fs.existsSync(file), false);
  await door.start();
  assert.ok(fs.existsSync(file));
});

test('the MCP server lists its tools and reads through the door', async (t) => {
  const { door, file, folder } = openDoor();
  t.after(() => { door.stop(); fs.rmSync(folder, { recursive: true, force: true }); });
  await door.start();
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'server.mjs')], { env: { ...process.env, DUO_DOOR_FILE: file } });
  t.after(() => server.kill());
  const replies = [];
  let buffer = '';
  server.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      replies.push(JSON.parse(buffer.slice(0, index)));
      buffer = buffer.slice(index + 1);
    }
  });
  const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  send({ id: 3, method: 'tools/call', params: { name: 'read_tab', arguments: { tab: 'personal' } } });
  send({ id: 4, method: 'tools/call', params: { name: 'open_chat', arguments: { tab: 'personal', name: 'Freddy' } } });
  for (let tries = 0; replies.length < 4 && tries < 100; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
  const byId = Object.fromEntries(replies.map((reply) => [reply.id, reply]));
  assert.equal(byId[1].result.serverInfo.name, 'relay');
  assert.deepEqual(byId[2].result.tools.map((tool) => tool.name), ['list_tabs', 'read_tab', 'open_chat', 'browser_snapshot', 'browser_screenshot', 'browser_click', 'browser_type', 'browser_select', 'browser_press', 'browser_scroll', 'browser_fill_form', 'browser_hover', 'browser_drag', 'browser_wait_for', 'browser_navigate', 'send_message']);
  // Looking is read-only; acting isn't.
  assert.deepEqual(byId[2].result.tools.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name), ['list_tabs', 'read_tab', 'browser_snapshot', 'browser_screenshot', 'browser_scroll', 'browser_wait_for']);
  assert.match(byId[1].result.instructions, /browser_snapshot/);
  assert.deepEqual(JSON.parse(byId[3].result.content[0].text), { id: 'personal', chats: ['Freddy | hi'] });
  assert.equal(JSON.parse(byId[4].result.content[0].text).opened, true);
});
