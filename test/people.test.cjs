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

test('locking cancels a pending unlock, and the PIN cooldown survives restart but allows recovery', async t => {
  const root = fixture(t);
  const people = createPeople(root);
  await people.request('setup', first);
  const { code } = await people.request('issueRecovery', { pin: auth.pin });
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
  assert.equal(await restart.request('recover', { id: auth.id, code, next: '9023', confirm: '9023' }), undefined);
  assert.ok(restart.locked);
  assert.equal(await restart.request('unlock', { id: auth.id, pin: '9023' }), undefined);
});

test('recovery codes are private, profile-specific and single-use across restarts', async t => {
  const root = fixture(t);
  const people = createPeople(root);
  await people.request('setup', first);
  assert.equal(typeof await people.request('issueRecovery', { pin: '0000' }), 'string');
  assert.equal(people.options().hasRecovery, false);
  const { code: previous } = await people.request('issueRecovery', { pin: auth.pin });
  const { code } = await people.request('issueRecovery', { pin: auth.pin });
  assert.match(previous, /^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/);
  assert.match(code, /^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/);
  assert.notEqual(previous, code);
  assert.equal(people.options().hasRecovery, true);
  const stored = fs.readFileSync(path.join(root, 'people.json'), 'utf8');
  for (const text of [stored, JSON.stringify(people.options())]) {
    assert.ok(!text.toUpperCase().replace(/[-\s]/g, '').includes(code.replaceAll('-', '')));
  }
  await people.request('add', { name: 'Jamie', pin: auth.pin, next: '2345', confirm: '2345' });
  const reset = { id: auth.id, code, next: '4061', confirm: '4061' };
  assert.equal(typeof await people.request('recover', reset), 'string');
  people.lock();
  assert.equal(typeof await people.request('issueRecovery', { pin: auth.pin }), 'string');
  for (const invalid of [{ id: people.list()[1].id }, { code: previous }, { confirm: '0123' }, { next: '123', confirm: '123' }]) {
    assert.equal(typeof await people.request('recover', { ...reset, ...invalid }), 'string');
    assert.ok(people.locked);
  }
  const pending = people.request('recover', reset);
  people.lock();
  assert.equal(typeof await pending, 'string');
  assert.ok(people.locked);
  const formatted = ' ' + code.toLowerCase().replace('-', ' ') + '\n';
  assert.equal(await people.request('recover', { ...reset, code: formatted }), undefined);
  assert.ok(people.locked);
  const restart = createPeople(root);
  assert.equal(typeof await restart.request('recover', reset), 'string');
  assert.ok(await restart.request('unlock', auth));
  assert.equal(await restart.request('unlock', { id: auth.id, pin: reset.next }), undefined);
  assert.equal(restart.options().hasRecovery, false);
  assert.equal(restart.folder, root);
});

test('PIN changes and disabling require the current PIN, sharing requires all profiles to stay locked', async t => {
  const root = fixture(t);
  const people = createPeople(root);
  await people.request('setup', first);
  const change = { name: 'Alex', next: '8008', confirm: '8008' };
  assert.ok(await people.request('change', { ...change, pin: '0000' }));
  const { code } = await people.request('issueRecovery', { pin: auth.pin });
  assert.equal(people.options().hasRecovery, true);
  assert.equal(await people.request('change', { ...change, pin: auth.pin }), undefined);
  assert.equal(people.options().hasRecovery, false);
  people.lock();
  assert.equal(typeof await people.request('recover', { id: auth.id, code, next: first.next, confirm: first.next }), 'string');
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
