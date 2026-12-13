'use strict';

const renderPrompt = (() => {
  const byId = id => document.getElementById('dialog-' + id);
  const box = document.getElementById('relay-dialog');
  const cancel = byId('cancel');
  const accept = byId('accept');
  const apple = window.duo.platform === 'darwin';
  const symbols = {
    sleep: 'M20.5 14a9 9 0 0 1-10.6-10.6A9 9 0 1 0 20.5 14Z',
    update: 'M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
    restart: 'M3 5v6h6M3.5 11a8.5 8.5 0 1 1 1 6',
    send: 'M21 3 3 10l8 3 3 8 7-18Zm0 0L11 13',
    reset: 'M10 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5m6-12 5 5-5 5m5-5H9',
    help: 'M10 13a5 5 0 0 0 7 .1l3-3A5 5 0 0 0 13 3l-2 2m3 6a5 5 0 0 0-7-.1l-3 3A5 5 0 0 0 11 21l2-2',
    media: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 1 1-6 0ZM5 11v1a7 7 0 1 0 14 0v-1m-7 8v3m-3 0h6',
    video: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm12 4 6-4v12l-6-4'
  };
  const labels = { sleep: 'Memory saver', reset: 'Account settings', send: 'AI message', help: 'Linking help', media: 'App permissions' };
  let currentId, answering;

  function helpTopics(shared) {
    const chrome = apple ? 'Gmail and YouTube open in separate Chrome windows using your Chrome sign-in.'
      : shared ? 'Gmail and YouTube use a separate Chrome profile for each person. Sign in the first time you open them.'
        : 'Gmail and YouTube use your Chrome sign-in inside Relay.';
    const topics = [
      ['WhatsApp and WhatsApp Business', 'Choose Personal in Relay. On your phone, open WhatsApp → Settings (or ⋮) → Linked devices → Link a device. Scan the QR code on your computer. For Business, repeat with WhatsApp Business.'],
      ['Messenger, Instagram and LinkedIn', 'Use your Facebook or Instagram account for Messenger and Instagram. Sign in to LinkedIn with your LinkedIn email and password.'],
      ['Telegram and Discord', 'For Telegram, open Settings → Devices → Add Device on your phone and scan the QR code. For Discord, sign in with email and password or scan the QR code with the Discord app.'],
      ['Mail, video and shopping', chrome + ' Sign in to Yahoo Mail and Outlook with your email and password. Twitch and Kick work without signing in. Amazon Shopping has its own login. Use the arrows at the bottom to go back or forward.'],
      ['Shortcuts and closing Relay', (apple ? 'Close the window to keep Relay in the Dock. Press ⌘Q to quit.' : 'Close the window to keep Relay in the tray. To quit, right-click the tray icon and choose Quit.') +
        ' Locking closes tabs and pauses notifications. Drag tabs to reorder them. Use ' + (apple ? '⌘1 to ⌘9' : 'Ctrl+1 to Ctrl+9') + ' to choose a tab, Ctrl+Tab to switch, and ' + (apple ? '⌘R' : 'Ctrl+R') + ' to reload.']
    ];
    const rows = topics.map(([title, text], i) => {
      const row = document.createElement('details');
      row.name = 'linking';
      row.open = i === 0;
      row.append(Object.assign(document.createElement('summary'), { textContent: title }),
        Object.assign(document.createElement('p'), { textContent: text }));
      return row;
    });
    rows.push(Object.assign(document.createElement('p'), {
      textContent: 'Relay is an independent app. Features such as desktop calling depend on each website.'
    }));
    return rows;
  }

  async function answer(accepted) {
    if (!currentId || answering) return;
    const id = currentId;
    answering = true;
    try { await window.duo.answerPrompt(id, accepted); }
    finally { if (currentId === id) answering = false; }
  }
  box.oncancel = event => { event.preventDefault(); void answer(false); };
  byId('close').onclick = cancel.onclick = () => answer(false);
  accept.onclick = () => answer(true);

  return prompt => {
    if (currentId === prompt?.id) return;
    currentId = prompt?.id;
    answering = false;
    if (box.open) box.close();
    byId('detail').textContent = '';
    byId('title').textContent = '';
    byId('help').replaceChildren();
    if (!prompt) return;
    const { kind, title, detail } = prompt;
    const update = kind === 'update' || kind === 'restart';
    box.dataset.kind = kind;
    box.querySelector('.flight').hidden = !update;
    box.querySelector('.dialog-context').hidden = update;
    byId('symbol').setAttribute('d', symbols[prompt.video ? 'video' : kind]);
    byId('label').textContent = labels[kind] || '';
    byId('title').textContent = title;
    byId('detail').textContent = detail;
    box.querySelector('.dialog-info').hidden = kind !== 'update';
    byId('size').textContent = kind === 'update' ? prompt.size + ' MB' : '';
    byId('help').hidden = kind !== 'help';
    if (kind === 'help') byId('help').replaceChildren(...helpTopics(prompt.shared));
    const icon = accept.querySelector('svg');
    icon.toggleAttribute('hidden', !update && kind !== 'send');
    icon.querySelector('path').setAttribute('d', symbols[kind]);
    accept.querySelector('span').textContent = prompt.accept;
    cancel.textContent = prompt.cancel || 'Cancel';
    cancel.hidden = kind === 'help';
    box.showModal();
    (cancel.hidden ? accept : cancel).focus({ preventScroll: true });
    box.querySelector('.dialog-body').scrollTop = 0;
  };
})();
