'use strict';

// On a Mac, opens a site in its own plain Chrome window (no tabs, no address bar), where the user
// is already signed in: one app's window can't sit inside another's there (see chrome-dock.cjs).
const { execFile } = require('node:child_process');

// Resolves to false when Chrome isn't there to open the site.
const openInChrome = (url) => new Promise((resolve) => {
  execFile('/usr/bin/open', ['-na', 'Google Chrome', '--args', `--app=${url}`], { timeout: 10000 }, (error) => resolve(!error));
});

module.exports = { openInChrome };
