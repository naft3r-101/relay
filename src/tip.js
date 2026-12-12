'use strict';

// Draws the tooltip. The window's main process puts this see-through page over the open site,
// which covers everything below the tab bar, so the tooltip can't be part of the tab bar's page.
const $ = (id) => document.getElementById(id);
const EDGE = 10;

window.duo.onTip((tip) => {
  const bubble = $('tip');
  bubble.classList.toggle('shown', !!tip);
  if (!tip) return;
  $('name').textContent = tip.name;
  $('note').textContent = tip.note || '';
  $('keys').replaceChildren(...tip.keys.map((key) => Object.assign(document.createElement('kbd'), { textContent: key })));
  // Centred under its button, but never past the window's sides; the point stays on the button.
  const width = bubble.offsetWidth;
  const left = Math.round(Math.min(Math.max(EDGE, tip.x - width / 2), tip.windowWidth - width - EDGE));
  bubble.style.left = `${left}px`;
  bubble.style.setProperty('--point', `${tip.x - left}px`);
  window.duo.tipDrawn({ x: left, y: bubble.offsetTop, width, height: bubble.offsetHeight });
});

const menu = $('mode-menu');
const options = Object.entries(relayModes).map(([id, { label, note, icon }]) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'menuitemradio');
  button.dataset.modeOption = id;
  // Only local, static artwork and strings from modes.js go into this template.
  button.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>
    <span>${label}<small>${note}</small></span>
    <svg class="check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7"/></svg>`;
  button.onclick = () => window.duo.chooseMode(id, 'button');
  menu.append(button);
  return button;
});

function focusOption(target) {
  for (const button of options) button.tabIndex = button === target ? 0 : -1;
  target.focus({ preventScroll: true });
}

window.duo.onModeMenu(payload => {
  $('tip').classList.remove('shown');
  menu.hidden = !payload;
  if (!payload) return;
  const { mode, x, width, theme, scheme, motion } = payload;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = scheme;
  menu.classList.toggle('motion', motion);
  for (const option of options) option.ariaChecked = String(option.dataset.modeOption === mode);
  const left = Math.round(Math.max(EDGE, Math.min(width - menu.offsetWidth - EDGE, x - menu.offsetWidth / 2)));
  menu.style.left = `${left}px`;
  focusOption(options.find(option => option.ariaChecked === 'true'));
  window.duo.tipDrawn({ x: left, y: menu.offsetTop, width: menu.offsetWidth, height: menu.offsetHeight, menu: true });
});

document.addEventListener('pointerdown', event => {
  if (!menu.hidden && !menu.contains(event.target)) window.duo.chooseMode(null, 'button');
});
window.addEventListener('keydown', event => {
  if (menu.hidden) return;
  const index = options.indexOf(document.activeElement);
  const count = options.length;
  switch (event.key) {
    case 'ArrowDown': focusOption(options[(index + 1) % count]); break;
    case 'ArrowUp': focusOption(options[(index + count - 1) % count]); break;
    case 'Home': focusOption(options[0]); break;
    case 'End': focusOption(options[count - 1]); break;
    case 'Tab': window.duo.chooseMode(null, event.shiftKey ? 'previous' : 'next'); break;
    case 'Escape': window.duo.chooseMode(null, 'button'); break;
    default: return;
  }
  event.preventDefault();
});
