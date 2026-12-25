'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { apps, categoryOf, defaultGrouping, tabOrder, siteOrder, reorder } = require('../src/app-bar.cjs');

const grouped = ['personal', 'messenger', 'instagram', 'telegram', 'discord', 'business', 'linkedin', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser', 'youtube', 'twitch', 'kick', 'reddit', 'fandango'];
const custom = ['business', 'personal', 'linkedin', 'telegram', 'messenger', 'instagram', 'discord', 'youtube', 'twitch', 'kick', 'reddit', 'fandango', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser'];

test('the initial bar and Apps page agree on all five groups', () => {
  assert.equal(defaultGrouping({}), true);
  assert.deepEqual(tabOrder({ groupApps: true }), grouped);
  assert.deepEqual(apps.map(app => app.id), grouped);
  assert.deepEqual(apps.map(app => app.category), [
    ...Array(5).fill('Communication'), ...Array(2).fill('Work'), ...Array(3).fill('Mail'), 'Web', 'Web', ...Array(5).fill('Entertainment')
  ]);
});

test('an app that opens in Chrome is on the bar but is never an open tab', () => {
  // Windows can show a Chrome window inside Relay's.
  const outside = process.platform === 'win32' ? [] : ['gmail', 'youtube', 'fandango'];
  assert.deepEqual(apps.filter(app => app.external).map(app => app.id), outside);
  assert.deepEqual(siteOrder({ groupApps: true }), grouped.filter(id => !outside.includes(id)));
});

test('preserve an older order, ignore bad IDs and append new apps exactly once', () => {
  const settings = { order: ['business', 'unknown', 'business', null, ...custom.slice(1, 7)], removed: ['telegram'] };
  assert.equal(defaultGrouping(settings), false);
  assert.deepEqual(tabOrder(settings), custom.filter(id => id !== 'telegram'));
  assert.equal(defaultGrouping({ order: ['missing'] }), true);
  assert.equal(defaultGrouping({ order: grouped }), true);
  assert.equal(defaultGrouping({ order: custom, groupApps: 'yes' }), false);
});

test('a move within a category keeps the other categories and hidden slots intact', () => {
  const settings = { order: custom, removed: ['personal'], groupApps: true };
  const visible = tabOrder(settings);
  assert.deepEqual(visible.slice(0, 3), ['telegram', 'messenger', 'instagram']);
  reorder(settings, ['messenger', 'telegram', ...visible.slice(2)]);
  assert.equal(settings.groupApps, true);
  settings.removed = [];
  assert.deepEqual(tabOrder(settings).slice(0, 3), ['personal', 'messenger', 'telegram']);
  settings.groupApps = false;
  assert.deepEqual(tabOrder(settings), ['business', 'personal', 'linkedin', 'messenger', 'telegram', ...custom.slice(5)]);
});

test('invalid moves leave the bar alone and a move across groups saves the exact custom order', () => {
  const settings = { groupApps: true };
  for (const invalid of [null, ['personal'], [...grouped.slice(1), 'kick'], [...grouped.slice(1), 'unknown']]) {
    assert.throws(() => reorder(settings, invalid), /Invalid tab order/);
  }
  assert.deepEqual(settings, { groupApps: true });
  reorder(settings, custom);
  assert.equal(settings.groupApps, false);
  assert.deepEqual(tabOrder(settings), custom);
  assert.deepEqual(tabOrder({ ...settings, groupApps: true }).slice(0, 3), ['personal', 'telegram', 'messenger']);
});

test('reordering during Focus preserves hidden slots even when crossing groups', () => {
  const order = ['youtube', 'personal', 'twitch', 'business', 'messenger', 'kick'];
  const settings = { order, groupApps: true, removed: grouped.filter(id => !order.includes(id)) };
  const hidden = id => categoryOf(id) === 'Entertainment';
  assert.throws(() => reorder(settings, ['personal', 'business', 'youtube'], hidden), /Invalid tab order/);
  reorder(settings, ['messenger', 'personal', 'business'], hidden);
  assert.equal(settings.groupApps, true);
  assert.deepEqual(tabOrder(settings), ['messenger', 'personal', 'business', 'youtube', 'twitch', 'kick']);
  reorder(settings, ['business', 'messenger', 'personal'], hidden);
  assert.equal(settings.groupApps, false);
  assert.deepEqual(tabOrder(settings), ['youtube', 'business', 'twitch', 'messenger', 'personal', 'kick']);
  reorder(settings, ['personal', 'business', 'messenger'], hidden);
  assert.deepEqual(tabOrder(settings), order);
});
