'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { initializeProfile, moveRenamedProfile, selectProfile } = require('../src/profile.cjs');

test('a development run never opens the installed app’s real profile', () => {
  const home = path.join(os.tmpdir(), 'duo-home');
  const app = { isPackaged: false, getPath: (name) => (name === 'home' ? home : assert.fail(`unexpected path ${name}`)) };
  const saved = process.env.DUO_TEST_USER_DATA;
  delete process.env.DUO_TEST_USER_DATA;
  try {
    assert.equal(selectProfile(app), path.join(home, '.relay', 'profile-dev'));
  } finally {
    if (saved !== undefined) process.env.DUO_TEST_USER_DATA = saved;
  }
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'duo-migration-test-'));
  t.after(() => {
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('duo-migration-test-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  const home = path.join(root, 'user');
  const legacy = path.join(root, 'packaged-appdata', 'WhatsApp Duo');
  for (const account of ['personal', 'business']) {
    const database = path.join(legacy, 'Partitions', 'whatsapp-' + account, 'IndexedDB');
    fs.mkdirSync(database, { recursive: true });
    fs.writeFileSync(path.join(database, 'marker'), account);
  }
  fs.writeFileSync(path.join(legacy, 'Local State'), 'encryption settings');
  fs.writeFileSync(path.join(legacy, 'lockfile'), 'transient');
  fs.writeFileSync(path.join(legacy, 'ai-door-owner.json'), 'transient');
  return { root, home, legacy };
}

test('desktop and packaged launches keep the originally seeded profile and both partitions', t => {
  const { root, home, legacy } = fixture(t);
  const target = initializeProfile(home, legacy, copy => copy());
  assert.equal(target, path.join(home, '.relay', 'profile'));
  assert.equal(fs.readFileSync(path.join(target, 'Local State'), 'utf8'), 'encryption settings');
  assert.equal(fs.existsSync(path.join(target, 'lockfile')), false);
  assert.equal(fs.existsSync(path.join(target, 'ai-door-owner.json')), false);
  for (const id of ['personal', 'business']) {
    const marker = path.join('Partitions', 'whatsapp-' + id, 'IndexedDB', 'marker');
    assert.equal(fs.readFileSync(path.join(target, marker), 'utf8'), id);
    assert.equal(fs.readFileSync(path.join(legacy, marker), 'utf8'), id);
  }
  const desktopLegacy = path.join(root, 'desktop-appdata');
  fs.mkdirSync(desktopLegacy);
  fs.writeFileSync(path.join(desktopLegacy, 'Local State'), 'unrelated profile');
  assert.equal(initializeProfile(home, desktopLegacy, () => assert.fail('must not recopy')), target);
  assert.equal(fs.readFileSync(path.join(target, 'Local State'), 'utf8'), 'encryption settings');
});

test('an interrupted migration can retry without opening a partial or empty profile', t => {
  const { home, legacy } = fixture(t);
  assert.throws(() => initializeProfile(home, legacy, copy => {
    copy();
    throw new Error('Interrupted');
  }), /Interrupted/);
  assert.deepEqual(fs.readdirSync(path.join(home, '.relay')), []);
  const target = initializeProfile(home, legacy, copy => copy());
  assert.ok(fs.existsSync(path.join(target, 'Local State')));
});

test('WhatsApp Duo’s profile moves whole to Relay, once, and only while Duo is closed', t => {
  const { home } = fixture(t);
  const old = path.join(home, '.whatsapp-duo', 'profile');
  fs.mkdirSync(path.join(old, 'Partitions', 'discord'), { recursive: true });
  fs.writeFileSync(path.join(old, 'Local State'), 'encryption settings');
  fs.writeFileSync(path.join(old, 'Partitions', 'discord', 'marker'), 'discord');
  fs.writeFileSync(path.join(old, 'claude-door.json'), 'old token');
  assert.throws(() => moveRenamedProfile(home, () => { throw new Error('Close WhatsApp Duo'); }), /Close WhatsApp Duo/);
  assert.ok(fs.existsSync(old));
  const locked = [];
  // On Windows the lock holds a file open inside the old folder, so nothing may move until it lets go.
  moveRenamedProfile(home, (folder, work) => { locked.push(folder); work(); assert.ok(fs.existsSync(old), 'moved while the lock was held'); });
  assert.deepEqual(locked, [old]);
  const target = path.join(home, '.relay', 'profile');
  assert.equal(fs.readFileSync(path.join(target, 'Local State'), 'utf8'), 'encryption settings');
  assert.equal(fs.readFileSync(path.join(target, 'Partitions', 'discord', 'marker'), 'utf8'), 'discord');
  assert.equal(fs.existsSync(path.join(target, 'claude-door.json')), false);
  assert.equal(fs.existsSync(path.join(home, '.whatsapp-duo')), false);
  // Relay's own profile is never replaced by an old one.
  fs.mkdirSync(old, { recursive: true });
  moveRenamedProfile(home, () => assert.fail('must not move again'));
  assert.equal(initializeProfile(home, path.join(home, 'missing'), () => assert.fail('must not copy')), target);
});
