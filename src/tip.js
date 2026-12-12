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
