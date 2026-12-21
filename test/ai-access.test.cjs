'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { preferences, change, allows, setup, apps } = require('../src/ai-access.cjs');

test('fresh and PIN profiles default off, old unprotected preferences survive migration', () => {
  assert.equal(preferences({}, null).mode, 'off');
  const existing = { workspaces: { work: {} } };
  assert.equal(preferences(existing, null).mode, 'full');
  assert.equal(preferences({ ...existing, claudeAccess: false }, null).mode, 'off');
  assert.equal(preferences({ claudeAccess: true }, null).mode, 'full');
  assert.equal(preferences({ ...existing, aiAccess: {} }, null).mode, 'off');
  assert.equal(preferences(existing, 'owner').mode, 'off');
  const saved = { aiAccess: change(preferences({}, 'owner'), 'mode', 'read') };
  assert.equal(preferences(saved, 'owner').mode, 'read');
  assert.equal(preferences(saved, null).mode, 'off');
  assert.equal(preferences(saved, 'other').mode, 'off');
});

test('app selection and read-only restrictions apply to every operation', () => {
  let state = preferences({}, 'owner');
  assert.equal(allows(state, 'personal', 'read'), false);
  state = change(state, 'mode', 'read');
  assert.equal(allows(state, 'personal', 'read'), true);
  for (const verb of ['open', 'send']) assert.equal(allows(state, 'personal', verb), false);
  state = change(state, 'mode', 'full');
  assert.equal(allows(state, 'personal', 'send'), true);
  state = change(state, 'app', 'personal');
  assert.equal(allows(state, 'personal', 'read'), false);
  assert.equal(allows(state, 'business', 'open'), true);
  assert.deepEqual(change(state, 'all', false).apps, []);
  assert.equal(change(state, 'all', true).apps.length, apps.length);
  for (const id of ['gmail', 'youtube', 'unknown', ...(process.platform === 'win32' ? ['reddit'] : [])]) {
    assert.equal(allows({ ...state, apps: [id] }, id, 'read'), false);
    assert.throws(() => change(state, 'app', id));
  }
  assert.throws(() => change(state, 'mode', true));
});

test('Browser joins the allowed apps unticked for a profile saved before it existed', () => {
  assert.ok(apps.some(app => app.id === 'browser'));
  const before = { aiAccess: { profile: 'owner', mode: 'full', apps: ['personal', 'amazon'] } };
  const kept = preferences(before, 'owner');
  assert.deepEqual(kept.apps, ['personal', 'amazon']);
  assert.equal(allows(kept, 'browser', 'read'), false);
  const chosen = change(kept, 'app', 'browser');
  for (const verb of ['read', 'open', 'send']) assert.equal(allows(chosen, 'browser', verb), true);
  assert.equal(allows(change(chosen, 'mode', 'read'), 'browser', 'open'), false);
});

test('copyable setup commands quote paths for PowerShell and macOS', () => {
  const windows = setup("C:/O'Neil/Relay App/server.mjs", 'owner', false, true);
  assert.deepEqual(windows.args, ["C:/O'Neil/Relay App/server.mjs", '--profile=owner']);
  assert.equal(windows.codex, "& (Get-Command codex -CommandType Application)[0] mcp add relay -- node 'C:/O''Neil/Relay App/server.mjs' '--profile=owner'");
  assert.equal(windows.claude, "& (Get-Command claude -CommandType Application)[0] mcp add -s user relay -- node 'C:/O''Neil/Relay App/server.mjs' '--profile=owner'");
  const mac = setup("/Apps/O'Neil/server.mjs", null, false, false);
  assert.equal(mac.claude, "claude mcp add -s user relay -- node '/Apps/O'\\''Neil/server.mjs'");
  assert.equal(mac.codex, "codex mcp add relay -- node '/Apps/O'\\''Neil/server.mjs'");
  assert.deepEqual(setup('server.mjs', null, true, false).args, ['server.mjs', '--dev']);
});
