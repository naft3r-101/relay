'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createPeople } = require('../src/people.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-people-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const first = { name: 'Alex', next: '0137', confirm: '0137' };
const auth = { id: 'owner', pin: first.next };

test('setup validates both PINs, preserves the original storage and fails closed on a damaged file', async t => {
  const root = fixture(t);
  const people = createPeople(root);
  assert.equal(people.enabled, false);
  for (const next of ['123', '123x', '12345', '12345678', '123456789', '', 1234]) {
    assert.ok(await people.request('setup', { ...first, next, confirm: next }));
  }
  assert.ok(await people.request('setup', { ...first, confirm: '1234' }));
  assert.equal(await people.request('setup', first), undefined);
  assert.equal(people.folder, root);
  assert.equal(people.partition('persist:site'), 'persist:site');
  assert.ok(!JSON.stringify(people.options()).includes('digest'));
  const file = path.join(root, 'people.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8')).people[0];
  assert.equal(record.pin, undefined);
  assert.match(record.digest, /^[0-9a-f]{64}$/);
  fs.writeFileSync(file, '{"people":[]}');
  assert.throws(() => createPeople(root), /locked/);
});

test('an older PIN works until its owner replaces it with four digits', async t => {
  const root = fixture(t);
  const salt = 'b'.repeat(32);
  const digest = require('node:crypto').scryptSync('123456', salt, 32, {
    N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024
  }).toString('hex');
  fs.writeFileSync(path.join(root, 'people.json'), JSON.stringify({ people: [
    { id: 'owner', name: 'Alex', salt, digest, idle: 300, minimize: true }
  ] }));
  const people = createPeople(root);
  assert.equal(people.list()[0].legacy, true);
  const old = { id: 'owner', pin: '123456' };
  assert.equal(await people.request('unlock', old), undefined);
  assert.ok(await people.request('change', { ...old, ...first, next: '00001', confirm: '00001' }));
  assert.equal(await people.request('change', { ...old, ...first }), undefined);
  const restart = createPeople(root);
  assert.equal(restart.list()[0].legacy, false);
  assert.ok(await restart.request('unlock', old));
  assert.equal(await restart.request('unlock', auth), undefined);
});

test('lock cancels a pending unlock, and the failed PIN delay persists across restarts', async t => {
  const root = fixture(t);
  const people = createPeople(root);
  await people.request('setup', first);
  people.lock();
  const attempt = people.request('unlock', auth);
  people.lock();
  assert.ok(await attempt);
  assert.ok(people.locked);
  assert.throws(() => people.partition('persist:site'));
  for (let i = 0; i < 5; i++) assert.ok(await people.request('unlock', { ...auth, pin: '0000' }));
  const restart = createPeople(root);
  assert.match(await restart.request('unlock', auth), /seconds/);
  assert.ok(restart.locked);
});

test('PIN changes and disabling require the current PIN, sharing requires all profiles to stay locked', async t => {
  const root = fixture(t);
  const people = createPeople(root);
  await people.request('setup', first);
  const change = { name: 'Alex', next: '8008', confirm: '8008' };
  assert.ok(await people.request('change', { ...change, pin: '0000' }));
  assert.equal(await people.request('change', { ...change, pin: auth.pin }), undefined);
  people.lock();
  assert.ok(await people.request('unlock', auth));
  assert.equal(await people.request('unlock', { ...auth, pin: change.next }), undefined);
  assert.ok(await people.request('disable', auth));
  assert.equal(await people.request('disable', { pin: change.next }), undefined);
  assert.equal(createPeople(root).enabled, false);
  await people.request('setup', first);
  assert.ok(await people.request('add', { ...change, pin: auth.pin }));
  assert.equal(await people.request('add', { ...change, name: 'Jamie', pin: auth.pin }), undefined);
  assert.ok(await people.request('disable', auth));
  const jamie = people.list()[1];
  people.lock();
  assert.ok(await people.request('preferences', { idle: 0, minimize: false }));
  assert.equal(await people.request('unlock', { id: jamie.id, pin: change.next }), undefined);
  assert.notEqual(people.partition('persist:site'), 'persist:site');
  assert.equal(path.dirname(people.folder), path.join(root, 'people'));
  assert.ok(await people.request('preferences', { idle: -3, minimize: false }));
  assert.equal(await people.request('preferences', { idle: 0, minimize: false }), undefined);
  assert.equal(people.idle, 0);
  assert.equal(people.minimize, false);
});
