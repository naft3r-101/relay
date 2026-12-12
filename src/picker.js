'use strict';

// Relay's own dropdown, for lists and for times of day: <relay-picker label="…">. Set `options`
// ([[value, text], …]) and `value`; it sends "change" when the user picks another one.
class RelayPicker extends HTMLElement {
  static observedAttributes = ['aria-invalid'];
  #options = [];
  #value = '';
  #active = 0;
  #typed = '';
  #typedAt = 0;

  constructor() {
    super();
    this.button = document.createElement('button');
    this.list = document.createElement('div');
    this.list.id = `picker-${++RelayPicker.count}`;
  }

  connectedCallback() {
    if (this.button.isConnected) return;
    this.button.className = 'picker-button';
    for (const [name, value] of Object.entries({ type: 'button', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': this.list.id, 'aria-label': this.getAttribute('label') })) this.button.setAttribute(name, value);
    if (this.hasAttribute('describedby')) this.button.setAttribute('aria-describedby', this.getAttribute('describedby'));
    this.button.append(document.createElement('span'));
    this.list.className = 'picker-list';
    this.list.popover = 'auto';
    this.list.setAttribute('role', 'listbox');
    this.list.setAttribute('aria-label', this.getAttribute('label'));
    this.append(this.button, this.list);
    // A click on the button of an open list closes it first (popover's own light dismiss).
    let wasOpen = false;
    this.button.addEventListener('pointerdown', () => { wasOpen = this.open; });
    this.button.addEventListener('click', () => { if (!wasOpen) this.show(); wasOpen = false; });
    this.button.addEventListener('keydown', (event) => this.key(event));
    this.list.addEventListener('pointerdown', (event) => event.preventDefault()); // keep the focus on the button
    this.list.addEventListener('pointermove', (event) => this.mark(this.rows.indexOf(event.target.closest('[role=option]')), false));
    this.list.addEventListener('click', (event) => {
      event.preventDefault(); // A surrounding label would otherwise click the trigger again.
      this.choose(this.rows.indexOf(event.target.closest('[role=option]')));
    });
    this.list.addEventListener('toggle', () => {
      this.button.setAttribute('aria-expanded', String(this.open));
      if (!this.open) this.button.removeAttribute('aria-activedescendant');
    });
    this.draw();
  }

  attributeChangedCallback(name, _before, value) {
    if (value === null) this.button.removeAttribute(name);
    else this.button.setAttribute(name, value);
  }

  get open() { return this.list.matches(':popover-open'); }
  get disabled() { return this.button.disabled; }
  set disabled(value) {
    if (value && this.open) this.list.hidePopover();
    this.button.disabled = value;
  }
  get rows() { return [...this.list.children]; }
  get value() { return this.#value; }
  set value(value) { this.#value = value; this.draw(); }
  set options(options) {
    this.#options = options;
    this.list.replaceChildren(...options.map(([value, text], index) => {
      const row = Object.assign(document.createElement('div'), { id: `${this.list.id}-${index}`, textContent: text });
      row.dataset.value = value;
      row.setAttribute('role', 'option');
      return row;
    }));
    this.draw();
  }

  draw() {
    const label = this.button.firstElementChild;
    if (label) label.textContent = this.#options.find(([value]) => value === this.#value)?.[1] ?? '';
    for (const row of this.rows) row.setAttribute('aria-selected', String(row.dataset.value === this.#value));
  }

  show() {
    if (this.disabled || this.open) return;
    this.#typed = '';
    this.list.showPopover({ source: this.button });
    const index = Math.max(0, this.#options.findIndex(([value]) => value === this.#value));
    this.mark(index);
    this.rows[index]?.scrollIntoView({ block: 'center' });
  }

  mark(index, scroll = true) {
    const row = this.rows[index];
    if (!row) return;
    this.rows[this.#active]?.classList.remove('marked');
    this.#active = index;
    row.classList.add('marked');
    this.button.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }

  choose(index) {
    if (!this.#options[index]) return;
    if (this.open) this.list.hidePopover();
    const [value] = this.#options[index];
    if (value === this.#value) return;
    this.value = value;
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }

  key(event) {
    const { key } = event;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const last = this.#options.length - 1;
    if (!this.open) {
      if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key) && key.length !== 1) return;
      event.preventDefault();
      this.show();
      if (key.length === 1 && key !== ' ') this.type(key);
      return;
    }
    const move = { ArrowDown: this.#active + 1, ArrowUp: this.#active - 1, PageDown: this.#active + 6, PageUp: this.#active - 6, Home: 0, End: last }[key];
    if (key === 'Tab') { this.list.hidePopover(); return; }
    if (move !== undefined) this.mark(Math.min(last, Math.max(0, move)));
    else if (key === 'Escape') this.list.hidePopover();
    else if (key === 'Enter' || key === ' ') this.choose(this.#active);
    else if (key.length === 1) this.type(key);
    else return;
    event.preventDefault();
    event.stopPropagation(); // Escape closes this list, not Settings.
  }

  // Typing jumps to the next option that starts with the letters typed within the last second.
  type(letter) {
    const now = Date.now();
    this.#typed = now - this.#typedAt < 1000 ? this.#typed + letter : letter;
    this.#typedAt = now;
    const index = this.#options.findIndex(([, text]) => text.toLowerCase().startsWith(this.#typed.toLowerCase()));
    if (index >= 0) this.mark(index);
  }
}
RelayPicker.count = 0;
customElements.define('relay-picker', RelayPicker);

// Every quarter hour as [24-hour value, 12-hour text], plus a saved time that falls between them.
function timesOfDay(saved) {
  const values = Array.from({ length: 96 }, (_unused, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
  return [...new Set([...values, saved])].sort().map((value) => {
    const [hour, minute] = value.split(':');
    return [value, `${hour % 12 || 12}:${minute} ${hour < 12 ? 'AM' : 'PM'}`];
  });
}
