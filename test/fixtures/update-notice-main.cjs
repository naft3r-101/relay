'use strict';

const { app, dialog } = require('electron');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const profile = process.env.DUO_TEST_USER_DATA;
if (app.isPackaged || !profile || !process.argv.includes('--hidden')) throw Error('Hidden test profile required');

// Exercise the real update controller with local bytes and no installer.
const updater = new EventEmitter();
const version = (Number(require('../../package.json').version.split('.')[0]) + 1) + '.0.0';
const bytes = Buffer.from('Offline update fixture');
const file = { url: 'Relay-Setup-' + version + '.exe', size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') };
const log = globalThis.updateLog = [];
const feed = Promise.withResolvers();
globalThis.offerUpdate = () => feed.resolve({ isUpdateAvailable: true, updateInfo: { version, tag: 'v' + version, files: [file] } });
updater.checkForUpdates = () => feed.promise;
updater.downloadUpdate = async () => {
  log.push('download');
  const cache = path.join(profile, 'sample');
  fs.writeFileSync(cache, bytes);
  updater.emit('download-progress', { percent: 60 });
  return [cache];
};
updater.quitAndInstall = (...args) => log.push(args);
dialog.showMessageBox = async (_, options) => {
  log.push(options.buttons[1]);
  return { response: globalThis.approveUpdate ? 1 : 0 };
};
require('../../src/updates.cjs').installedUpdater = () => updater;
require('./people-main.cjs');
