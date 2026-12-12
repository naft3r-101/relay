'use strict';
const choices = document.getElementById('choices');
const input = document.getElementById('unlock-pin');
const error = document.getElementById('unlock-error');
const submit = document.getElementById('unlock');
document.body.classList.toggle('mac', navigator.platform.startsWith('Mac'));
const legacy = document.getElementById('legacy-pin');
const dots = document.querySelectorAll('#pin-dots i');
let selected;

function focusPin() {
  if (!selected || input.disabled || document.activeElement === input) return;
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
  if (input.disabled) return;
  selected = button.dataset.id;
  for (const choice of choices.children) choice.setAttribute('aria-pressed', String(button === choice));
  document.body.dataset.color = button.firstElementChild.dataset.color;
  legacy.hidden = !button.hasAttribute('data-legacy');
  setLongPin(false);
}
window.gate.onReset(() => {
  reset();
  focusPin();
});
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
    button.onclick = () => select(button);
    choices.append(button);
  });
  select(Array.from(choices.children).find(button => button.dataset.id === preferred) || choices.firstElementChild);
});

async function unlock() {
  if (!selected || input.disabled || input.value.length < 4) return;
  const pin = input.value;
  input.disabled = submit.disabled = legacy.disabled = true;
  let message;
  try {
    message = await window.gate.unlock(selected, pin);
  } catch {
    message = 'Unable to unlock. Please try again.';
  }
  if (!message) return; // The session replaces this document.
  reset();
  error.textContent = message;
  input.disabled = submit.disabled = legacy.disabled = false;
  focusPin();
}
input.oninput = () => {
  if (/\D/.test(input.value)) input.value = input.value.replace(/\D/g, '');
  error.textContent = '';
  showDigits();
  if (submit.hidden && input.value.length === 4) void unlock();
};
document.querySelector('form').onsubmit = event => {
  event.preventDefault();
  if (!submit.hidden) void unlock();
};
