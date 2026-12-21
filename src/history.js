'use strict';

// The Browser tab's history, in a panel beside its page: search, one list per day, open a page
// again, remove one, or clear all of it (Relay asks first).
const renderHistory = (() => {
  const el = (id) => document.getElementById(id);
  const panel = el('history');
  const search = el('history-search');
  const list = el('history-list');
  const button = el('history-button');
  const mac = window.duo.platform === 'darwin';
  const shortcut = mac ? '⌘Y' : 'Ctrl+H';
  let shown = false;
  let revision;
  let asked = 0;

  button.title = `History (${shortcut})`;
  button.setAttribute('aria-keyshortcuts', mac ? 'Meta+Y' : 'Control+H');

  const startOfDay = (at) => new Date(at).setHours(0, 0, 0, 0);
  function dayName(at) {
    const today = new Date();
    const days = Math.round((startOfDay(today) - startOfDay(at)) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(new Date(at).getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
  }
  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function row(visit) {
    const site = new URL(visit.url).host.replace(/^www\./, '');
    const name = visit.title || visit.url.replace(/^https?:\/\/(www\.)?/, '');
    const item = make('li', 'history-item');
    const open = make('button', 'history-open');
    open.type = 'button';
    open.title = visit.url;
    open.append(make('span', 'history-name', name), make('span', 'history-site', site));
    open.addEventListener('click', () => run(() => window.duo.go(visit.url)));
    const time = make('time', '', new Date(visit.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
    time.dateTime = new Date(visit.at).toISOString();
    const remove = make('button', 'history-remove');
    remove.type = 'button';
    remove.title = 'Remove from history';
    remove.setAttribute('aria-label', `Remove ${name} from history`);
    remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
    remove.addEventListener('click', () => run(async () => {
      const place = [...list.querySelectorAll('.history-remove')].indexOf(remove);
      await window.duo.history('remove', visit.id);
      await refresh();
      // Keep the keyboard in the list, on the row that took this one's place.
      const rest = [...list.querySelectorAll('.history-remove')];
      (rest[Math.min(place, rest.length - 1)] || search).focus();
    }));
    item.append(open, time, remove);
    return item;
  }

  async function refresh() {
    const turn = ++asked;
    const query = search.value.trim();
    const { visits, total } = await window.duo.history('list', query);
    if (turn !== asked) return;
    const top = list.scrollTop;
    list.replaceChildren();
    for (const [day, items] of Map.groupBy(visits, (visit) => dayName(visit.at))) {
      const group = make('ul');
      group.setAttribute('aria-label', day);
      group.append(...items.map(row));
      list.append(make('h3', '', day), group);
    }
    if (total > visits.length) list.append(make('p', 'history-more', `Showing the latest ${visits.length} of ${total}. Search to find older pages.`));
    list.scrollTop = top;
    el('history-empty').hidden = visits.length > 0;
    el('history-empty').textContent = query ? 'No pages match your search.' : 'Pages you visit in Browser show up here.';
    el('history-clear').disabled = !visits.length && !query;
  }

  button.addEventListener('click', () => run(() => window.duo.history('toggle')));
  el('history-close').addEventListener('click', () => run(() => window.duo.history('close')));
  el('history-clear').addEventListener('click', () => run(() => window.duo.history('clear')));
  search.addEventListener('input', () => { list.scrollTop = 0; run(refresh); });
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (search.value && document.activeElement === search) { search.value = ''; run(refresh); }
      else run(() => window.duo.history('close'));
      return;
    }
    // Up and down move through the pages, from the search field too.
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const pages = [...list.querySelectorAll('.history-open')];
    if (!pages.length) return;
    event.preventDefault();
    const at = pages.indexOf(document.activeElement.closest('.history-item')?.querySelector('.history-open'));
    const next = at + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) search.focus();
    else pages[Math.min(next, pages.length - 1)].focus();
  });
  window.addEventListener('keydown', (event) => {
    if (button.hidden || event.shiftKey || event.altKey || event.key.toLowerCase() !== (mac ? 'y' : 'h') || !(mac ? event.metaKey : event.ctrlKey)) return;
    event.preventDefault();
    run(() => window.duo.history('toggle'));
  });

  return (state) => {
    const history = state.browse?.history;
    button.hidden = !history;
    button.setAttribute('aria-expanded', String(!!history?.open));
    panel.hidden = !history?.open;
    document.body.classList.toggle('history-open-beside', !panel.hidden);
    if (panel.hidden) { shown = false; return; }
    const opened = !shown;
    if (opened) search.value = '';
    if (opened || revision !== history.revision) { revision = history.revision; run(refresh); }
    shown = true;
    if (opened) search.focus();
  };
})();
