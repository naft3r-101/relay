'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const { createPrompts } = require('../src/prompts.cjs');

function fixture() {
  const shown = [];
  const prompts = createPrompts(() => shown.push(prompts.current?.kind ?? null));
  return { prompts, shown };
}

test('only the current prompt ID can answer, and only true grants permission', async () => {
  const { prompts, shown } = fixture();
  assert.equal(prompts.current, null);
  const first = prompts.ask({ kind: 'media' });
  const { id } = prompts.current;
  prompts.answer(String(id), true);
  prompts.answer(id + 1, true);
  assert.equal(prompts.current.id, id);
  prompts.answer(id, true);
  assert.equal(await first, true);
  assert.deepEqual(shown, ['media', null]);
  for (const answer of [false, 1, 'true', {}, undefined]) {
    const result = prompts.ask({ kind: 'media' });
    const current = prompts.current.id;
    prompts.answer(id, true);
    assert.equal(prompts.current.id, current);
    prompts.answer(current, answer);
    assert.equal(await result, false);
  }
});

test('prompts appear in order and duplicates of active or waiting kinds are declined', async () => {
  const { prompts, shown } = fixture();
  const media = prompts.ask({ kind: 'media' });
  const update = prompts.ask({ kind: 'update' });
  const reset = prompts.ask({ kind: 'reset' });
  assert.equal(await prompts.ask({ kind: 'media' }), false);
  assert.equal(await prompts.ask({ kind: 'update' }), false);
  assert.deepEqual(shown, ['media']);
  const { id } = prompts.current;
  prompts.answer(id, false);
  prompts.answer(id, true);
  assert.equal(prompts.current.kind, 'update');
  prompts.answer(prompts.current.id, true);
  prompts.answer(prompts.current.id, false);
  assert.deepEqual(await Promise.all([media, update, reset]), [false, true, false]);
  assert.deepEqual(shown, ['media', 'update', 'reset', null]);
});

test('the renderer sees only prompt content and ID, never signals or queue callbacks', async () => {
  const { prompts } = fixture();
  const { signal } = new AbortController();
  const content = { kind: 'media', title: 'Allow microphone?' };
  const request = prompts.ask({ ...content, signal });
  assert.equal(typeof prompts.current.id, 'number');
  assert.deepEqual(prompts.current, { ...content, id: prompts.current.id });
  assert.deepEqual(structuredClone(prompts.current), prompts.current);
  prompts.answer(prompts.current.id, true);
  assert.equal(await request, true);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
});

test('aborting a waiting prompt is silent and aborting the current prompt advances once', async () => {
  const { prompts, shown } = fixture();
  const active = new AbortController();
  const waiting = new AbortController();
  const first = prompts.ask({ kind: 'media', signal: active.signal });
  const second = prompts.ask({ kind: 'update', signal: waiting.signal });
  const third = prompts.ask({ kind: 'reset' });
  waiting.abort();
  assert.equal(await second, false);
  assert.equal(await prompts.ask({ kind: 'update', signal: waiting.signal }), false);
  assert.deepEqual(shown, ['media']);
  active.abort();
  assert.equal(await first, false);
  assert.deepEqual(shown, ['media', 'reset']);
  prompts.answer(prompts.current.id, true);
  assert.equal(await third, true);
  assert.deepEqual(shown, ['media', 'reset', null]);
});

test('locking cancels every prompt without flashing pending ones or accepting a stale click', async () => {
  const { prompts, shown } = fixture();
  const { signal } = new AbortController();
  const pending = ['media', 'update', 'reset'].map(kind => prompts.ask({ kind, signal }));
  const { id } = prompts.current;
  prompts.cancelAll();
  prompts.cancelAll();
  assert.deepEqual(await Promise.all(pending), [false, false, false]);
  assert.deepEqual(shown, ['media', null]);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  const next = prompts.ask({ kind: 'media' });
  prompts.answer(id, true);
  assert.equal(prompts.current.kind, 'media');
  prompts.answer(prompts.current.id, false);
  assert.equal(await next, false);
});
