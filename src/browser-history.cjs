'use strict';

const fs = require('node:fs');
const path = require('node:path');

// The Browser tab's history and last page, in one file per profile. Newest first.
const MAX_VISITS = 2000;
const MAX_URL = 2048;
const MAX_TITLE = 300;
const SAVE_DELAY = 500;

const isPage = (url) => typeof url === 'string' && url.length <= MAX_URL && /^https?:\/\//i.test(url);
// Moving within one page (#section) is the same visit. Some apps keep their pages behind #/ or #!.
const samePage = (a, b) => {
  const page = (url) => (/#[/!]/.test(url) ? url : url.split('#')[0]);
  return page(a) === page(b);
};

function createHistory({ file, home, now = Date.now }) {
  let last = '';
  let visits = [];
  let nextId = 1;
  let revision = 0; // Goes up with every change, so the panel knows to read it again.
  let timer = null;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isPage(saved.last)) last = saved.last;
    if (Array.isArray(saved.visits)) {
      visits = saved.visits.filter((visit) => visit && isPage(visit.url) && Number.isFinite(visit.at)).slice(0, MAX_VISITS)
        .map(({ url, title, at }) => ({ id: nextId++, url, title: typeof title === 'string' ? title.slice(0, MAX_TITLE) : '', at }));
    }
  } catch { /* No history yet, or a damaged file: start empty. */ }

  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ last, visits: visits.map(({ url, title, at }) => ({ url, title, at })) }), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
    } catch (error) { console.error('Could not save the browser history:', error.message); }
  }
  function queue() {
    revision += 1;
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY);
  }

  return {
    get last() { return last; },
    get revision() { return revision; },
    // The start page is where the tab opens anyway, so it isn't a visit.
    visit(url) {
      if (!isPage(url)) return;
      last = url;
      if (url !== home) {
        if (visits[0] && samePage(visits[0].url, url)) Object.assign(visits[0], { url, at: now() });
        else visits = [{ id: nextId++, url, title: '', at: now() }, ...visits].slice(0, MAX_VISITS);
      }
      queue();
    },
    title(url, title) {
      const visit = visits.find((item) => item.url === url);
      if (!visit || typeof title !== 'string' || visit.title === title.slice(0, MAX_TITLE)) return;
      visit.title = title.slice(0, MAX_TITLE);
      queue();
    },
    // Every word has to be in the title or the address.
    list(query = '', limit = 300) {
      const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
      const found = visits.filter(({ url, title }) => { const text = `${title} ${url}`.toLowerCase(); return words.every((word) => text.includes(word)); });
      return { visits: found.slice(0, limit).map((visit) => ({ ...visit })), total: found.length };
    },
    // Removing a page also stops the tab from opening on it next time.
    remove(id) {
      const visit = visits.find((item) => item.id === id);
      if (!visit) return;
      visits = visits.filter((item) => item !== visit);
      if (last && samePage(last, visit.url)) last = '';
      queue();
      flush();
    },
    clear() {
      visits = [];
      last = '';
      queue();
      flush();
    },
    flush
  };
}

module.exports = { createHistory };
