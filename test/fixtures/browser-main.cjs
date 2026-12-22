'use strict';

// The real app with sample web pages, never the real internet. The Browser tab's pages say
// which address they were loaded from and link to one another.
const { app, session } = require('electron');
// These pages are drawn by Relay, as on a Mac. test/browser-chrome.cjs has the Browser tab in Chrome.
if (!process.env.DUO_TEST_BROWSER_IN_CHROME) require('../../src/find-chrome.cjs').findChrome = () => null;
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
<a href="https://example.org/ad?za=${'x'.repeat(2000)}">Sponsored</a>
</body></html>`;

// Longer than an assistant can take in at once.
const LONG = `<!doctype html><title>Long page</title><style>div { height: 30px; }</style>${Array.from({ length: 700 }, (_, at) => `<div><a href="https://example.org/item/${at}">Item ${at}</a> ${'word '.repeat(16)}</div>`).join('')}`;

// A dashboard to drive with the browser tools: tabs and a slider that answer only a real mouse,
// a clickable box that isn't a button, a dropdown, a hover menu, a covered button, a late load,
// a same-site frame, a form with a password, and a page long enough to scroll.
const APP = `<!doctype html><html lang="en"><head><title>Sample dashboard</title><style>
body { font: 14px sans-serif; margin: 0; padding: 12px; }
.panel[hidden] { display: none; }
#report-link, #menu { cursor: pointer; display: inline-block; padding: 4px; border: 1px solid #888; }
#menu-items { display: none; } #menu:hover #menu-items { display: block; }
#track { position: relative; width: 300px; height: 20px; background: #ddd; margin: 10px 0; }
#thumb { position: absolute; left: 0; top: 0; width: 20px; height: 20px; background: #333; touch-action: none; }
#max { position: absolute; right: 0; top: 0; height: 20px; font-size: 10px; }
#covered-wrap { position: relative; display: inline-block; } #cover { position: absolute; inset: 0; background: rgba(0, 0, 0, .02); }
#tall { height: 2500px; }
</style></head><body>
<h1>Sample dashboard</h1>
<div role="tablist"><button role="tab" id="tab-overview" aria-selected="true">Overview</button><button role="tab" id="tab-transactions" aria-selected="false">Transactions</button></div>
<section class="panel" id="panel-overview">Overview panel: total revenue $81.27</section>
<section class="panel" id="panel-transactions" hidden>Transactions panel: 4 orders</section>
<div id="report-link">Open report</div><p id="report"></p>
<label>Location <select id="location"><option>All Location</option><option>Kendall</option><option>Doral</option></select></label><p id="loc"></p>
<div id="menu">Menu<div id="menu-items"><a href="https://example.org/settings">Menu settings</a></div></div>
<div id="track"><div id="thumb" role="slider" aria-label="Volume" tabindex="0"></div><button id="max">Max</button></div><p id="slider">0</p>
<button id="later">Load later</button><p id="later-out"></p>
<div id="covered-wrap"><button id="covered">Covered button</button><div id="cover"></div></div><p id="covered-out"></p>
<form id="signup"><label>Name <input name="name"></label><label>Email <input name="email" value="me@example.org"></label><label>Password <input type="password" name="pw" value="hunter2-secret"></label></form>
<vote-card><span slot="title">Slotted title</span></vote-card>
<iframe src="https://example.org/frame" title="Sample frame" width="300" height="80"></iframe>
<div id="tall"></div><p id="bottom">Bottom of the page</p><p id="more"></p>
<script>
// A web component, as Reddit's buttons and comment boxes are.
customElements.define('vote-card', class extends HTMLElement {
  connectedCallback() {
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = '<div><button id="up"><slot name="title"></slot> upvote</button><textarea aria-label="Comment"></textarea><input type="password" aria-label="Card secret" value="card-hunter2"><p id="score">Score 1</p></div>';
    root.getElementById('up').addEventListener('pointerdown', (event) => { if (event.isTrusted) root.getElementById('score').textContent = 'Score 2'; });
  }
});
const $ = (id) => document.getElementById(id);
for (const [tab, panel] of [['tab-overview', 'panel-overview'], ['tab-transactions', 'panel-transactions']]) {
  $(tab).addEventListener('pointerdown', (event) => {
    if (!event.isTrusted) return;
    for (const item of document.querySelectorAll('[role=tab]')) item.setAttribute('aria-selected', String(item.id === tab));
    for (const item of document.querySelectorAll('.panel')) item.hidden = item.id !== panel;
  });
}
$('report-link').addEventListener('click', (event) => { $('report').textContent = event.isTrusted ? 'Report open' : 'Report open from script'; });
$('location').addEventListener('change', () => { $('loc').textContent = 'Showing ' + $('location').value; });
let dragging = false;
$('thumb').addEventListener('pointerdown', (event) => { if (event.isTrusted) { dragging = true; $('thumb').setPointerCapture(event.pointerId); } });
$('thumb').addEventListener('pointermove', (event) => {
  if (!dragging) return;
  const track = $('track').getBoundingClientRect();
  const value = Math.max(0, Math.min(100, Math.round((event.clientX - track.left) / track.width * 100)));
  $('thumb').style.left = (value * 2.8) + 'px';
  $('slider').textContent = String(value);
});
$('thumb').addEventListener('pointerup', () => { dragging = false; });
$('later').addEventListener('click', () => setTimeout(() => { $('later-out').textContent = 'Loaded later'; }, 1200));
$('covered').addEventListener('click', () => { $('covered-out').textContent = 'Covered clicked'; });
addEventListener('scroll', () => { if (scrollY + innerHeight > document.body.scrollHeight - 300) $('more').textContent = 'More loaded'; });
</script></body></html>`;
const FRAME = `<!doctype html><html lang="en"><head><title>Frame</title></head><body><button id="frame-button">Frame button</button><p id="frame-out"></p>
<script>document.getElementById('frame-button').addEventListener('click', (event) => { document.getElementById('frame-out').textContent = event.isTrusted ? 'Frame clicked' : 'Frame clicked from script'; });</script></body></html>`;

// A test copy that can't start says so in its output, never in a box on the user's screen.
require('electron').dialog.showErrorBox = (title, text) => { console.error(title, text); app.exit(1); };

app.whenReady().then(() => {
  for (const account of ACCOUNTS) {
    const ses = session.fromPartition(account.partition);
    for (const scheme of account.anySite ? ['https', 'http'] : ['https']) {
      ses.protocol.handle(scheme, (request) => {
        if (!isAccountURL(account, request.url)) return new Response('', { status: 403 });
        const url = new URL(request.url);
        if (url.hostname === 'down.example') return Response.error(); // A site that no longer answers.
        const html = account.anySite ? (url.hostname === 'example.org' && url.pathname === '/app' ? APP : url.hostname === 'example.org' && url.pathname === '/frame' ? FRAME : url.pathname === '/long' ? LONG : page(url))
          : `<!doctype html><html lang="en"><head><title>${account.title} fixture</title></head><body>Offline test</body></html>`;
        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
      });
    }
  }
});

require('../../src/main.cjs');
