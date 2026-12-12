'use strict';

// Interactive verification of real linked accounts. This never links an account,
// reads credentials or messages, clears storage, or force-kills the user's app.
// Commands on stdin: snapshot, restart, finish.
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const expectedVersion = require('../package.json').version;
const observationMs = 60000;

const executable = process.argv[2];
if (!executable || !path.isAbsolute(executable)) throw new Error('Pass the installed app executable as an absolute path.');
const resultPath = path.resolve(__dirname, '..', 'test-results', 'linked-sessions-report.json');
const report = { verified: false, snapshots: [] };
let application;

function output(event, data = {}) {
  process.stdout.write(`${JSON.stringify({ event, ...data })}\n`);
}

async function launch() {
  application = await electron.launch({ executablePath: executable, args: [], timeout: 45000 });
  await application.firstWindow();
  const metadata = await application.evaluate(({ app }) => ({ version: app.getVersion(), packaged: app.isPackaged }));
  if (!metadata.packaged || metadata.version !== expectedVersion) throw new Error(`This verification requires installed version ${expectedVersion}.`);
  report.version = metadata.version;
}

async function snapshot() {
  const accounts = await application.evaluate(async ({ session, webContents }) => {
    return Promise.all(['personal', 'business'].map(async (id) => {
      const ses = session.fromPartition(`persist:whatsapp-${id}`);
      const contents = webContents.getAllWebContents().find((candidate) => candidate.session === ses && candidate.getURL().startsWith('https://web.whatsapp.com/'));
      if (!contents || contents.isDestroyed()) return { id, loading: true };
      try {
        const state = await contents.executeJavaScript(`(async () => {
          const qr = !!document.querySelector('[data-ref], [data-testid="qrcode"], canvas[aria-label*="QR"]');
          const loginHeading = [...document.querySelectorAll('h1, h2, h3')].some(element => /scan to log in|log into whatsapp|log in with phone/i.test(element.textContent || ''));
          const chats = !!document.querySelector('#pane-side, [data-testid="chat-list"], [aria-label="Chat list"]');
          // Test-only observation. A cached chat list can precede authentication.
          let connected = false;
          try { connected = window.require('WAWebSocketModel').Socket.state === 'CONNECTED'; } catch {}
          return {
            loading: document.readyState !== 'complete',
            linked: chats && !qr && !loginHeading,
            connected,
            linkRequired: qr || loginHeading,
            persistentStorage: await navigator.storage.persisted(),
            localStorageEntries: localStorage.length,
            indexedDbCount: (await indexedDB.databases()).length
          };
        })()`);
        return { id, ...state };
      } catch { return { id, loading: true }; }
    }));
  });
  return { at: new Date().toISOString(), accounts };
}

async function save() {
  await fs.mkdir(path.dirname(resultPath), { recursive: true });
  await fs.writeFile(resultPath, JSON.stringify(report, null, 2));
}

async function waitForRestoredAccounts() {
  let current;
  let linkedSince;
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    current = await snapshot();
    if (current.accounts.every((account) => account.linked && account.connected && account.persistentStorage)) {
      linkedSince ??= Date.now();
    } else {
      linkedSince = undefined;
    }
    current.observedLinkedMs = linkedSince === undefined ? 0 : Date.now() - linkedSince;
    if (current.observedLinkedMs >= observationMs) return current;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return current;
}

async function restartAndVerify() {
  const before = await snapshot();
  report.snapshots.push({ phase: 'before-restart', ...before });
  if (!before.accounts.every((account) => account.linked && account.connected && account.persistentStorage)) {
    output('not-ready', before);
    await save();
    return;
  }
  // app.quit() follows the app's normal awaited save-and-close path.
  await application.close();
  application = undefined;
  await launch();
  const after = await waitForRestoredAccounts();
  report.snapshots.push({ phase: 'after-restart', ...after });
  report.verified = after.observedLinkedMs >= observationMs && after.accounts.every((account) => account.linked && account.connected && account.persistentStorage);
  await save();
  output(report.verified ? 'verified' : 'verification-failed', after);
}

(async () => {
  await launch();
  output('ready-for-linking', await snapshot());
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    const command = line.trim();
    if (command === 'snapshot') {
      const state = await snapshot();
      report.snapshots.push({ phase: 'observed', ...state });
      await save();
      output('snapshot', state);
    } else if (command === 'restart') {
      await restartAndVerify();
    } else if (command === 'finish') {
      input.close();
      break;
    }
  }
  await save();
})().catch(async (error) => {
  report.error = error.message;
  await save().catch(() => {});
  output('error', { message: error.message });
  process.exitCode = 1;
}).finally(async () => {
  if (application) await application.close().catch(() => {});
  process.stdin.pause();
});
