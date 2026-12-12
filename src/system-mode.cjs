'use strict';

// A forced Chromium scheme masks the OS app preference. Keep System frames
// live without briefly flipping every site's media query to discover it.
// On Windows, the taskbar preference can differ from the one for apps.
const { systemPreferences, powerMonitor } = require('electron');
const { execFile } = require('node:child_process');
const path = require('node:path');

function watchSystemMode(win, needed, onChange) {
  let pending;
  function read() {
    if (win.isDestroyed() || !needed()) return;
    if (process.platform === 'darwin') {
      onChange(systemPreferences.getUserDefault('AppleInterfaceStyle', 'string') === 'Dark' ? 'dark' : 'light');
    } else if (process.platform === 'win32') {
      const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
      const reg = path.join(process.env.SystemRoot, 'System32', 'reg.exe');
      execFile(reg, ['query', key, '/v', 'AppsUseLightTheme'], { windowsHide: true, timeout: 3000 }, (error, output) => {
        const value = output?.match(/AppsUseLightTheme\s+REG_DWORD\s+0x([01])\b/i);
        if (!error && value && !win.isDestroyed() && needed()) {
          onChange(value[1] === '0' ? 'dark' : 'light');
        }
      });
    }
  }
  if (process.platform === 'win32') {
    // WM_SETTINGCHANGE can arrive in bursts.
    win.hookWindowMessage(0x001a, () => {
      clearTimeout(pending);
      pending = setTimeout(read, 200);
    });
  } else if (process.platform === 'darwin') {
    const token = systemPreferences.subscribeNotification('AppleInterfaceThemeChangedNotification', read);
    win.once('closed', () => systemPreferences.unsubscribeNotification(token));
  }
  powerMonitor.on('resume', read);
  win.once('closed', () => {
    clearTimeout(pending);
    powerMonitor.off('resume', read);
  });
  return read;
}

module.exports = { watchSystemMode };
