'use strict';

// The real app with sample web pages, never the real internet. The Browser tab's pages say
// which address they were loaded from and link to one another.
const { app, session } = require('electron');
const { ACCOUNTS, isAccountURL } = require('../../src/policy.cjs');

if (!process.env.DUO_TEST_USER_DATA) throw new Error('The Browser test requires a temporary profile.');

const page = (url) => `<!doctype html><html lang="en"><head><title>${url.hostname}${url.pathname}</title></head><body>
<h1 id="where">${url.href}</h1>
<a id="next" href="https://example.org/next">Next page</a>
<a id="popup" href="https://example.net/popup" target="_blank">New window</a>
</body></html>`;

app.whenReady().then(() => {
  for (const account of ACCOUNTS) {
    const ses = session.fromPartition(account.partition);
    for (const scheme of account.anySite ? ['https', 'http'] : ['https']) {
      ses.protocol.handle(scheme, (request) => {
        if (!isAccountURL(account, request.url)) return new Response('', { status: 403 });
        const html = account.anySite ? page(new URL(request.url))
          : `<!doctype html><html lang="en"><head><title>${account.title} fixture</title></head><body>Offline test</body></html>`;
        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
      });
    }
  }
});

require('../../src/main.cjs');
