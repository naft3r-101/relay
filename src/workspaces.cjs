'use strict';

const appBar = require('./app-bar.cjs');

// Default keeps the original top-level settings, even when a different
// workspace is active. The other layouts contain only workspace preferences.
const starters = {
  work: { categories: ['Work', 'Mail'], theme: 'tide' },
  personal: { categories: ['Communication'], theme: 'aurora' },
  entertainment: { categories: ['Entertainment'], theme: 'city', notifications: false }
};
const isWorkspace = id => typeof id === 'string' && (id === 'default' || Object.hasOwn(starters, id));
const ids = appBar.apps.map(app => app.id);
const known = list => Array.isArray(list) ? [...new Set(list.filter(id => ids.includes(id)))] : [];

function prepare(layout, validTheme, starter) {
  const excluded = starter ? appBar.apps.filter(app => !starter.categories.includes(app.category)).map(app => app.id) : [];
  layout.removed = Array.isArray(layout.removed) ? known(layout.removed) : excluded;
  if (!appBar.siteOrder(layout).length) layout.removed = excluded;
  if (typeof layout.groupApps !== 'boolean') layout.groupApps = appBar.defaultGrouping(layout);
  const order = appBar.siteOrder(layout);
  if (!starter && !ids.includes(layout.activeId)) layout.activeId = 'personal';
  if (!order.includes(layout.activeId)) layout.activeId = order[0];
  if (!validTheme(layout.theme)) layout.theme = starter?.theme ?? 'system';
  layout.notifications = typeof layout.notifications === 'boolean' ? layout.notifications : starter?.notifications ?? true;
  layout.mutedApps = known(layout.mutedApps);
}

function initialize(settings, validTheme) {
  prepare(settings, validTheme);
  settings.workspaces = Object.fromEntries(Object.entries(starters).map(([id, starter]) => {
    const saved = settings.workspaces?.[id];
    const layout = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    prepare(layout, validTheme, starter);
    return [id, layout];
  }));
  if (!isWorkspace(settings.activeWorkspace)) settings.activeWorkspace = 'default';
}

function current(settings) {
  return settings.activeWorkspace === 'default' ? settings : settings.workspaces[settings.activeWorkspace];
}

function allowsNotifications(layout, id) {
  return layout.notifications && !layout.removed.includes(id) && !layout.mutedApps.includes(id);
}

module.exports = { initialize, current, isWorkspace, allowsNotifications };
