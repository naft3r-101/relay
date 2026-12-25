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
    history: 'M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.4M3.5 4v4.4h4.4M12 7.5V12l3.2 2',
    reset: 'M10 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5m6-12 5 5-5 5m5-5H9',
    'sign-in': 'M14 6h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5M10 8l5 5-5 5m5-5H3',
    replace: 'M8 7h13m-4-4 4 4-4 4M16 17H3m4 4-4-4 4-4',
    help: 'M10 13a5 5 0 0 0 7 .1l3-3A5 5 0 0 0 13 3l-2 2m3 6a5 5 0 0 0-7-.1l-3 3A5 5 0 0 0 11 21l2-2',
    media: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 1 1-6 0ZM5 11v1a7 7 0 1 0 14 0v-1m-7 8v3m-3 0h6',
    video: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm12 4 6-4v12l-6-4',
    share: 'M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm4 17h8m-4-5v5'
  };
  const labels = { sleep: 'Memory saver', reset: 'Account settings', history: 'Browser history', send: 'AI message', 'sign-in': 'Signing in', replace: 'AI connection', help: 'Linking help', media: 'App permissions', share: 'Screen sharing' };
  let currentId, answering;

  // The screen-share picker: windows or screens as preview cards, one chosen, then Share.
  const share = (() => {
    const panel = byId('share');
    const list = document.getElementById('share-list');
    const tabs = [...panel.querySelectorAll('[role="tab"]')];
    const empty = panel.querySelector('.share-empty');
    const sound = byId('sound');
    let options = [], screens = false, chosen = null, typed = '', typedAt = 0;
    const cards = () => [...list.children];

    function choose(id, focus) {
      chosen = id;
      for (const card of cards()) {
        const on = card.dataset.id === id;
        card.setAttribute('aria-selected', String(on));
        card.tabIndex = on ? 0 : -1;
        if (on && focus) card.focus();
      }
      list.tabIndex = chosen ? -1 : 0;
      accept.disabled = !chosen;
    }
    function card(id) {
      const element = document.createElement('div');
      element.className = 'share-card';
      element.setAttribute('role', 'option');
      element.dataset.id = id;
      element.tabIndex = -1;
      element.innerHTML = '<div class="share-preview"><img alt=""></div><div class="share-name"><img class="share-icon" alt=""><span></span></div>';
      element.onclick = () => choose(id, true);
      element.ondblclick = () => submit();
      return element;
    }
    function fill(element, option) {
      const [preview, icon] = element.querySelectorAll('img');
      for (const [image, src] of [[preview, option.preview], [icon, option.icon]]) {
        image.hidden = !src;
        if (src && image.getAttribute('src') !== src) image.src = src;
      }
      element.querySelector('span').textContent = option.name;
      element.title = option.name;
      element.setAttribute('aria-label', option.name);
    }
    function draw() {
      for (const tab of tabs) {
        const on = (tab.dataset.screen === 'true') === screens;
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
      }
      const shown = options.filter(option => option.screen === screens);
      const existing = new Map(cards().map(element => [element.dataset.id, element]));
      // Keep the cards in place (and the focus on them) as the previews refresh.
      let at = list.firstElementChild;
      for (const option of shown) {
        const element = existing.get(option.id) || card(option.id);
        fill(element, option);
        if (element === at) at = at.nextElementSibling;
        else list.insertBefore(element, at);
      }
      while (at) { const next = at.nextElementSibling; at.remove(); at = next; }
      empty.hidden = shown.length > 0;
      choose(shown.some(option => option.id === chosen) ? chosen : null, false);
    }
    function show(nextScreens, focus) {
      screens = nextScreens;
      draw();
      if (focus) tabs.find(tab => tab.getAttribute('aria-selected') === 'true').focus();
    }
    function submit() {
      if (chosen) void answer({ choice: chosen, sound: sound.getAttribute('aria-checked') === 'true' });
    }
    for (const tab of tabs) tab.onclick = () => show(tab.dataset.screen === 'true', true);
    panel.querySelector('[role="tablist"]').onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      show(event.key === 'Home' ? false : event.key === 'End' ? true : !screens, true);
    };
    list.onkeydown = event => {
      const all = cards();
      if (!all.length) return;
      const at = all.findIndex(element => element.dataset.id === chosen);
      const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length;
      const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns };
      let next;
      if (event.key in moves) next = at < 0 ? 0 : Math.min(all.length - 1, Math.max(0, at + moves[event.key]));
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = all.length - 1;
      else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (event.key === 'Enter') submit();
        else if (at < 0) choose(all[0].dataset.id, true);
        return;
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // Type the start of a name to jump to it.
        typed = (Date.now() - typedAt < 700 ? typed : '') + event.key.toLowerCase();
        typedAt = Date.now();
        next = all.findIndex(element => element.title.toLowerCase().startsWith(typed));
        if (next < 0) return;
      } else return;
      event.preventDefault();
      choose(all[next].dataset.id, true);
    };
    sound.onclick = () => sound.setAttribute('aria-checked', String(sound.getAttribute('aria-checked') !== 'true'));

    return {
      open(prompt) {
        options = prompt.options;
        chosen = null;
        sound.setAttribute('aria-checked', 'false');
        sound.hidden = !prompt.sound;
        show(!options.some(option => !option.screen), false);
      },
      update(prompt) { options = prompt.options; draw(); },
      close() { options = []; chosen = null; list.replaceChildren(); sound.hidden = true; },
      submit,
      focus() { (list.querySelector('[aria-selected="true"]') || list).focus({ preventScroll: true }); }
    };
  })();

  function helpTopics(shared) {
    const chrome = apple ? 'Gmail, YouTube and Fandango open in separate Chrome windows using your Chrome sign-in.'
      : shared ? 'Gmail, YouTube, Fandango and Reddit use a separate Chrome profile for each person. Sign in the first time you open them.'
        : 'Gmail, YouTube and Fandango use your Chrome sign-in inside Relay. Reddit runs in a Chrome of Relay’s own: sign in there once, with Google if you like.';
    const topics = [
      ['WhatsApp and WhatsApp Business', 'Choose Personal in Relay. On your phone, open WhatsApp → Settings (or ⋮) → Linked devices → Link a device. Scan the QR code on your computer. For Business, repeat with WhatsApp Business.'],
      ['Messenger, Instagram and LinkedIn', 'Use your Facebook or Instagram account for Messenger and Instagram. Sign in to LinkedIn with your LinkedIn email and password.'],
      ['Telegram and Discord', 'For Telegram, open Settings → Devices → Add Device on your phone and scan the QR code. For Discord, sign in with email and password or scan the QR code with the Discord app.'],
      ['Mail, video and the web', chrome + ' Sign in to Yahoo Mail and Outlook with your email and password. ' + (apple ? 'Twitch, Kick and Reddit' : 'Twitch and Kick') + ' work without signing in. Amazon Shopping has its own login. Browser opens any website: type an address or a search in the field at the bottom (' + (apple ? '⌘L' : 'Ctrl+L') + '). It reopens on the last page, and its clock button (' + (apple ? '⌘Y' : 'Ctrl+H') + ') shows your history. In Browser, Amazon, ' + (apple ? 'Reddit, ' : 'YouTube, Fandango, ') + 'Messenger, Instagram, LinkedIn, Twitch and Kick, use the arrows at the bottom to go back or forward.'],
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
  accept.onclick = () => box.dataset.kind === 'share' ? share.submit() : answer(true);

  return prompt => {
    if (currentId === prompt?.id) {
      if (prompt?.kind === 'share') share.update(prompt);
      return;
    }
    currentId = prompt?.id;
    answering = false;
    if (box.open) box.close();
    byId('detail').textContent = '';
    byId('title').textContent = '';
    byId('server').querySelector('code').textContent = '';
    byId('help').replaceChildren();
    share.close();
    accept.disabled = false;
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
    byId('server').hidden = kind !== 'replace';
    if (kind === 'replace') byId('server').querySelector('code').textContent = prompt.previous;
    byId('help').hidden = kind !== 'help';
    if (kind === 'help') byId('help').replaceChildren(...helpTopics(prompt.shared));
    byId('share').hidden = kind !== 'share';
    if (kind === 'share') share.open(prompt);
    const icon = accept.querySelector('svg');
    icon.toggleAttribute('hidden', !update && kind !== 'send');
    icon.querySelector('path').setAttribute('d', symbols[kind]);
    accept.querySelector('span').textContent = prompt.accept;
    cancel.textContent = prompt.cancel || 'Cancel';
    cancel.hidden = kind === 'help';
    box.showModal();
    if (kind === 'share') share.focus();
    else (cancel.hidden ? accept : cancel).focus({ preventScroll: true });
    box.querySelector('.dialog-body').scrollTop = 0;
  };
})();
