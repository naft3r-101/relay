'use strict';

// Exercise the real app with a deterministic page, never a real linked account.
const { app, session } = require('electron');
const { ACCOUNTS, isAccountURL } = require('../../src/policy.cjs');

if (!process.env.DUO_TEST_USER_DATA) throw new Error('Persistence tests require a temporary profile.');

app.whenReady().then(() => {
  for (const account of ACCOUNTS) {
    session.fromPartition(account.partition).protocol.handle('https', (request) => {
      if (!isAccountURL(account, request.url)) return new Response('', { status: 403 });
      return new Response(`<!doctype html><html lang="en"><head><title>${account.title} persistence fixture</title></head><body>Session persistence test</body></html>`, {
        headers: { 'content-type': 'text/html; charset=utf-8' }
      });
    });
  }
});

require('../../src/main.cjs');
