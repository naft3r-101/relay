'use strict';

const renderSessions = (() => {
  const el = id => document.getElementById(id);
  const form = el('profile-form');
  const message = el('profile-error');
  let current, profiles, action, visible = false, signature;
  for (const input of form.querySelectorAll('input[type=password]')) {
    input.addEventListener('input', () => {
      if (/\D/.test(input.value)) input.value = input.value.replace(/\D/g, '');
      if (input.value.length !== 4 || input.maxLength !== 4 || el('new-pin-fields').hidden) return;
      if (input.id === 'current-pin') el('new-pin').focus();
      if (input.id === 'new-pin') el('confirm-pin').focus();
    });
  }

  function clearForm() {
    form.reset();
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
    const removing = action === 'disable';
    const changing = action === 'change';
    el('form-portrait').dataset.color = (setup || action === 'add' ? profiles.length : profiles.indexOf(current)) % 4;
    el('people-heading').textContent = setup ? 'Create your profile' : changing ? 'Edit profile' : removing ? 'Turn off PIN?' : 'Add a person';
    el('people-intro').textContent = setup ? 'Locking closes tabs. Save any drafts first.'
      : changing ? 'Enter your current PIN to save changes.' : removing ? 'Relay will open without a PIN and stop locking automatically.' : 'Choose a temporary PIN for their separate profile.';
    el('session-panel').hidden = true;
    el('person-name-label').hidden = removing;
    el('current-pin-label').hidden = setup;
    el('current-pin').maxLength = current?.legacy ? 8 : 4;
    el('new-pin-fields').hidden = removing;
    el('cancel-profile').hidden = setup;
    el('save-profile').textContent = setup ? 'Set PIN & lock' : removing ? 'Turn off PIN' : changing ? 'Save changes' : 'Create profile';
    el('pin-help').hidden = removing;
    el('pin-detail').textContent = removing ? 'You can set up a PIN again here at any time.' :
      setup ? 'Your Relay logins stay with you. Gmail and YouTube use a separate Chrome profile on Windows. AI access starts off for each PIN profile.' :
      changing ? 'Choose four digits that other people won’t guess. Your accounts and settings stay the same.' :
      'Lock Relay before handing it over. The new person can sign in with their temporary PIN and change it in Sessions. Each person needs a PIN while sharing Relay.';
    if (changing) el('person-name').value = current.name;
    form.hidden = false;
    el(removing || changing ? 'current-pin' : 'person-name').focus();
  }
  const lock = () => window.duo.lock().catch(() => report('Could not lock Relay.'));
  el('lock-now').onclick = el('quick-lock').onclick = lock;
  el('add-person').onclick = () => edit('add');
  el('disable-pin').onclick = () => edit('disable');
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
    try {
      const error = await window.duo.profile(action, data);
      if (error) {
        for (const input of form.querySelectorAll('input[type=password]')) input.value = '';
        report(error);
        el(action === 'setup' ? 'new-pin' : 'current-pin').focus();
      } else if (action === 'change') {
        clearForm();
        showProfiles();
      }
    } catch { report('Profile could not be saved.'); }
    finally { el('save-profile').disabled = el('cancel-profile').disabled = false; }
  };

  return state => {
    const data = state.sessions;
    const previous = visible;
    visible = state.editing && state.settingsPage === 'sessions';
    profiles = data.people;
    current = profiles.find(p => p.id === data.id);
    const quick = el('quick-lock');
    quick.hidden = !current;
    quick.querySelector('span').textContent = current?.name || '';
    quick.title = 'Lock Relay (' + (window.duo.platform === 'darwin' ? '⌘' : 'Ctrl') + '+Shift+L)';
    if (!visible) {
      if (previous) clearForm();
      return;
    }
    // Badge and loading updates must never wipe a partially entered PIN.
    const key = JSON.stringify(data);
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
