'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const workspaces = require('../src/workspaces.cjs');
const { apps, tabOrder } = require('../src/app-bar.cjs');
const validTheme = id => ['system', 'dark', 'city', 'tide', 'aurora'].includes(id);

test('a legacy custom bar stays in Default and edits to a starter do not change it', () => {
  const settings = { order: ['business', 'personal', 'linkedin'], removed: ['business'], activeId: 'linkedin', theme: 'dark' };
  workspaces.initialize(settings, validTheme);
  assert.equal(workspaces.current(settings), settings);
  const original = tabOrder(settings);
  settings.activeWorkspace = 'work';
  const work = workspaces.current(settings);
  assert.deepEqual(tabOrder(work), ['business', 'linkedin', 'gmail', 'yahoo', 'outlook']);
  work.removed.push('business');
  work.activeId = 'linkedin';
  work.mutedApps.push('linkedin');
  assert.equal(workspaces.allowsNotifications(work, 'linkedin'), false);
  assert.equal(workspaces.allowsNotifications(settings, 'linkedin'), true);
  const saved = JSON.parse(JSON.stringify(settings));
  workspaces.initialize(saved, validTheme);
  assert.deepEqual(workspaces.current(saved), work);
  assert.deepEqual(tabOrder(saved), original);
  assert.equal(saved.theme, 'dark');
  assert.equal(saved.activeId, 'linkedin');
});

test('unknown workspaces, broken preferences and an empty bar fall back to valid choices', () => {
  const ids = apps.map(app => app.id);
  const settings = {
    activeWorkspace: '__proto__', removed: ids, theme: 'oops', notifications: 'no',
    workspaces: {
      work: { activeId: 'business', removed: ['business', 'missing', 'business'], mutedApps: 'invalid' },
      personal: null,
      entertainment: { removed: ids, notifications: 1, theme: 'constructor' }
    }
  };
  workspaces.initialize(settings, validTheme);
  assert.equal(settings.activeWorkspace, 'default');
  assert.equal(settings.notifications, true);
  assert.equal(settings.theme, 'system');
  assert.deepEqual(tabOrder(settings), ids);
  assert.equal(settings.workspaces.work.activeId, 'personal');
  assert.deepEqual(settings.workspaces.work.removed, ['business']);
  assert.deepEqual(settings.workspaces.work.mutedApps, []);
  assert.equal(settings.workspaces.personal.activeId, 'personal');
  const media = settings.workspaces.entertainment;
  assert.deepEqual(tabOrder(media), ['youtube', 'twitch', 'kick', 'reddit', 'fandango']);
  // On a Mac YouTube opens outside Relay, so the first tab that shows here is Twitch.
  assert.equal(media.activeId, process.platform === 'win32' ? 'youtube' : 'twitch');
  assert.equal(media.theme, 'city');
  assert.equal(media.notifications, false);
  assert.equal(workspaces.isWorkspace(['default']), false);
});

test('a bar with only apps that open in Chrome falls back, because nothing would show here', { skip: process.platform === 'win32' && 'they show inside Relay on Windows' }, () => {
  const ids = apps.map(app => app.id);
  const outside = apps.filter(app => app.external).map(app => app.id);
  const settings = { removed: ids.filter(id => !outside.includes(id)), activeId: 'gmail' };
  workspaces.initialize(settings, validTheme);
  assert.deepEqual(tabOrder(settings), ids);
  assert.equal(settings.activeId, 'personal');
});
