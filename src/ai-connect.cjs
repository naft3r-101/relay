'use strict';

const { execFile, spawn } = require('node:child_process');
const { readFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual: same } = require('node:util');
const { resolveLauncher } = require('./ai-launcher.cjs');

// Run the installed client directly. Paths and profile IDs never pass through
// a shell. Keep client output (which may include credentials) out of the UI.
function clientOptions(node) {
  const env = { ...process.env };
  if (process.platform !== 'win32') env.PATH = path.dirname(node) + path.delimiter + (env.PATH || '');
  return { cwd: os.homedir(), env, windowsHide: true };
}

function run({ file, prefix, node }, args) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, [...prefix, 'mcp', ...args], {
      ...clientOptions(node), timeout: 15000, maxBuffer: 256 * 1024
    }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }));
      else resolve(stdout);
    });
    child.stdin?.end();
  });
}

// The installed CLI owns the browser flow, redirect and credentials. Relay
// sees only exit codes. A status check must never open a browser on its own.
async function authentication(client, { login = false, signal, resolve = resolveLauncher, start = spawn } = {}) {
  if (client !== 'claude' && client !== 'codex') return 'unknown';
  const launcher = resolve(client);
  if (launcher.error || signal?.aborted) return 'unknown';
  const { file, prefix, node } = launcher;
  const claude = client === 'claude';
  function invoke(args, timeout) {
    return new Promise(done => {
      const child = start(file, [...prefix, ...args], { ...clientOptions(node), stdio: 'ignore', timeout, signal });
      child.once('error', () => done(null));
      child.once('close', code => done(code));
    });
  }
  const status = () => invoke(claude ? ['auth', 'status'] : ['login', 'status'], 10000);
  const code = await status();
  if (code === 0) return 'signed-in';
  if (code !== 1 || signal?.aborted) return 'unknown';
  if (!login) return 'signed-out';
  const result = await invoke(claude ? ['auth', 'login'] : ['login'], 300000);
  return result === 0 && !signal?.aborted && await status() === 0 ? 'signed-in' : 'unknown';
}

// 'claude mcp get' starts the configured program, which might be unrelated.
// Inspect just the user entry. Leave all writes to Claude Code itself.
async function claudeEntry() {
  const file = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
  try {
    return JSON.parse(await readFile(file, 'utf8')).mcpServers?.relay;
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function codexEntry(exec) {
  try {
    const server = JSON.parse(await exec(['get', 'relay', '--json']));
    // Preserve disabled servers, tool limits, timeouts and custom settings.
    const { name, enabled, transport, ...options } = server;
    if (name !== 'relay' || enabled !== true || Object.values(options).some(value => value != null)) return null;
    return transport ?? null;
  } catch (error) {
    if (error.code === 1 && error.stderr?.trim() === "Error: No MCP server named 'relay' found.") return undefined;
    throw error;
  }
}

function plainRelay(entry, script) {
  if (entry?.type !== 'stdio' || !Array.isArray(entry.args)) return false;
  const { type, command, args, env, env_vars, cwd, ...other } = entry;
  if (Object.keys(other).length || Object.keys(env || {}).length || env_vars?.length || cwd) return false;
  if (command !== 'node' && !(typeof command === 'string' && path.isAbsolute(command) && /^node(?:\.exe)?$/i.test(path.basename(command)))) return false;
  const [file, ...flags] = args;
  return typeof file === 'string' && path.isAbsolute(file) &&
    (file === script || /[\\/]relay[\\/](?:resources[\\/])?mcp[\\/]server\.mjs$/i.test(file)) &&
    flags.every(flag => flag === '--dev' || /^--profile=(owner|[a-f0-9-]{36})$/.test(flag));
}

async function connect(client, args, { current, confirm, resolve = resolveLauncher, execute = run, readClaude = claudeEntry }) {
  if (client !== 'claude' && client !== 'codex') return 'failed';
  const claude = client === 'claude';
  let launcher;
  try { launcher = resolve(client); } catch { return 'failed'; }
  if (launcher.error) return launcher.error;
  const exec = params => execute(launcher, params);
  const read = claude ? readClaude : () => codexEntry(exec);
  const add = (node, params) => exec(['add', ...(claude ? ['-s', 'user'] : []), 'relay', '--', node, ...params]);
  const matches = entry => plainRelay(entry, args[0]) && same(entry.args, args) &&
    (entry.command === launcher.node || entry.command === 'node');
  try {
    const old = await read();
    if (old !== undefined) {
      if (!plainRelay(old, args[0])) return 'conflict';
      if (matches(old)) return 'existing';
      if (!current() || !await confirm(old.args[0])) return 'cancelled';
      if (!same(old, await read())) return 'conflict';
    }
    if (!current()) return 'cancelled';
    // Codex replaces an entry on add. Claude requires a separate removal.
    const replacing = claude && old !== undefined;
    if (replacing) await exec(['remove', '-s', 'user', 'relay']);
    try {
      if (current()) await add(launcher.node, args);
      if (matches(await read())) return 'saved';
    } catch { /* A timed-out add may still have written the entry. Check before restoring. */ }
    if (replacing) {
      const after = await read();
      if (matches(after)) return 'saved';
      if (after !== undefined) return 'conflict';
      try { await add(old.command, old.args); }
      catch { return 'restore-failed'; }
      return 'restored';
    }
  } catch { /* Report only the setup outcome, never raw client errors. */ }
  return 'failed';
}

module.exports = { connect, authentication };
