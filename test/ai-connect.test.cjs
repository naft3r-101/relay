'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { connect, authentication } = require('../src/ai-connect.cjs');

const node = path.resolve('Program Files', 'node.exe');
const script = path.resolve('A & B', 'Relay', 'resources', 'mcp', 'server.mjs');
const args = [script, '--profile=owner'];
const old = { type: 'stdio', command: 'node', args: [script] };

// An in-memory client. Keep both reads and writes away from installed assistants.
function fixture(client, entry = old) {
  const state = { entry, active: true, prompts: [], writes: [], options: {} };
  const deps = {
    current: () => state.active,
    confirm: async file => { state.prompts.push(file); return true; },
    resolve: () => ({ node, file: client, prefix: [] }),
    readClaude: async () => state.entry,
    execute: async (_, params) => {
      if (params[0] === 'get') {
        if (!state.entry) throw Object.assign(Error(), { code: 1, stderr: "Error: No MCP server named 'relay' found." });
        return JSON.stringify({ name: 'relay', enabled: true, transport: state.entry, ...state.options });
      }
      state.writes.push(params);
      if (params[0] === 'remove') state.entry = undefined;
      else {
        if (state.failAdd && params.includes('--profile=owner')) throw Error('Private client output');
        const [command, ...args] = params.slice(params.indexOf('--') + 1);
        state.entry = { type: 'stdio', command, args };
      }
    }
  };
  state.run = overrides => connect(client, args, { ...deps, ...overrides });
  return state;
}

test('missing launchers and private client errors produce only safe status codes', async () => {
  const state = fixture('codex');
  for (const error of ['missing-node', 'missing-cli']) {
    assert.equal(await state.run({ resolve: () => ({ error }) }), error);
  }
  const execute = async () => { throw Object.assign(Error('secret'), { code: 1, stderr: 'private' }); };
  assert.equal(await state.run({ execute }), 'failed');
  assert.equal(await fixture('claude').run({ readClaude: execute }), 'failed');
  assert.deepEqual(state.writes, []);
});

test('disabled, customized and unrelated entries stay untouched', async () => {
  for (const options of [{ enabled: false }, { disabled_tools: ['send_message'] }]) {
    const state = fixture('codex');
    state.options = options;
    assert.equal(await state.run(), 'conflict');
    assert.deepEqual([state.prompts, state.writes], [[], []]);
  }
  for (const custom of [{ env: { TOKEN: 'private' } }, { args: [path.resolve('another.mjs')] }]) {
    const state = fixture('claude', { ...old, ...custom });
    assert.equal(await state.run(), 'conflict');
    assert.deepEqual([state.prompts, state.writes], [[], []]);
  }
});

test('new entries are verified and a repeat connection does not prompt or rewrite', async () => {
  for (const client of ['claude', 'codex']) {
    const state = fixture(client);
    state.entry = undefined;
    assert.equal(await state.run(), 'saved');
    assert.equal(await state.run(), 'existing');
    assert.deepEqual(state.prompts, []);
    assert.deepEqual(state.writes, [['add', ...(client === 'claude' ? ['-s', 'user'] : []), 'relay', '--', node, ...args]]);
  }
});

test('session changes before or during approval, denial and concurrent edits cancel replacement', async () => {
  const state = fixture('claude');
  state.active = false;
  assert.equal(await state.run(), 'cancelled');
  assert.deepEqual(state.prompts, []);
  state.active = true;
  assert.equal(await state.run({ confirm: () => false }), 'cancelled');
  assert.equal(await state.run({ confirm: () => { state.active = false; return true; } }), 'cancelled');
  state.active = true;
  assert.equal(await state.run({ confirm: () => { state.entry = undefined; return true; } }), 'conflict');
  assert.deepEqual(state.writes, []);
});

test('Claude restores the previous command and profile when replacement fails', async () => {
  const state = fixture('claude');
  state.failAdd = true;
  assert.equal(await state.run(), 'restored');
  assert.deepEqual(state.entry, old);
  assert.deepEqual(state.prompts, [script]);
  assert.deepEqual(state.writes, [
    ['remove', '-s', 'user', 'relay'],
    ['add', '-s', 'user', 'relay', '--', node, ...args],
    ['add', '-s', 'user', 'relay', '--', old.command, ...old.args]
  ]);
});

test('Codex replaces an approved entry with one add and no removal', async () => {
  const state = fixture('codex');
  assert.equal(await state.run(), 'saved');
  assert.deepEqual(state.prompts, [script]);
  assert.deepEqual(state.writes, [['add', 'relay', '--', node, ...args]]);
});

test('browser login is explicit, uses the client’s native flow and verifies sign-in without reading its output', async () => {
  for (const client of ['claude', 'codex']) {
    const status = client === 'claude' ? ['auth', 'status'] : ['login', 'status'];
    const login = client === 'claude' ? ['auth', 'login'] : ['login'];
    const calls = [];
    const codes = [1, 1, 0, 0, 0, 1, 0, 1];
    const deps = {
      resolve: () => ({ file: node, prefix: ['client.js'], node }),
      start(file, args, options) {
        assert.equal(file, node);
        assert.equal(options.stdio, 'ignore');
        assert.equal(options.shell, undefined);
        assert.equal(args[0], 'client.js');
        calls.push(args.slice(1));
        const child = new EventEmitter();
        queueMicrotask(() => child.emit('close', codes.shift()));
        return child;
      }
    };
    assert.equal(await authentication(client, deps), 'signed-out');
    assert.deepEqual(calls, [status]);
    deps.login = true;
    assert.equal(await authentication(client, deps), 'signed-in');
    assert.deepEqual(calls.splice(0), [status, status, login, status]);
    assert.equal(await authentication(client, deps), 'signed-in');
    assert.deepEqual(calls.splice(0), [status]);
    assert.equal(await authentication(client, deps), 'unknown');
    assert.deepEqual(calls.splice(0), [status, login, status]);
    assert.equal(await authentication(client, { ...deps, signal: AbortSignal.abort() }), 'unknown');
    assert.equal(await authentication('desktop', deps), 'unknown');
    assert.deepEqual(calls, []);
  }
});
