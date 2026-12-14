'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Called only on Connect. Never let a shell interpret a copied command, a
// profile argument or a Windows npm shim (.cmd or .ps1).
function resolveLauncher(client, options = {}) {
  if (client !== 'claude' && client !== 'codex') throw new TypeError('Unknown AI client');
  const { platform = process.platform, env = process.env, home = os.homedir(), files = fs } = options;
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const dirs = (env.PATH || env.Path || '').split(paths.delimiter);
  dirs.push(paths.join(home, '.local', 'bin'));
  if (windows) {
    dirs.push(paths.join(env.APPDATA || paths.join(home, 'AppData', 'Roaming'), 'npm'));
    if (env.ProgramFiles) dirs.push(paths.join(env.ProgramFiles, 'nodejs'));
  } else {
    // Apps launched from Finder don't normally inherit a shell's PATH.
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  }
  // A Windows path like \tools depends on the current drive. Skip it,
  // empty/relative entries (including '.') and network paths.
  const search = new Set(dirs.filter(dir => windows ? /^[a-z]:[\\/]/i.test(dir) : paths.isAbsolute(dir)));
  function available(file, mode = fs.constants.X_OK) {
    try {
      if (!files.statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
      files.accessSync(file, mode);
      return true;
    } catch { return false; }
  }

  const binary = name => windows ? name + '.exe' : name;
  const node = [...search].map(dir => paths.join(dir, binary('node'))).find(file => available(file));
  if (!node) return { error: 'missing-node' };
  for (const dir of search) {
    const file = paths.join(dir, binary(client));
    if (available(file)) return { file, prefix: [], node };
    if (!windows) continue;
    const npm = paths.join(dir, 'node_modules');
    if (client === 'claude') {
      const exe = paths.join(npm, '@anthropic-ai/claude-code/bin/claude.exe');
      if (available(exe)) return { file: exe, prefix: [], node };
    }
    const script = paths.join(npm, client === 'claude' ? '@anthropic-ai/claude-code/cli.js' : '@openai/codex/bin/codex.js');
    if (available(script, fs.constants.R_OK)) return { file: node, prefix: [script], node };
  }
  return { error: 'missing-cli' };
}

module.exports = { resolveLauncher };
