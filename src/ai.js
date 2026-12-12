'use strict';

const renderAI = (() => {
  const el = id => document.getElementById(id);
  const picker = el('ai-client');
  const clients = { desktop: 'ChatGPT desktop', codex: 'Codex CLI', claude: 'Claude Code' };
  picker.options = Object.entries(clients);
  picker.value = 'desktop';
  const indicator = el('ai-indicator');
  const modes = [...el('ai-modes').querySelectorAll('button')];
  const options = el('ai-options');
  const labels = { read: 'AI · Read only', full: 'AI · Full access' };
  const descriptions = {
    off: 'Assistants can’t access this profile. You can choose apps and set up a connection while access is off.',
    read: 'Assistants can read loaded tabs, including background tabs. They can’t open chats or send messages.',
    full: 'Assistants can read tabs and open chats, which may mark them read. Relay asks before each send.'
  };
  let setup;
  function commandRow(label, value, key) {
    const row = document.createElement('div');
    const caption = document.createElement('strong');
    caption.textContent = label;
    const code = document.createElement('code');
    code.textContent = code.title = value;
    const button = document.createElement('button');
    button.textContent = 'Copy';
    button.setAttribute('aria-label', 'Copy ' + label);
    button.addEventListener('click', async () => {
      try {
        button.textContent = await window.duo.copyAI(key) ? 'Copied' : 'Try again';
      } catch { button.textContent = 'Try again'; }
      setTimeout(() => { button.textContent = 'Copy'; }, 1800);
    });
    row.append(caption, code, button);
    return row;
  }

  function instructions() {
    const client = picker.value;
    const desktop = client === 'desktop';
    const shell = window.duo.platform === 'win32' ? 'PowerShell' : 'Terminal';
    el('ai-how').textContent = desktop
      ? 'In ChatGPT, open Settings → MCP servers → Add server. Choose STDIO, name it relay and enter node as the command. Add each argument separately.'
      : 'With ' + clients[client] + ' installed, run this command in ' + shell + ' and restart your assistant.';
    el('ai-commands').replaceChildren(...(desktop
      ? setup.args.map((arg, i) => commandRow('Argument ' + (i + 1), arg, 'arg' + i))
      : [commandRow('Command', setup[client], client)]));
    el('ai-note').textContent = desktop
      ? 'Save and restart the server. Requires Node.js and a desktop client with local MCP support.'
      : 'Requires Node.js. For an existing Relay connection, update its arguments instead of adding it twice.';
  }
  picker.addEventListener('change', instructions);
  modes.forEach(button => button.addEventListener('click', () => run(() => window.duo.setAI('mode', button.dataset.mode))));
  options.addEventListener('change', ({ target }) => run(() => target.value === 'all'
    ? window.duo.setAI('all', target.checked) : window.duo.setAI('app', target.value)));

  return ({ ai }) => {
    indicator.hidden = ai.mode === 'off';
    indicator.querySelector('span').textContent = ai.status === 'failed' ? 'AI · Unavailable' : labels[ai.mode] || '';
    if (!ai.setup) return;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === ai.mode));
    el('ai-description').textContent = ai.status === 'failed'
      ? 'Relay couldn’t start AI access. Select the access level again to retry.' : descriptions[ai.mode];
    el('ai-count').textContent = ai.apps.length + ' of ' + ai.available.length;
    if (!options.childElementCount) {
      for (const app of [{ id: 'all', title: 'Select all' }, ...ai.available]) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = app.id;
        label.append(input, app.title);
        options.append(label);
      }
    }
    for (const input of options.querySelectorAll('input')) {
      input.checked = input.value === 'all' ? ai.apps.length === ai.available.length : ai.apps.includes(input.value);
      input.indeterminate = input.value === 'all' && ai.apps.length > 0 && !input.checked;
    }
    if (JSON.stringify(setup) !== JSON.stringify(ai.setup)) {
      setup = ai.setup;
      instructions();
    }
  };
})();
