'use strict';

// The user's Google Chrome on Windows, if it is installed.
const fs = require('node:fs');
const path = require('node:path');

const findChrome = () => [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
  .filter(Boolean).map((folder) => path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe')).find((file) => fs.existsSync(file));

module.exports = { findChrome };
