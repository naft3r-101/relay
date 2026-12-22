'use strict';

const { ACCOUNTS } = require('./policy.cjs');

// Only tabs that have a corresponding tool in mcp/server.mjs can be exposed.
const supported = ['personal', 'business', 'messenger', 'instagram', 'linkedin', 'telegram', 'discord', 'twitch', 'kick', 'reddit', 'yahoo', 'outlook', 'amazon', 'browser'];
const apps = ACCOUNTS.filter(a => supported.includes(a.id) && !a.external && (!a.docked || a.driven))
  .map(({ id, title }) => ({ id, title }));
const ids = apps.map(a => a.id);
const modes = ['off', 'read', 'full'];

function preferences(settings, profile) {
  const saved = settings.aiAccess;
  if (saved?.profile === profile && modes.includes(saved.mode) && Array.isArray(saved.apps)) {
    return { profile, mode: saved.mode, apps: ids.filter(id => saved.apps.includes(id)) };
  }
  // Before AI Access the bridge defaulted to on for existing unprotected installs.
  // A new install, corrupt entry or change of PIN context must never inherit access.
  const legacy = !profile && !Object.hasOwn(settings, 'aiAccess') &&
    (settings.claudeAccess === true || (settings.claudeAccess === undefined && !!settings.workspaces?.work));
  return { profile, mode: legacy ? 'full' : 'off', apps: [...ids] };
}

function change(access, field, value) {
  if (field === 'mode' && modes.includes(value)) return { ...access, mode: value };
  if (field === 'app' && ids.includes(value)) {
    return { ...access, apps: ids.filter(id => access.apps.includes(id) !== (id === value)) };
  }
  if (field === 'all' && typeof value === 'boolean') return { ...access, apps: value ? [...ids] : [] };
  throw new Error('Invalid AI access option');
}

function allows(access, id, action) {
  return (access.mode === 'full' || (access.mode === 'read' && action === 'read')) &&
    ids.includes(id) && access.apps.includes(id);
}

function setup(script, profile, dev, windows) {
  const args = [script];
  if (dev) args.push('--dev');
  if (profile) args.push('--profile=' + profile);
  const quote = s => "'" + s.replaceAll("'", windows ? "''" : "'\\''") + "'";
  const command = 'relay -- node ' + args.map(quote).join(' ');
  // npm installs .ps1 alongside .cmd. Restricted PowerShell blocks the script,
  // so ask for an application (also works with a standalone .exe).
  const launcher = name => windows ? '& (Get-Command ' + name + ' -CommandType Application)[0]' : name;
  return { args, codex: launcher('codex') + ' mcp add ' + command, claude: launcher('claude') + ' mcp add -s user ' + command };
}

module.exports = { apps, preferences, change, allows, setup };
