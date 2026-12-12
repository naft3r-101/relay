'use strict';

// The real app with sample store pages in place of Amazon's, never a real account.
const { app, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { ACCOUNTS, isAccountURL } = require('../../src/policy.cjs');

if (!process.env.DUO_TEST_USER_DATA) throw new Error('The Amazon test requires a temporary profile.');
const store = fs.readFileSync(path.join(__dirname, 'shopping.html'), 'utf8');

app.whenReady().then(() => {
  for (const account of ACCOUNTS) {
    session.fromPartition(account.partition).protocol.handle('https', (request) => {
      if (!isAccountURL(account, request.url)) return new Response('', { status: 403 });
      const product = new URL(request.url).pathname.slice(1);
      const html = account.kind === 'shopping'
        ? store.replace('data-view="all"', `data-view="${['lamp', 'audio', 'camera'].includes(product) ? product : 'all'}"`)
        : `<!doctype html><html lang="en"><head><title>${account.title} fixture</title></head><body>Offline test</body></html>`;
      return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    });
  }
});

require('../../src/main.cjs');
