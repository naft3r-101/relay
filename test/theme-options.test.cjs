'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { defaultSchedule, readSchedule, resolveTheme, validSiteMode } = require('../src/theme-options.cjs');

const at = (hour, minute) => new Date(2026, 0, 15, hour, minute);
const settings = () => ({ theme: 'orbit', siteMode: 'follow', themeSchedule: defaultSchedule() });

test('the three starts use local minutes, wrap overnight and leave the manual preference alone', () => {
  const prefs = settings();
  assert.equal(resolveTheme(prefs, at(8, 20)).id, 'orbit');
  prefs.themeSchedule.enabled = true;
  for (const [hour, minute, theme] of [
    [0, 0, 'aurora'], [5, 59, 'aurora'], [6, 0, 'sunrise'], [11, 59, 'sunrise'],
    [12, 0, 'tide'], [18, 59, 'tide'], [19, 0, 'aurora'], [23, 59, 'aurora']
  ]) assert.equal(resolveTheme(prefs, at(hour, minute)).id, theme);
  prefs.themeSchedule.enabled = false;
  assert.equal(resolveTheme(prefs, at(12, 0)).id, 'orbit');
});

test('out-of-order entries, midnight and clock jumps recompute from the current local time', () => {
  const prefs = settings();
  prefs.themeSchedule = readSchedule({ enabled: true, slots: [
    { time: '20:08', theme: 'system' }, { time: '00:00', theme: 'city' }, { time: '09:15', theme: 'light' }
  ] });
  const slot = (hour, minute) => resolveTheme(prefs, at(hour, minute)).slot;
  assert.deepEqual([slot(23, 59), slot(0, 0), slot(20, 8), slot(9, 15), slot(9, 14)], [0, 1, 0, 2, 1]);
});

test('the requested site scheme is independent of the scheduled frame', () => {
  const prefs = settings();
  prefs.themeSchedule.enabled = true;
  for (const siteMode of ['follow', 'light', 'dark', 'system']) {
    prefs.siteMode = siteMode;
    for (const [hour, mode] of [[7, 'light'], [22, 'dark']]) {
      const theme = resolveTheme(prefs, at(hour, 0));
      assert.equal(theme.mode, mode);
      assert.equal(theme.siteSource, siteMode === 'follow' ? mode : siteMode);
    }
  }
});

test('invalid times, duplicate starts, unsafe keys and invalid modes are rejected', () => {
  const { slots } = defaultSchedule();
  for (const value of [null, false, { enabled: 1, slots }, { enabled: true, slots: [] },
    { enabled: true, slots: Array(3) }, { enabled: true, slots: [...slots, null] }]) {
    assert.equal(readSchedule(value), null);
  }
  for (const time of ['00:60', '24:00', '6:00', '12:00', '06:00:00', 100, null]) {
    assert.equal(readSchedule({ enabled: true, slots: [{ time, theme: 'dark' }, ...slots.slice(1)] }), null);
  }
  for (const theme of [null, {}, ['dark'], 'constructor', '__proto__', 'unknown']) {
    assert.equal(validSiteMode(theme), false);
    assert.equal(readSchedule({ enabled: true, slots: [{ time: '01:00', theme }, ...slots.slice(1)] }), null);
  }
  assert.equal(validSiteMode('aurora'), false);
});
