'use strict';

const { createHash } = require('node:crypto');
const { createReadStream, existsSync } = require('node:fs');
const { unlink } = require('node:fs/promises');
const path = require('node:path');

function installedUpdater(app) {
  if (process.platform !== 'win32' || !app.isPackaged || process.env.PORTABLE_EXECUTABLE_FILE ||
      !existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return null;
  return require('electron-updater').autoUpdater;
}

// Only a full, stable Windows installer from our versioned GitHub release.
function installer(info) {
  const version = info?.version;
  const file = info?.files?.[0];
  if (!/^\d+\.\d+\.\d+$/.test(version) || info.tag !== 'v' + version ||
      !Array.isArray(info.files) || info.files.length !== 1 || info.packages ||
      file?.url !== 'Relay-Setup-' + version + '.exe' || file.isAdminRightsRequired ||
      !Number.isSafeInteger(file.size) || file.size < 1 || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) {
    throw Error('Unexpected update metadata');
  }
  return file;
}

// Recheck the cached file at restart, even if it was downloaded hours earlier.
async function verifyCached(file, expected) {
  const hash = createHash('sha512');
  let size = 0;
  for await (const data of createReadStream(file)) {
    size += data.length;
    hash.update(data);
  }
  if (size !== expected.size || hash.digest('base64') !== expected.sha512) {
    // The updater otherwise reuses its in-memory cache on a retry in the same process.
    if (path.basename(file) === expected.url && path.basename(path.dirname(file)) === 'pending') {
      await unlink(file);
    }
    throw Error('Invalid download');
  }
}

function createUpdates({ updater, publish, notify, confirm, beforeInstall, session }) {
  if (!updater) return null;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;
  updater.logger = null;
  // Relay has no staged rollout. Do not send the updater’s persistent installation ID.
  updater.requestHeaders = { 'x-user-staging-id': '00000000-0000-4000-8000-000000000000' };

  let state = { phase: 'idle' };
  let expected, download, lastCheck, repeat;
  let asking = false;
  function change(phase, version, percent) {
    state = { phase, version, percent };
    publish();
  }
  function failure(message, epoch) {
    change('idle');
    if (epoch != null && epoch === session()) notify(message);
  }
  // Check and download promises report their own failures. The install API emits errors instead.
  updater.on('error', () => {
    if (state.phase === 'installing') failure('Couldn’t start the installer. Check for updates to retry.', session());
  });
  updater.on('download-progress', ({ percent }) => {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    if (state.phase === 'downloading' && Number.isFinite(value) && value !== state.percent) {
      change('downloading', state.version, value);
    }
  });

  async function check(epoch) {
    if (asking || !['idle', 'available', 'ready'].includes(state.phase)) return;
    const previous = state;
    lastCheck = Date.now();
    change('checking');
    try {
      const result = await updater.checkForUpdates();
      if (!result) throw Error('Update service unavailable');
      if (!result.isUpdateAvailable) {
        change('idle');
        if (epoch != null && epoch === session()) notify('Relay is up to date.');
        return;
      }
      const next = installer(result.updateInfo);
      const staged = previous.phase === 'ready' && previous.version === result.updateInfo.version && expected.sha512 === next.sha512;
      expected = next;
      change(staged ? 'ready' : 'available', result.updateInfo.version);
      if (epoch != null && epoch === session()) notify('Relay ' + state.version + ' is available to download.');
    } catch (error) {
      if (epoch == null && (previous.phase === 'ready' || previous.phase === 'available')) {
        change(previous.phase, previous.version);
        return;
      }
      const empty = error.code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' || error.message?.includes('No published versions');
      failure(empty ? 'No Relay releases have been published yet.' : 'Couldn’t check for updates. Try again later.', epoch);
    }
  }

  async function act() {
    const epoch = session();
    if (epoch == null || asking) return;
    if (state.phase === 'idle') return check(epoch);
    if (state.phase !== 'available' && state.phase !== 'ready') return;
    // A newer release may have come out since the last check: go straight to it.
    await check();
    if (epoch !== session() || asking) return;
    const { phase, version } = state;
    if (phase !== 'available' && phase !== 'ready') return;
    asking = true;
    try {
      const restart = phase === 'ready';
      if (!await confirm({ restart, version, size: expected.size }) || epoch !== session()) return;
      if (!restart) {
        change('downloading', version, 0);
        [download] = await updater.downloadUpdate();
        if (!download) throw Error('Missing download');
        change('ready', version);
        return;
      }
      change('verifying', version);
      await verifyCached(download, expected);
      if (session() !== epoch) return change('ready', version);
      await beforeInstall();
      if (session() !== epoch) return change('ready', version);
      change('installing', version);
      updater.quitAndInstall(true, true);
    } catch {
      failure('Update interrupted. Check for updates to retry.', epoch);
    } finally {
      asking = false;
    }
  }

  return {
    get state() { return state; },
    act,
    start() {
      if (repeat) return;
      repeat = setInterval(() => void check(), 6 * 60 * 60 * 1000);
      void check();
    },
    onFocus() {
      // A release may have arrived while Relay was in the tray. Avoid checking on every Alt+Tab.
      if (repeat && state.phase === 'idle' && Date.now() - lastCheck >= 15 * 60 * 1000) void check();
    },
    stop() {
      clearInterval(repeat);
      repeat = null;
    }
  };
}

module.exports = { installedUpdater, createUpdates };
