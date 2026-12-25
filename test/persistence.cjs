'use strict';

const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const waitForApp = require('./fixtures/wait-for-app.cjs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ACCOUNTS } = require('../src/policy.cjs');

const runFile = promisify(execFile);
// YouTube, Gmail, Fandango and, on Windows, Reddit run in Chrome, so they keep nothing here.
const SITES = ACCOUNTS.filter((account) => !account.external && !account.docked);
const PARTITIONS = SITES.map(({ id, partition }) => ({ id, partition }));
const project = path.resolve(__dirname, '..');
const resultsDirectory = path.join(project, 'test-results');
const report = { checks: [], passed: false };
let profile;
let application;

// Check all live pages, including any detached from the window but never closed.
async function checkPages(expected) {
  const live = await application.evaluate(async ({ session, webContents }, { accounts, count }) => {
    const ids = new Map(accounts.map(({ id, partition }) => [session.fromPartition(partition), id]));
    const collect = () => webContents.getAllWebContents().map(contents => ids.get(contents.session)).filter(Boolean);
    // webContents.close() can finish just after the app's IPC reply.
    for (let attempt = 0; attempt < 50 && collect().length !== count; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return collect();
  }, { accounts: ACCOUNTS.map(({ id, partition }) => ({ id, partition })), count: expected.length });
  assert.deepEqual(live.sort(), expected.map(a => a.id).sort());
}

async function launch() {
  application = await electron.launch({
    executablePath: require('electron'), args: [path.join(__dirname, 'fixtures', 'persistence-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }, timeout: 30000
  });
  application.process().stderr.on('data', (chunk) => {
    report.runtimeLog = `${report.runtimeLog || ''}${String(chunk)}`.slice(-12000);
  });
  await application.firstWindow();
  let page;
  for (let attempt = 0; attempt < 100; attempt++) {
    page = application.windows().find((candidate) => candidate.url().endsWith('/index.html'));
    if (page) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(page, 'The app shell opened');
  await page.waitForFunction(() => !!window.duo?.getState);
  await checkPages(SITES.filter(a => !a.lazy));
  // Open the on-demand pages before writing or checking their isolated sessions.
  await page.evaluate(async () => {
    const { accounts, activeId } = await window.duo.getState();
    for (const account of accounts) if (account.lazy) await window.duo.switchAccount(account.id);
    await window.duo.switchAccount(activeId);
  });
  await waitForApp(page, async (count) => {
    const state = await window.duo.getState();
    const sites = state.accounts.filter((account) => !account.external && !account.docked);
    return sites.length === count && sites.every((account) => account.ready);
  }, PARTITIONS.length, { polling: 50 });
  await checkPages(SITES);
  return page;
}

async function writeCredentials(generation) {
  await application.evaluate(async ({ session, webContents }, { generation, partitions }) => {
    for (const { id, partition } of partitions) {
      const ses = session.fromPartition(partition);
      const contents = webContents.getAllWebContents().find((candidate) => candidate.session === ses);
      const value = `${id}-${generation}`;
      await contents.executeJavaScript(`(async () => {
        const value = ${JSON.stringify(value)};
        document.cookie = 'duo_persistence=' + value + '; Max-Age=3600; Path=/; Secure; SameSite=Lax';
        localStorage.setItem('duo_persistence', value);
        await new Promise((resolve, reject) => {
          const request = indexedDB.open('duo_persistence', 1);
          request.onupgradeneeded = () => request.result.createObjectStore('account');
          request.onerror = () => reject(request.error.message);
          request.onsuccess = () => {
            const db = request.result;
            const transaction = db.transaction('account', 'readwrite');
            transaction.objectStore('account').put(value, 'credential');
            transaction.oncomplete = () => { db.close(); resolve(); };
            transaction.onerror = () => reject(transaction.error.message);
          };
        });
      })()`);
      const cookie = (await ses.cookies.get({ name: 'duo_persistence' }))[0];
      assertCookie(cookie?.value, value);
    }
    function assertCookie(actual, expected) { if (actual !== expected) throw new Error('Fixture cookie was not set'); }
  }, { generation, partitions: PARTITIONS });
}

async function verifyCredentials(generation) {
  const credentials = await application.evaluate(async ({ session, webContents }, partitions) => {
    return Promise.all(partitions.map(async ({ id, partition }) => {
      const ses = session.fromPartition(partition);
      const contents = webContents.getAllWebContents().find((candidate) => candidate.session === ses);
      const storage = await contents.executeJavaScript(`(async () => {
        const indexed = await new Promise((resolve, reject) => {
          const request = indexedDB.open('duo_persistence', 1);
          request.onerror = () => reject(request.error.message);
          request.onsuccess = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('account')) { db.close(); resolve(null); return; }
            const read = db.transaction('account').objectStore('account').get('credential');
            read.onsuccess = () => { db.close(); resolve(read.result); };
            read.onerror = () => reject(read.error.message);
          };
        });
        return { local: localStorage.getItem('duo_persistence'), indexed };
      })()`);
      return { id, path: ses.storagePath, persisted: await contents.executeJavaScript('navigator.storage.persisted()'), cookie: (await ses.cookies.get({ name: 'duo_persistence' }))[0]?.value, ...storage };
    }));
  }, PARTITIONS);
  assert.equal(credentials.length, PARTITIONS.length);
  for (const entry of credentials) {
    const value = `${entry.id}-${generation}`;
    assert.equal(entry.cookie, value, `${entry.id} cookie must survive ${generation}`);
    assert.equal(entry.local, value, `${entry.id} local storage must survive ${generation}`);
    assert.equal(entry.indexed, value, `${entry.id} IndexedDB must survive ${generation}`);
    assert.equal(entry.persisted, true, `${entry.id} persistent storage must survive ${generation}`);
    assert.ok(entry.path.startsWith(profile + path.sep), 'Only the temporary profile is accessed');
  }
}

async function forceStop() {
  const launched = application;
  const child = launched.process();
  assert.ok(Number.isInteger(child.pid) && child.pid > 0);
  assert.ok(profile && path.dirname(profile) === os.tmpdir() && path.basename(profile).startsWith('relay-persistence-'));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  // Kill only this test's process tree, including its network process, without app.quit().
  if (process.platform === 'win32') await runFile('taskkill', ['/PID', String(child.pid), '/T', '/F']);
  else child.kill('SIGKILL');
  await exited;
  await launched.close().catch(() => {});
  application = null;
  if (process.platform === 'win32') {
    // taskkill can return before Windows releases Chromium's storage locks.
    // IndexedDB can still be locked after QuotaManager is free. Wait for
    // exclusive read access to storage and cookies without modifying either.
    await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $files = Get-ChildItem -LiteralPath $env:DUO_TEST_USER_DATA -File -Recurse |
        Where-Object { $_.Name -in 'QuotaManager', 'LOCK', 'Cookies', 'Local State' }
      $deadline = [DateTime]::UtcNow.AddSeconds(30)
      foreach ($file in $files) {
        while ($true) {
          try {
            [IO.File]::Open($file.FullName, 'Open', 'Read', 'None').Dispose()
            break
          } catch [IO.IOException] {
            if ([DateTime]::UtcNow -ge $deadline) { throw }
            Start-Sleep -Milliseconds 250
          }
        }
      }
    `], { windowsHide: true, env: { ...process.env, DUO_TEST_USER_DATA: profile } });
  }
}

async function check(label, callback) {
  await callback();
  report.checks.push(label);
  console.log(`PASS ${label}`);
}

(async () => {
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-persistence-'));
  await launch();

  await check('the browser grants real persistent storage to every profile', async () => {
    const permissions = await application.evaluate(async ({ session, webContents }, partitions) => {
      return Promise.all(partitions.map(async ({ id, partition }) => {
        const ses = session.fromPartition(partition);
        const contents = webContents.getAllWebContents().find((candidate) => candidate.session === ses);
        const storage = await contents.executeJavaScript(`(async () => ({
          granted: await navigator.storage.persist(),
          persisted: await navigator.storage.persisted()
        }))()`);
        return { id, ...storage };
      }));
    }, PARTITIONS);
    report.storagePermissions = permissions;
    for (const entry of permissions) {
      assert.equal(entry.granted, true, `${entry.id}: navigator.storage.persist() must succeed`);
      assert.equal(entry.persisted, true, `${entry.id}: navigator.storage.persisted() must be true`);
    }
  });

  await check('credentials survive an abrupt process-tree termination without test-side flushes', async () => {
    await writeCredentials('abrupt');
    // Give the production automatic-save debounce time to run; never call flushStore here.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await forceStop();
    await launch();
    await verifyCredentials('abrupt');
  });

  await check('credentials survive the Windows shutdown notification followed by forced termination', async () => {
    await writeCredentials('shutdown');
    await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.emit('query-session-end', { reasons: ['shutdown'], preventDefault() { throw new Error('The app must not block Windows shutdown'); } });
      window.emit('session-end', { reasons: ['shutdown'] });
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    await forceStop();
    await launch();
    await verifyCredentials('shutdown');
  });

  // Run after forced exits so taskkill cannot race the two retiring renderers.
  await check('removing apps from Default closes their pages and restoring them keeps their credentials', async () => {
    const page = application.windows().find(w => w.url().endsWith('/index.html'));
    await writeCredentials('restored');
    await page.evaluate(async () => {
      await window.duo.setOnBar('linkedin', false);
      await window.duo.setOnBar('amazon', false);
    });
    await checkPages(SITES.filter(a => !['linkedin', 'amazon'].includes(a.id)));
    await page.evaluate(async () => {
      await window.duo.setOnBar('linkedin', true);
      await window.duo.setOnBar('amazon', true);
    });
    await checkPages(SITES.filter(a => a.id !== 'amazon'));
    await page.evaluate(async () => {
      const { activeId } = await window.duo.getState();
      await window.duo.switchAccount('amazon');
      await window.duo.switchAccount(activeId);
    });
    await waitForApp(page, async () => (await window.duo.getState()).accounts.every(a => a.external || a.docked || a.ready), null, { polling: 50 });
    await checkPages(SITES);
    await verifyCredentials('restored');
  });

  await check('an immediate normal close saves new credentials without test-side flushes', async () => {
    await writeCredentials('close');
    await application.close();
    application = null;
    await launch();
    await verifyCredentials('close');
  });

  report.passed = true;
})().catch((error) => {
  report.failure = error.stack;
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  if (application) await application.close().catch(() => {});
  if (/UnhandledPromiseRejection|Error processing handler/.test(report.runtimeLog || '')) {
    report.passed = false;
    report.failure ||= 'Unhandled main-process error';
    process.exitCode = 1;
  }
  await fs.mkdir(resultsDirectory, { recursive: true });
  await fs.writeFile(path.join(resultsDirectory, 'persistence-report.json'), JSON.stringify(report, null, 2));
  if (profile && path.dirname(profile) === os.tmpdir() && path.basename(profile).startsWith('relay-persistence-')) {
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  }
});
