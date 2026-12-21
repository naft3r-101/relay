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
<form id="find" action="https://example.org/search"><label>Search <input name="q"></label><button>Go</button></form>
<form id="login"><label>Email <input name="email" value="me@example.org"></label>
<label>Password <input type="password" name="pw" value="hunter2-secret"></label>
<label>Shown password <input type="text" name="password2" value="shown-secret"></label>
<button type="button">Sign in</button></form>
<a href="https://example.org/bought">Buy now</a>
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
