'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHistory } = require('../src/browser-history.cjs');

const home = 'https://www.google.com/';
function setup(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-history-'));
  const opened = [];
  // Save first: a save still waiting would bring the folder back.
  t.after(() => { for (const history of opened) history.flush(); fs.rmSync(folder, { recursive: true, force: true }); });
  let clock = 1000;
  const file = path.join(folder, 'people', 'browser-history.json');
  return { file, open: () => { opened.push(createHistory({ file, home, now: () => ++clock })); return opened.at(-1); } };
}
const urls = (history, query) => history.list(query).visits.map((visit) => visit.url);

test('visits, titles and the last page survive a restart, newest first', (t) => {
  const { open } = setup(t);
  const history = open();
  assert.equal(history.last, '');
  history.visit(home);
  assert.deepEqual([history.last, urls(history)], [home, []], 'the start page is not a visit');
  history.visit('https://example.org/a');
  history.title('https://example.org/a', 'First page');
  history.visit('https://example.org/b?q=1');
  history.flush();
  const again = open();
  assert.equal(again.last, 'https://example.org/b?q=1');
  assert.deepEqual(again.list().visits.map(({ url, title }) => [url, title]), [['https://example.org/b?q=1', ''], ['https://example.org/a', 'First page']]);
});

test('a reload or a jump within the page is one visit; pages behind #/ are their own', (t) => {
  const history = setup(t).open();
  history.visit('https://example.org/a');
  history.visit('https://example.org/a');
  history.visit('https://example.org/a#part');
  assert.deepEqual(urls(history), ['https://example.org/a#part']);
  history.visit('https://app.example.org/#/inbox');
  history.visit('https://app.example.org/#/sent');
  history.visit('https://example.org/a');
  assert.equal(history.list().total, 4);
});

test('search needs every word, in the title or the address', (t) => {
  const history = setup(t).open();
  history.visit('https://example.org/ice-cream');
  history.title('https://example.org/ice-cream', 'Vanilla recipe');
  history.visit('https://example.net/pizza');
  assert.deepEqual(urls(history, 'VANILLA example.org'), ['https://example.org/ice-cream']);
  assert.deepEqual(urls(history, 'vanilla pizza'), []);
});

test('deleting a page or clearing also forgets it as the last page, on disk at once', (t) => {
  const { file, open } = setup(t);
  const history = open();
  history.visit('https://example.org/a');
  history.visit('https://example.org/secret');
  history.remove(history.list('secret').visits[0].id);
  assert.equal(history.last, '');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /secret/);
  assert.deepEqual(urls(open()), ['https://example.org/a']);
  history.visit('https://example.org/c');
  history.clear();
  history.flush();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { last: '', visits: [] });
});

test('only web pages are kept, a long history is capped and a damaged file starts empty', (t) => {
  const { file, open } = setup(t);
  const history = open();
  for (const url of ['about:blank', 'file:///C:/x', 'javascript:alert(1)', `https://example.org/${'x'.repeat(3000)}`, null]) history.visit(url);
  assert.deepEqual([history.last, history.list().total], ['', 0]);
  for (let i = 0; i < 2100; i += 1) history.visit(`https://example.org/${i}`);
  assert.equal(history.list().total, 2000);
  assert.equal(history.list().visits.length, 300);
  history.flush();
  fs.writeFileSync(file, '{"last":"file:///C:/x","visits":[{"url":"javascript:1","at":1},{"url":"https://ok.example/","at":5},null]}');
  assert.deepEqual([open().last, urls(open())], ['', ['https://ok.example/']]);
  fs.writeFileSync(file, 'not json');
  assert.equal(open().list().total, 0);
});
