'use strict';

const { ACCOUNTS } = require('./policy.cjs');

// Grouping and Focus share categories, even on a custom bar.
const categories = ['Communication', 'Work', 'Mail', 'Web', 'Entertainment'];
function categoryFor(account) {
  if (account.kind === 'shopping' || account.anySite) return 'Web';
  if (account.media || ['youtube', 'fandango'].includes(account.kind)) return 'Entertainment';
  // Gmail opens in Chrome, so it isn't a mail tab (policy.cjs), but it belongs with them.
  if (account.mail || account.id === 'gmail') return 'Mail';
  if (['business', 'linkedin'].includes(account.id)) return 'Work';
  return 'Communication';
}

const byId = new Map(ACCOUNTS.map(account => [account.id, {
  id: account.id, title: account.title, category: categoryFor(account), external: !!account.external, docked: !!account.docked
}]));
const categoryOf = id => byId.get(id)?.category;
const grouped = ids => categories.flatMap(category => ids.filter(id => categoryOf(id) === category));
const apps = grouped([...byId.keys()]).map(id => byId.get(id));

// Keep the user's free arrangement intact when grouping is switched on and off.
// Include hidden apps so restoring one can put it back in its original slot.
function savedOrder(settings) {
  const saved = Array.isArray(settings.order) ? settings.order.filter(id => byId.has(id)) : [];
  return [...new Set([...saved, ...byId.keys()])];
}

function tabOrder(settings) {
  const ids = savedOrder(settings).filter(id => !Array.isArray(settings.removed) || !settings.removed.includes(id));
  return settings.groupApps ? grouped(ids) : ids;
}

// The apps that show in this window. An external app only opens its own Chrome window, so it can
// be on the bar but never the open tab.
const siteOrder = settings => tabOrder(settings).filter(id => !byId.get(id).external);

function defaultGrouping(settings) {
  if (!Array.isArray(settings.order) || !settings.order.some(id => byId.has(id))) return true;
  const ids = tabOrder({ ...settings, groupApps: false });
  return ids.join() === grouped(ids).join();
}

function reorder(settings, ids, hidden = () => false) {
  const current = tabOrder(settings).filter(id => !hidden(id));
  if (!Array.isArray(ids) || ids.length !== current.length || !current.every(id => ids.includes(id))) throw new Error('Invalid tab order');
  // Moving across a boundary is an explicit request for a custom order.
  // Within a group, swap just those slots in the underlying saved order.
  if (settings.groupApps && ids.some((id, i) => categoryOf(id) !== categoryOf(current[i]))) {
    settings.groupApps = false;
    // Keep temporarily hidden apps in their custom slots.
    let next = 0;
    settings.order = tabOrder(settings).map(id => hidden(id) ? id : ids[next++]);
  } else {
    const replacements = new Map(current.map((id, i) => [id, ids[i]]));
    settings.order = savedOrder(settings).map(id => replacements.get(id) ?? id);
  }
}

module.exports = { apps, categoryOf, tabOrder, siteOrder, defaultGrouping, reorder };
