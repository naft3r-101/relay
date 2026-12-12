'use strict';

const fs = require('node:fs');
const path = require('node:path');

function isDirectory(folder) {
  const entry = fs.lstatSync(folder, { throwIfNoEntry: false });
  if (!entry) return false;
  if (!entry.isDirectory()) throw new Error(`Expected a profile directory at ${folder}`);
  return true;
}

// Publish the whole profile at once. Local State contains Chromium's encryption
// settings and must travel with both partitions. Never merge two live profiles.
function initializeProfile(home, legacy, withLegacyLock) {
  const parent = path.resolve(home, '.relay');
  const destination = path.join(parent, 'profile');
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (!isDirectory(parent)) throw new Error(`Could not open ${parent}`);
  if (isDirectory(destination)) return destination;

  const stage = fs.mkdtempSync(path.join(parent, '.migration-'));
  const prepared = path.join(stage, 'profile');
  try {
    if (isDirectory(legacy)) {
      withLegacyLock(() => {
        // Another process may have finished the migration while acquiring the lock.
        if (isDirectory(destination)) return;
        fs.cpSync(legacy, prepared, {
          recursive: true,
          force: false,
          errorOnExist: true,
          filter(source) {
            const relative = path.relative(legacy, source);
            if (/^(?:claude-door|ai-door-[\w-]+)\.json(?:\.tmp)?$/.test(relative)) return false;
            if (['lockfile', 'SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort'].includes(relative)) return false;
            if (fs.lstatSync(source).isSymbolicLink()) throw new Error(`Cannot safely migrate the linked path ${relative}`);
            return true;
          }
        });
      });
    }
    if (!isDirectory(destination)) {
      if (!isDirectory(prepared)) fs.mkdirSync(prepared, { mode: 0o700 });
      const expected = path.join(fs.realpathSync(parent), path.basename(stage), 'profile');
      if (fs.realpathSync(prepared) !== expected) throw new Error('Unexpected profile staging path.');
      try {
        fs.renameSync(prepared, destination);
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code) || !isDirectory(destination)) throw error;
      }
    }
    return destination;
  } finally {
    // Only remove the private staging directory created by this invocation.
    if (fs.existsSync(stage) && path.dirname(fs.realpathSync(stage)) === fs.realpathSync(parent) && path.basename(stage).startsWith('.migration-')) {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
}

// Relay was WhatsApp Duo until 2.0.0. Its profile moves over whole on the first start: a
// rename on the same disk, so nothing is copied and the saved logins come along as they are.
function moveRenamedProfile(home, withOldLock) {
  const old = path.join(path.resolve(home, '.whatsapp-duo'), 'profile');
  const parent = path.resolve(home, '.relay');
  const destination = path.join(parent, 'profile');
  if (isDirectory(destination) || !isDirectory(old)) return;
  // The lock only checks that WhatsApp Duo is closed. On Windows it keeps a file open inside
  // the old folder, and a folder with an open file can't be renamed, so move after letting go.
  withOldLock(old, () => {});
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  fs.renameSync(old, destination);
  fs.rmSync(path.join(destination, 'claude-door.json'), { force: true });
  // The old folder is empty now unless something else was put there.
  try { fs.rmdirSync(path.dirname(old)); } catch {}
}

function selectProfile(app) {
  const testPath = !app.isPackaged && process.env.DUO_TEST_USER_DATA;
  if (testPath) return path.resolve(testPath);
  // Only the installed app opens the real profile. Its cookies are encrypted by a fuse a
  // development run doesn't have, so a development run would make those logins unreadable.
  if (!app.isPackaged) return path.join(app.getPath('home'), '.relay', 'profile-dev');
  // A Mac keeps WhatsApp Duo's folder (and Keychain key; see main.cjs) so its logins stay.
  if (process.platform !== 'win32') return path.join(app.getPath('appData'), 'WhatsApp Duo');
  // Before 1.0.3, WhatsApp Duo kept its profile here.
  const legacy = path.join(app.getPath('appData'), 'WhatsApp Duo');
  // An old copy still running holds its profile; the single-instance lock says so.
  const withOldLock = (folder, work) => {
    app.setPath('userData', folder);
    if (!app.requestSingleInstanceLock()) throw new Error('Close WhatsApp Duo, then open Relay again to bring over its saved accounts.');
    try {
      work();
    } finally {
      app.releaseSingleInstanceLock();
    }
  };
  moveRenamedProfile(app.getPath('home'), withOldLock);

  // MSIX can redirect the same AppData pathname to different physical files.
  // The user's home directory is shared by packaged and ordinary desktop launches.
  return initializeProfile(app.getPath('home'), legacy, copy => withOldLock(legacy, copy));
}

module.exports = { initializeProfile, moveRenamedProfile, selectProfile };
