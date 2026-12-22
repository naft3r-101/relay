'use strict';

// The session-created hook covers even a new person's previously unknown partitions.
const { app, shell, powerMonitor } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { ACCOUNTS, isAccountURL } = require('../../src/policy.cjs');
const demo = process.argv.includes('--people-preview');
const samples = demo && process.argv.includes('--sample-people');
if (app.isPackaged || (!demo && (!process.env.DUO_TEST_USER_DATA || !process.argv.includes('--hidden')))) {
  throw Error('Run with a disposable test profile.');
}
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
if (demo) {
  process.env.DUO_TEST_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-people-demo-'));
  app.setPath('userData', process.env.DUO_TEST_USER_DATA);
  app.setPath('sessionData', process.env.DUO_TEST_USER_DATA);
  fs.writeFileSync(path.join(process.env.DUO_TEST_USER_DATA, 'settings.json'),
    JSON.stringify({ claudeAccess: false, notifications: false, trayHintShown: true,
      theme: 'light', bounds: {width: 1160, height: 760}, removed: ['youtube', 'gmail'] }));
} else {
  globalThis.testIdle = 0;
  powerMonitor.getSystemIdleTime = () => globalThis.testIdle;
}
const store = fs.readFileSync(path.join(__dirname, 'shopping.html'), 'utf8');
app.on('session-created', ses => {
  ses.protocol.handle('http', () => new Response('', {status:403}));
  ses.protocol.handle('https', request => {
    const account = ACCOUNTS.find(candidate => isAccountURL(candidate, request.url));
    if (!account) return new Response('', {status:403});
    const html = account.kind === 'shopping' ? store : `<!doctype html><meta charset="utf-8"><title>Sample</title>
      <style>body{font:15px system-ui;margin:0;display:grid;place-content:center;min-height:100vh;text-align:center;background:#f4f7f9;color:#344b61}
      h1{font-size:30px;letter-spacing:-1px;margin:0 0 8px}p{margin:4px}b{color:#13735d}
      @media(prefers-color-scheme:dark){body{background:#161f26;color:#dedfe5}b{color:#61e2b9}}</style>
      <b>Offline preview</b><h1>${account.title}</h1><p>No personal accounts are connected.</p>
      <p>Open Settings → Sessions to try a test PIN.</p>`;
    return new Response(html, { headers: { 'content-type':'text/html; charset=utf-8',
      'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'" } });
  });
});
// A test copy that can't start says so in its output, never in a box on the user's screen.
require('electron').dialog.showErrorBox = (title, text) => { console.error(title, text); app.exit(1); };
require('../../src/chrome-dock.cjs').createDocks = () => ({
  ask: async () => { throw Error('No Chrome in this test.'); }, main() {}, onWindow() {}, onMove() {}, onSaved() {},
  add: () => ({ show() {}, hide() {}, close() {}, cut() {}, focus() {}, open: async () => false }),
  finish: async () => {}
});
require('../../src/chrome-window.cjs').openInChrome = async () => false;
// Keep even a manual preview disconnected from the user's actual assistants.
require('../../src/ai-connect.cjs').connect = async (client, args, { current, confirm }) => {
  if (!current()) throw Error('Expected an unlocked AI access screen');
  globalThis.connection = { client, args };
  if (globalThis.setupResult === 'replace') return await confirm(args[0]) ? 'saved' : 'cancelled';
  return globalThis.setupResult || 'missing-cli';
};
require('../../src/ai-connect.cjs').authentication = async (client, { login }) => {
  if (login) globalThis.loginClient = client;
  return globalThis.signedOut && !login ? 'signed-out' : 'signed-in';
};
shell.openExternal = async () => {};
shell.openPath = async () => '';
if (demo) {
  const results = path.join(__dirname, '../../test-results');
  fs.mkdirSync(results, { recursive: true });
  const log = text => fs.appendFileSync(path.join(results, 'people-' + process.pid + '.log'), text + '\n');
  app.on('browser-window-created', (_, win) => {
    win.once('show', () => log('Offline preview visible'));
    win.webContents.on('did-finish-load', () => win.webContents.insertCSS(`
      #app-version::after { content: " · Offline preview · Use a test PIN"; }
      .locked header::after { content: "Offline preview"; color: var(--secondary); font-weight: 450; }
    `));
    const showSettings = async () => {
      await win.webContents.executeJavaScript("window.duo.edit(true, 'sessions')");
      log('Sessions open');
    };
    win.webContents.once('did-finish-load', () => {
      if (!samples) return showSettings();
      if (win.webContents.getURL().endsWith('/locked.html')) log('Sample lock screen open');
      win.webContents.once('did-finish-load', showSettings);
    });
  });
}

async function preparePreview() {
  const { createPeople } = require('../../src/people.cjs');
  const people = createPeople(process.env.DUO_TEST_USER_DATA);
  const first = await people.request('setup', { name: 'Alex', next: '1234', confirm: '1234' });
  const second = await people.request('add', { name: 'Jamie', pin: '1234', next: '5678', confirm: '5678' });
  if (first || second) throw Error('Could not create sample profiles');
}
if (samples) preparePreview().then(() => require('../../src/main.cjs')).catch(() => app.exit(1));
else require('../../src/main.cjs');
