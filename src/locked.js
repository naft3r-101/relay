'use strict';
const choices = document.getElementById('choices');
const chooseProfile = document.getElementById('choose-profile');
const input = document.getElementById('unlock-pin');
const error = document.getElementById('unlock-error');
const submit = document.getElementById('unlock');
const unlockForm = document.getElementById('unlock-form');
const resetForm = document.getElementById('reset-form');
const forgot = document.getElementById('forgot-pin');
const code = document.getElementById('reset-code');
const next = document.getElementById('reset-pin');
const confirmPin = document.getElementById('reset-confirm');
const resetError = document.getElementById('reset-error');
const resetSubmit = document.getElementById('reset-submit');
const success = document.getElementById('reset-success');
document.body.classList.toggle('mac', navigator.platform.startsWith('Mac'));
const legacy = document.getElementById('legacy-pin');
const dots = document.querySelectorAll('#pin-dots i');
let selected, resetTimer;

function focusPin() {
  if (!selected || unlockForm.hidden || input.disabled || document.activeElement === input) return;
  input.focus({ preventScroll: true });
  input.setSelectionRange(input.value.length, input.value.length);
}

window.addEventListener('focus', focusPin);
document.addEventListener('visibilitychange', () => { if (!document.hidden) focusPin(); });
// Clicking empty space or tabbing to a profile can move focus off the PIN.
// Focus before Chromium inserts the digit so the first key counts exactly once.
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (/^[0-9]$/.test(event.key) || event.key === 'Backspace') focusPin();
});

function showDigits() {
  dots.forEach((dot, i) => dot.classList.toggle('filled', i < input.value.length));
}
function reset() {
  input.value = '';
  error.textContent = '';
  success.hidden = true;
  showDigits();
}
function setLongPin(on) {
  reset();
  input.maxLength = on ? 8 : 4;
  input.setAttribute('aria-label', on ? 'Previous PIN' : 'Four-digit PIN');
  legacy.textContent = on ? 'Use four digits' : 'Use a longer PIN';
  submit.hidden = !on;
  focusPin();
}
legacy.onclick = () => setLongPin(submit.hidden);
function select(button) {
  selected = button?.dataset.id;
  closeReset();
  chooseProfile.hidden = !!selected;
  for (const choice of choices.children) choice.setAttribute('aria-pressed', String(button === choice));
  document.body.dataset.color = button?.firstElementChild.dataset.color ?? '0';
  legacy.hidden = !button?.hasAttribute('data-legacy');
  setLongPin(false);
}
// Only a single profile or an explicit Switch from Sessions skips the chooser.
function startEntry(preferred) {
  const buttons = choices.children;
  if (!buttons.length) return;
  select(buttons.length === 1 ? buttons[0] : Array.from(buttons).find(b => b.dataset.id === preferred));
}
window.gate.onReset(() => startEntry());
window.gate.list().then(({ people, preferred }) => {
  people.forEach(({ id, name, legacy }, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.id = id;
    button.toggleAttribute('data-legacy', legacy);
    button.setAttribute('aria-label', name);
    const avatar = document.createElement('span');
    avatar.className = 'person-avatar';
    avatar.dataset.color = index % 4;
    avatar.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = name;
    button.title = name;
    button.append(avatar, label);
    if (people.length === 1) button.tabIndex = -1;
    button.onclick = () => {
      if (input.disabled || resetSubmit.disabled) return;
      if (id === selected && resetForm.hidden) return focusPin();
      select(button);
    };
    choices.append(button);
  });
  startEntry(preferred);
});

async function unlock() {
  if (!selected || input.disabled || input.value.length < 4) return;
  const pin = input.value;
  input.disabled = submit.disabled = legacy.disabled = forgot.disabled = true;
  let message;
  try {
    message = await window.gate.unlock(selected, pin);
  } catch {
    message = 'Unable to unlock. Please try again.';
  }
  if (!message) return; // The session replaces this document.
  reset();
  if (selected) error.textContent = message;
  input.disabled = submit.disabled = legacy.disabled = forgot.disabled = false;
  focusPin();
}
input.oninput = () => {
  if (/\D/.test(input.value)) input.value = input.value.replace(/\D/g, '');
  error.textContent = '';
  success.hidden = true;
  showDigits();
  if (submit.hidden && input.value.length === 4) void unlock();
};
unlockForm.onsubmit = event => {
  event.preventDefault();
  if (!submit.hidden) void unlock();
};

function closeReset() {
  clearTimeout(resetTimer);
  resetForm.reset();
  resetError.textContent = '';
  resetForm.hidden = true;
  unlockForm.hidden = !selected;
}
// The normal profile timer is inactive while locked. Clear an unfinished
// reset if the person leaves the window or stops entering credentials.
function clearUnattendedReset() {
  if (!resetSubmit.disabled && !resetForm.hidden && (code.value || next.value || confirmPin.value)) closeReset();
}
window.addEventListener('blur', clearUnattendedReset);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearUnattendedReset(); });
resetForm.oninput = () => {
  clearTimeout(resetTimer);
  resetTimer = setTimeout(clearUnattendedReset, 60000);
};
forgot.onclick = () => {
  if (!selected || input.disabled) return;
  reset();
  unlockForm.hidden = true;
  resetForm.hidden = false;
  code.focus();
};
document.getElementById('reset-cancel').onclick = () => {
  closeReset();
  focusPin();
};
for (const field of [next, confirmPin]) {
  field.oninput = () => {
    field.value = field.value.replace(/\D/g, '');
    if (field === next && next.value.length === 4) confirmPin.focus();
  };
}
resetForm.onsubmit = async event => {
  event.preventDefault();
  if (resetForm.hidden || resetSubmit.disabled) return;
  if (next.value.length !== 4 || next.value !== confirmPin.value) {
    resetError.textContent = 'Enter the same four digits in both PIN fields.';
    next.select();
    return;
  }
  for (const field of resetForm.elements) field.disabled = true;
  let message;
  try {
    message = await window.gate.recover(selected, code.value, next.value, confirmPin.value);
  } catch {
    message = 'Could not reset your PIN. Please try again.';
  } finally {
    for (const field of resetForm.elements) field.disabled = false;
  }
  if (resetForm.hidden) return;
  if (message) {
    resetForm.reset();
    resetError.textContent = message;
    code.focus();
    return;
  }
  closeReset();
  setLongPin(false);
  choices.querySelector('[aria-pressed=true]').removeAttribute('data-legacy');
  legacy.hidden = true;
  success.hidden = false;
};
