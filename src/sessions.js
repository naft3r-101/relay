'use strict';

const renderSessions = (() => {
  const el = id => document.getElementById(id);
  const form = el('profile-form');
  const message = el('profile-error');
  const toolbar = el('toolbar-lock');
  const recovery = el('recovery-code');
  let current, profiles, action, hasRecovery, visible = false, signature;
  const delays = [
    ['30', '30 seconds'], ['60', '1 minute'], ['120', '2 minutes'], ['300', '5 minutes'],
    ['600', '10 minutes'], ['900', '15 minutes'], ['1800', '30 minutes'], ['0', 'Never']
  ];
  el('idle-seconds').options = el('setup-idle-seconds').options = delays;
  for (const input of form.querySelectorAll('input[type=password]')) {
    input.addEventListener('input', () => {
      if (/\D/.test(input.value)) input.value = input.value.replace(/\D/g, '');
      if (input.value.length !== 4 || input.maxLength !== 4 || el('new-pin-fields').hidden) return;
      if (input.id === 'current-pin') el('new-pin').focus();
      if (input.id === 'new-pin') el('confirm-pin').focus();
    });
  }

  // Only the current PIN is needed for these actions. Keep it in this document
  // until the person confirms, and never put it in published dialog state.
  const dialog = el('pin-dialog');
  const verify = el('verify-pin');
  const approve = el('pin-submit');
  const feedback = el('pin-feedback');
  const dots = dialog.querySelectorAll('.pin-dots i');
  const scene = el('relay-dialog').querySelector('.flight').cloneNode(true);
  scene.hidden = false;
  dialog.prepend(scene);
  let confirmation;

  function drawPin() {
    dots.forEach((dot, i) => dot.classList.toggle('filled', i < verify.value.length));
    approve.disabled = verify.disabled || verify.value.length < 4;
    feedback.textContent = '';
  }
  function closeConfirmation() {
    confirmation = null;
    verify.value = '';
    verify.disabled = el('pin-dismiss').disabled = el('pin-cancel').disabled = false;
    drawPin();
    if (dialog.open) dialog.close();
  }
  function confirmPin(kind) {
    if (!current || dialog.open) return;
    const removing = kind === 'disable';
    confirmation = { kind };
    dialog.dataset.kind = removing ? 'reset' : 'recovery';
    el('pin-title').textContent = removing ? 'Turn off PIN?' : hasRecovery ? 'Replace recovery code?' : 'Create a recovery code';
    el('pin-detail-text').textContent = removing
      ? 'Anyone who opens Relay will be able to use your apps. Relay will no longer lock automatically.'
      : hasRecovery ? 'Your old code will stop working as soon as you create a new one.'
        : 'Use this one-time code to reset your PIN if you forget it. You’ll only see the code once.';
    approve.textContent = removing ? 'Turn off PIN' : hasRecovery ? 'Replace code' : 'Create code';
    verify.maxLength = current.legacy ? 8 : 4;
    drawPin();
    dialog.showModal();
    verify.focus({ preventScroll: true });
  }
  dialog.oncancel = event => {
    event.preventDefault();
    if (!verify.disabled) closeConfirmation();
  };
  el('pin-dismiss').onclick = el('pin-cancel').onclick = closeConfirmation;
  dialog.onkeydown = event => {
    if (!event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing &&
        (/^[0-9]$/.test(event.key) || event.key === 'Backspace')) verify.focus({ preventScroll: true });
  };
  verify.oninput = () => {
    verify.value = verify.value.replace(/\D/g, '');
    drawPin();
  };
  el('pin-actions').onsubmit = async event => {
    event.preventDefault();
    if (!confirmation || approve.disabled) return;
    const pending = confirmation;
    approve.disabled = verify.disabled = el('pin-dismiss').disabled = el('pin-cancel').disabled = true;
    let result;
    try { result = await window.duo.profile(pending.kind, { pin: verify.value }); }
    catch { result = 'Could not verify your PIN. Try again.'; }
    if (pending !== confirmation) return;
    if (typeof result === 'string') {
      verify.disabled = el('pin-dismiss').disabled = el('pin-cancel').disabled = false;
      verify.value = '';
      drawPin();
      feedback.textContent = result;
      verify.focus();
      return;
    }
    closeConfirmation();
    if (pending.kind === 'issueRecovery' && result?.code) {
      el('session-panel').hidden = true;
      el('recovery-result').hidden = false;
      recovery.value = result.code;
      recovery.focus();
      recovery.select();
    }
  };

  function clearForm() {
    if (confirmation) closeConfirmation();
    form.reset();
    recovery.value = '';
    el('recovery-result').hidden = true;
    el('pin-help').open = false;
    message.hidden = true;
    form.hidden = true;
    action = null;
  }
  function report(text) {
    message.textContent = text || '';
    message.hidden = !text;
  }
  function edit(mode) {
    clearForm();
    action = mode;
    const setup = action === 'setup';
    if (setup) el('setup-idle-seconds').value = '300';
    const changing = action === 'change';
    el('form-portrait').dataset.color = (setup || action === 'add' ? profiles.length : profiles.indexOf(current)) % 4;
    el('people-heading').textContent = setup ? 'Create your profile' : changing ? 'Edit profile' : 'Add a person';
    el('people-intro').textContent = setup ? 'Locking closes tabs. Save any drafts first.'
      : changing ? 'Enter your current PIN to save changes.' : 'Choose a temporary PIN for their separate profile.';
    el('session-panel').hidden = true;
    el('current-pin-label').hidden = setup;
    el('current-pin').maxLength = current?.legacy ? 8 : 4;
    el('setup-timer').hidden = !setup;
    el('cancel-profile').hidden = setup;
    el('save-profile').textContent = setup ? 'Set PIN & lock' : changing ? 'Save changes' : 'Create profile';
    if (changing && hasRecovery) el('people-intro').textContent = 'Changing your PIN also cancels your recovery code.';
    el('pin-detail').textContent = setup ? 'Your Relay logins stay with you. Gmail, YouTube, Fandango and Reddit use a separate Chrome profile on Windows. AI access starts off for each PIN profile.' :
      changing ? 'Choose four digits that other people won’t guess. Your accounts and settings stay the same.' :
      'Lock Relay before handing it over. The new person can sign in with their temporary PIN and change it in Sessions. Each person needs a PIN while sharing Relay.';
    if (changing) el('person-name').value = current.name;
    form.hidden = false;
    el(changing ? 'current-pin' : 'person-name').focus();
  }
  const lock = () => window.duo.lock().catch(() => report('Could not lock Relay.'));
  el('lock-now').onclick = el('quick-lock').onclick = lock;
  toolbar.onclick = () => current ? lock() : window.duo.edit(true, 'sessions');
  el('issue-recovery').onclick = () => confirmPin('issueRecovery');
  recovery.onclick = () => recovery.select();
  el('recovery-done').onclick = () => {
    clearForm();
    showProfiles();
    el('issue-recovery').focus();
  };
  el('add-person').onclick = () => edit('add');
  el('disable-pin').onclick = () => confirmPin('disable');
  el('cancel-profile').onclick = () => { clearForm(); showProfiles(); };
  function showProfiles() {
    if (!current) return edit('setup');
    el('session-panel').hidden = false;
  }

  async function savePreferences() {
    const error = await window.duo.profile('preferences', {
      idle: Number(el('idle-seconds').value), minimize: el('minimize-lock').checked
    });
    report(error);
  }
  el('idle-seconds').onchange = el('minimize-lock').onchange = savePreferences;
  form.onsubmit = async event => {
    event.preventDefault();
    if (!action || el('save-profile').disabled) return;
    el('save-profile').disabled = el('cancel-profile').disabled = true;
    report('');
    const data = { name: el('person-name').value, pin: el('current-pin').value,
      next: el('new-pin').value, confirm: el('confirm-pin').value };
    if (action === 'setup') data.idle = Number(el('setup-idle-seconds').value);
    const submitted = action;
    try {
      const result = await window.duo.profile(action, data);
      if (!visible || action !== submitted) return;
      if (result) {
        for (const input of form.querySelectorAll('input[type=password]')) input.value = '';
        report(result);
        el(action === 'setup' ? 'new-pin' : 'current-pin').focus();
      } else if (action === 'change') {
        clearForm();
        showProfiles();
      }
    } catch { report('Profile could not be saved.'); }
    finally { el('save-profile').disabled = el('cancel-profile').disabled = false; }
  };

  return state => {
    if (confirmation && state.prompt) closeConfirmation();
    const data = state.sessions;
    const previous = visible;
    visible = state.editing && state.settingsPage === 'sessions';
    profiles = data.people;
    current = profiles.find(p => p.id === data.id);
    const apple = window.duo.platform === 'darwin';
    const quick = el('quick-lock');
    quick.hidden = !current;
    quick.querySelector('span').textContent = current?.name || '';
    quick.title = 'Lock Relay (' + (apple ? '⌘' : 'Ctrl') + '+Shift+L)';
    toolbar.title = current ? quick.title : 'Set up a PIN and auto-lock';
    toolbar.classList.toggle('has-pin', !!current);
    toolbar.setAttribute('aria-label', current ? 'Lock Relay' : 'Set up a PIN and auto-lock');
    if (current) toolbar.setAttribute('aria-keyshortcuts', (apple ? 'Meta' : 'Control') + '+Shift+L');
    else toolbar.removeAttribute('aria-keyshortcuts');
    toolbar.querySelector('span').textContent = current ? 'Lock' : 'Set PIN';
    if (!visible) {
      if (previous) clearForm();
      return;
    }
    // Badge and loading updates must never wipe a partially entered PIN.
    hasRecovery = data.hasRecovery;
    el('issue-recovery').textContent = hasRecovery ? 'Replace code' : 'Create code';
    const key = JSON.stringify([data.id, data.people, data.idle, data.minimize]);
    if (previous && key === signature) return;
    signature = key;
    clearForm();
    showProfiles();
    el('idle-seconds').value = String(data.idle);
    el('minimize-lock').checked = data.minimize;
    el('disable-pin').hidden = data.people.length !== 1;
    const rows = data.people.map((person, index) => {
      const mine = person.id === current.id;
      const row = document.createElement('div');
      row.className = 'person-row';
      const avatar = document.createElement('span');
      avatar.className = 'person-avatar';
      avatar.dataset.color = index % 4;
      avatar.setAttribute('aria-hidden', 'true');
      const name = document.createElement('strong');
      name.textContent = person.name;
      name.title = person.name;
      const button = document.createElement('button');
      button.className = 'people-action';
      button.textContent = mine ? 'Edit PIN' : 'Switch';
      button.onclick = mine ? () => edit('change') : () => window.duo.lock(person.id);
      row.append(avatar, name, button);
      if (mine) name.append(Object.assign(document.createElement('small'), {textContent:'You'}));
      return row;
    });
    el('people-list').replaceChildren(...rows);
  };
})();
