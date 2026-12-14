'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { constants } = require('node:fs');
const { resolveLauncher } = require('../src/ai-launcher.cjs');

// No real assistant, filesystem or user configuration needed on either OS.
function fixture(platform, env, home, files) {
  const lookedUp = [];
  const options = {
    platform, env, home,
    files: {
      statSync(file) {
        lookedUp.push(file);
        if (files.includes(file)) return { isFile: () => true };
      },
      accessSync(file, mode) {
        if (mode === constants.X_OK && file.endsWith('.js')) throw Error('Not executable');
      }
    }
  };
  return { resolve: client => resolveLauncher(client, options), lookedUp };
}

const home = 'C:\\Users\\A & B';
const node = 'C:\\Program Files\\nodejs\\node.exe';
const npm = home + '\\AppData\\Roaming\\npm';

test('Windows npm installs use the real Claude executable and Codex script, never the shims', () => {
  const claude = npm + '\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
  const codex = npm + '\\node_modules\\@openai\\codex\\bin\\codex.js';
  const { resolve } = fixture('win32', { ProgramFiles: 'C:\\Program Files' }, home,
    [node, npm + '\\claude.ps1', npm + '\\codex.cmd', claude, codex]);
  assert.deepEqual(resolve('claude'), { file: claude, prefix: [], node });
  assert.deepEqual(resolve('codex'), { file: node, prefix: [codex], node });
});

test('Windows respects PATH order for native and older npm installations', () => {
  const script = 'D:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js';
  const exe = 'D:\\bin\\codex.exe';
  const env = { Path: 'D:\\npm;D:\\bin;C:\\Program Files\\nodejs' };
  const { resolve } = fixture('win32', env, home, [node, script, exe, 'D:\\bin\\claude.exe']);
  assert.deepEqual(resolve('claude'), { file: node, prefix: [script], node });
  assert.deepEqual(resolve('codex'), { file: exe, prefix: [], node });
});

test('no current directory, drive-relative, network or shell-only launchers', () => {
  const env = { PATH: ';.;tools;D:tools;\\tools;\\\\host\\share;C:\\Program Files\\nodejs' };
  const { resolve, lookedUp } = fixture('win32', env, home, [node, npm + '\\claude.cmd', npm + '\\claude.ps1']);
  assert.deepEqual(resolve('claude'), { error: 'missing-cli' });
  assert.ok(lookedUp.every(file => file.startsWith('C:\\')));
  assert.throws(() => resolve('../other'), TypeError);
  assert.throws(() => resolve('desktop'), TypeError);
});

test('Finder can use Homebrew and user-installed executables without a shell PATH', () => {
  const node = '/opt/homebrew/bin/node';
  const file = '/Users/alex/.local/bin/claude';
  const { resolve } = fixture('darwin', { PATH: '/usr/bin:/bin' }, '/Users/alex', [node, file]);
  assert.deepEqual(resolve('claude'), { file, prefix: [], node });
});

test('POSIX requires Node even for a native client and skips relative PATH entries', () => {
  const file = '/opt/bin/codex';
  const files = [file, 'node', 'relative/node'];
  const { resolve } = fixture('linux', { PATH: '::.:relative:/opt/bin' }, '/home/alex', files);
  assert.deepEqual(resolve('codex'), { error: 'missing-node' });
  files.push('/usr/bin/node');
  assert.deepEqual(resolve('codex'), { file, prefix: [], node: '/usr/bin/node' });
});
