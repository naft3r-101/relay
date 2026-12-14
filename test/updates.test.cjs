'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createUpdates, installedUpdater } = require('../src/updates.cjs');
const { NsisUpdater } = require('electron-updater');
const pkg = require('../package.json');

const body = Buffer.from('Offline update fixture');
const version = '3.0.0';
const file = { url: 'Relay-Setup-3.0.0.exe', sha512: createHash('sha512').update(body).digest('base64'), size: body.length };
const info = { tag: 'v3.0.0', version, files: [file] };

async function fixture(t, options = {}) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-update-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const updater = new EventEmitter();
  await fs.mkdir(path.join(folder, 'pending'));
  const cache = path.join(folder, 'pending', file.url);
  const log = [];
  await fs.writeFile(cache, body);
  updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: info });
  updater.downloadUpdate = async () => {
    log.push('download');
    updater.emit('download-progress', { percent: 17.5 });
    return [cache];
  };
  updater.quitAndInstall = (...args) => log.push(args);
  const ctx = { epoch: 0, approve: true };
  const updates = createUpdates({
    updater, session: () => ctx.epoch, notify: text => log.push(text),
    publish: () => { if (updates.state.percent) log.push(updates.state.percent); },
    confirm: async ({ restart }) => { log.push(restart ? 'restart?' : 'download?'); return ctx.approve; },
    beforeInstall: async () => log.push('saved'), ...options
  });
  return { updater, updates, cache, log, ctx };
}

test('development mode is offline and does not create an updater', () => {
  assert.equal(installedUpdater({ isPackaged: false }), null);
  assert.equal(createUpdates({ updater: null }), null);
});

test('startup and six-hour checks are silent, never download or install on exit', async t => {
  const { updater, updates, log } = await fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let count = 0;
  updater.checkForUpdates = async () => ({ isUpdateAvailable: ++count === 2, updateInfo: info });
  updates.start();
  updates.start();
  await Promise.resolve();
  assert.equal(count, 1);
  assert.equal(updates.state.phase, 'idle');
  t.mock.timers.tick(6 * 3600000);
  await Promise.resolve();
  assert.equal(count, 2);
  assert.equal(updates.state.phase, 'available');
  t.mock.timers.tick(6 * 3600000);
  await Promise.resolve();
  assert.equal(count, 3);
  assert.equal(updates.state.phase, 'idle');
  updates.stop();
  assert.deepEqual(log, []);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.disableWebInstaller, true);
});

test('returning to Relay checks again after 15 minutes, with no prompts or duplicate checks', async t => {
  const { updater, updates, log } = await fixture(t);
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  let calls = 0;
  updater.checkForUpdates = async () => ({ isUpdateAvailable: ++calls === 2, updateInfo: info });
  updates.onFocus();
  assert.equal(calls, 0);
  updates.start();
  await Promise.resolve();
  t.mock.timers.tick(15 * 60 * 1000 - 1);
  updates.onFocus();
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  updates.onFocus();
  updates.onFocus();
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.equal(updates.state.phase, 'available');
  t.mock.timers.tick(15 * 60 * 1000);
  updates.onFocus();
  updates.stop();
  assert.equal(calls, 2);
  assert.deepEqual(log, []);
});

test('download and restart each require approval and settings are saved before installation', async t => {
  const { updates, log, ctx } = await fixture(t);
  await updates.act();
  assert.equal(updates.state.phase, 'available');
  ctx.approve = false;
  await updates.act();
  assert.equal(updates.state.phase, 'available');
  ctx.approve = true;
  await Promise.all([updates.act(), updates.act()]);
  assert.equal(updates.state.phase, 'ready');
  ctx.approve = false;
  await updates.act();
  assert.equal(updates.state.phase, 'ready');
  ctx.approve = true;
  await updates.act();
  assert.equal(updates.state.phase, 'installing');
  assert.deepEqual(log.slice(1), ['download?', 'download?', 'download', 18, 'restart?', 'restart?', 'saved', [true, true]]);
});

test('a release published after the last check is installed instead, skipping the older one', async t => {
  const { updater, updates, log } = await fixture(t);
  const newer = (v) => async () => ({ isUpdateAvailable: true, updateInfo: { tag: 'v' + v, version: v, files: [{ ...file, url: 'Relay-Setup-' + v + '.exe' }] } });
  await updates.act();
  assert.deepEqual([updates.state.phase, updates.state.version], ['available', '3.0.0']);
  // 3.0.1 comes out before the user clicks Download: it downloads 3.0.1, never 3.0.0.
  updater.checkForUpdates = newer('3.0.1');
  await updates.act();
  assert.deepEqual([updates.state.phase, updates.state.version], ['ready', '3.0.1']);
  // 3.0.2 comes out before the user clicks Restart: it asks to download 3.0.2 instead of installing 3.0.1.
  updater.checkForUpdates = newer('3.0.2');
  await updates.act();
  assert.deepEqual([updates.state.phase, updates.state.version], ['ready', '3.0.2']);
  assert.ok(!log.some(entry => Array.isArray(entry)), 'nothing was installed yet');
  // Offline at click time: keep the update already found and carry on.
  updater.checkForUpdates = async () => { throw Error('offline'); };
  await updates.act();
  assert.equal(updates.state.phase, 'installing');
  assert.deepEqual(log.slice(1), ['download?', 'download', 18, 'download?', 'download', 18, 'restart?', 'saved', [true, true]]);
});

test('a lock or profile switch during approval cancels the action', async t => {
  let current = 0;
  const { updates, log } = await fixture(t, {
    session: () => current, confirm: async () => { current++; return true; }
  });
  await updates.act();
  await updates.act();
  current = null;
  await updates.act();
  assert.equal(updates.state.phase, 'available');
  assert.ok(!log.includes('download'));
});

test('refuse a changed cached download and recover after network failures', async t => {
  const { updater, updates, cache, log } = await fixture(t);
  await updates.act();
  await updates.act();
  await fs.writeFile(cache, body.map(b => b ^ 1));
  await updates.act();
  assert.equal(updates.state.phase, 'idle');
  assert.ok(!log.includes('saved'));
  await assert.rejects(fs.stat(cache), { code: 'ENOENT' });
  updater.checkForUpdates = async () => { throw Error('offline'); };
  await updates.act();
  assert.match(log.at(-1), /Couldn’t check/);
  updater.checkForUpdates = async () => ({ isUpdateAvailable: false });
  await updates.act();
  assert.match(log.at(-1), /up to date/);
});

test('reject misdirected, unverified and non-stable releases', async t => {
  const { updates, updater } = await fixture(t);
  for (const changes of [
    { tag: 'v9.9.9' }, { tag: 'v3.0.0-rc1', version: '3.0.0-rc1' }, { packages: {} },
    { files: [{ ...file, url: 'https://example.org/other.exe' }] }, { files: [{ ...file, sha512: '' }] }
  ]) {
    updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { ...info, ...changes } });
    await updates.act();
    assert.equal(updates.state.phase, 'idle');
  }
});

// Exercise the actual GitHub provider, NSIS download/cache and digest check without launching an executable.
test('electron-updater accepts the public feed and stages a Windows upgrade offline', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-nsis-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const release = process.env.RELAY_TEST_RELEASE_DIR;
  const config = path.join(base, 'app-update.yml');
  const available = release ? pkg.version : version;
  const name = 'Relay-Setup-' + available + '.exe';
  const tag = 'v' + available;
  const manifest = release ? await fs.readFile(path.join(release, 'latest.yml'), 'utf8') : JSON.stringify(info);
  const meta = release ? await fs.readFile(path.join(release, 'win-unpacked/resources/app-update.yml'), 'utf8')
    : JSON.stringify({ ...pkg.build.win.publish, updaterCacheDirName: 'fixture' });
  await fs.writeFile(config, meta);
  const updater = new NsisUpdater(null, {
    version: '2.9.5', isPackaged: true, whenReady: async () => {}, appUpdateConfigPath: config,
    baseCachePath: base, userDataPath: base, name: 'Relay'
  });
  updater._testOnlyOptions = { platform: 'win32', isUseDifferentialDownload: false };
  const prefix = '/naft3r-101/relay/releases';
  const requests = [];
  updater.httpExecutor = {
    request: async ({ protocol, hostname, path: target, headers }) => {
      assert.equal(headers['x-user-staging-id'], '00000000-0000-4000-8000-000000000000');
      assert.equal(protocol, 'https:');
      assert.equal(hostname, 'github.com');
      requests.push(target);
      if (target === prefix + '.atom') return '<feed><entry><title>Relay</title><link href="https://github.com' + prefix + '/tag/' + tag + '"/><content>Offline fixture</content></entry></feed>';
      if (target === prefix + '/latest') return JSON.stringify({ tag_name: tag });
      if (target === prefix + '/download/' + tag + '/latest.yml') return manifest;
      assert.fail(target);
    },
    download: async (url, to, options) => {
      assert.equal(url.href, 'https://github.com' + prefix + '/download/' + tag + '/' + name);
      assert.ok(to.startsWith(base + path.sep));
      assert.ok(options.sha512);
      if (release) await fs.copyFile(path.join(release, name), to);
      else await fs.writeFile(to, body);
    }
  };
  let restarted = false;
  updater.quitAndInstall = () => { restarted = true; };
  const updates = createUpdates({
    updater, publish() {}, notify: text => t.diagnostic(text), session: () => 1,
    confirm: async () => true, beforeInstall: async () => {}
  });
  await updates.act();
  assert.equal(updates.state.phase, 'available', requests.join(' '));
  assert.equal(updates.state.version, available);
  await updates.act();
  assert.equal(updates.state.phase, 'ready');
  await updates.act();
  assert.equal(restarted, true);
});
