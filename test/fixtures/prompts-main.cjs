'use strict';
const { app } = require('electron');
if (app.isPackaged || !process.env.DUO_TEST_USER_DATA || !process.argv.includes('--hidden')) throw Error('Hidden test profile required');

// Exercise Relay's actual permission callback with a sample page, without
// asking Chromium or the operating system to open a microphone or camera.
globalThis.mediaHandlers = new WeakMap();
app.on('session-created', ses => {
  const set = ses.setPermissionRequestHandler.bind(ses);
  ses.setPermissionRequestHandler = handler => {
    globalThis.mediaHandlers.set(ses, handler);
    set(handler);
  };
});
require('./people-main.cjs');
