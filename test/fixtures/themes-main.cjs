'use strict';

// Only the test app's main process sees this clock. Real timers still fire
// and we can start just before a boundary without waiting a whole minute.
if (!process.env.DUO_TEST_USER_DATA || !process.argv.includes('--hidden')) throw new Error('Hidden test profile required');
const RealDate = Date;
let offset;
globalThis.setThemeTestTime = (hour, minute, second = 0) => {
  offset = new RealDate().setHours(hour, minute, second, 0) - RealDate.now();
};
globalThis.setThemeTestTime(8, 0);
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
};

require('./persistence-main.cjs');
