'use strict';

const { app } = require('electron');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const profile = process.env.DUO_TEST_USER_DATA;
if (app.isPackaged || !profile || !process.argv.includes('--hidden')) throw Error('Hidden test profile required');

// Exercise the real update controller with local bytes and no installer.
const updater = new EventEmitter();
const [major, minor, patch] = require('../../package.json').version.split('.');
const version = [major, minor, Number(patch) + 1].join('.');
// A zero-filled file gives the prompt a realistic size and exercises the
// restart checksum without holding an entire installer in memory.
const block = Buffer.alloc(1024 * 1024);
const hash = createHash('sha512');
const megabytes = 119;
for (let i = 0; i < megabytes; i++) hash.update(block);
const file = { url: 'Relay-Setup-' + version + '.exe', size: megabytes * block.length, sha512: hash.digest('base64') };
const log = globalThis.updateLog = [];
const feed = Promise.withResolvers();
globalThis.offerUpdate = () => {
  feed.resolve({ isUpdateAvailable: true, updateInfo: { version, tag: 'v' + version, files: [file] } });
  return version;
};
updater.checkForUpdates = () => feed.promise;
updater.downloadUpdate = async () => {
  log.push('download');
  const cache = path.join(profile, 'sample');
  fs.writeFileSync(cache, '');
  fs.truncateSync(cache, file.size);
  updater.emit('download-progress', { percent: 60 });
  return [cache];
};
updater.quitAndInstall = (...args) => log.push(args);
require('../../src/updates.cjs').installedUpdater = () => updater;
require('./people-main.cjs');
