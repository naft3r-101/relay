'use strict';

// Runs before the site's own scripts. It exposes nothing to the page. It
// tells the app when the site shows or clicks a notification, so a click can
// open the right tab and the app does not repeat a notification the site sent,
// and passes on the unread count a site gives navigator.setAppBadge (Telegram, Outlook).
// It also turns down background passkey requests (see below).
const { contextBridge, ipcRenderer } = require('electron');

const eventName = `duo-notification-${Math.random().toString(36).slice(2)}`;
for (const kind of ['show', 'click']) {
  window.addEventListener(`${eventName}:${kind}`, () => ipcRenderer.send('duo:notification', kind));
}
window.addEventListener(`${eventName}:badge`, (event) => ipcRenderer.send('duo:badge', event.detail));
ipcRenderer.on('duo:cancel-notifications', () => window.dispatchEvent(new Event(`${eventName}:cancel`)));

contextBridge.executeInMainWorld({
  args: [eventName],
  func: (name) => {
    // Facebook's and Instagram's login pages ask Windows for passkeys in the background
    // ("conditional" mediation, for autofill). Electron shows no passkey autofill, and that
    // pending Windows request keeps the app from exiting. Signing in, including with an
    // explicit passkey prompt, still works.
    const credentials = navigator.credentials;
    if (credentials && typeof credentials.get === 'function') {
      const get = credentials.get.bind(credentials);
      const NativeDOMException = DOMException;
      credentials.get = (options) => (options && options.mediation === 'conditional'
        ? Promise.reject(new NativeDOMException('Passkey autofill is not available in this app.', 'NotAllowedError'))
        : get(options));
    }
    if (window.PublicKeyCredential && typeof window.PublicKeyCredential.isConditionalMediationAvailable === 'function') {
      window.PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
    }

    // Keep the browser's own functions: the page could replace them later to learn the
    // event name or to hand the click listener a fake event.
    const dispatch = EventTarget.prototype.dispatchEvent;
    const listen = EventTarget.prototype.addEventListener;
    const NativeEvent = Event;
    const NativeCustomEvent = CustomEvent;
    const signal = (kind) => dispatch.call(window, new NativeEvent(`${name}:${kind}`));

    // Telegram reports its unread count only through the app badge; it skips this when
    // the function is missing. Clearing the badge counts as zero. Outlook gives no number, which
    // means "something new" and counts as one.
    const badge = (count) => { dispatch.call(window, new NativeCustomEvent(`${name}:badge`, { detail: count })); return Promise.resolve(); };
    Object.defineProperty(navigator, 'setAppBadge', { value: (count = 1) => badge(Number(count)), writable: true, configurable: true });
    Object.defineProperty(navigator, 'clearAppBadge', { value: () => badge(0), writable: true, configurable: true });

    const Native = window.Notification;
    if (typeof Native !== 'function') return;
    // Permission may have been granted just before Focus started, while
    // Chromium is still fetching an icon for the site's notification.
    const pending = new Set();
    const close = Native.prototype.close;
    listen.call(window, `${name}:cancel`, () => {
      for (const notification of pending) close.call(notification);
      pending.clear();
    });
    class Notification extends Native {
      constructor(title, options) {
        super(title, options);
        pending.add(this);
        const settled = () => pending.delete(this);
        for (const type of ['show', 'error', 'close']) listen.call(this, type, settled);
        signal('show');
        // Only a real click on the notification counts. A page can fire a fake one.
        listen.call(this, 'click', (event) => { if (event.isTrusted) signal('click'); });
      }
      close() {
        pending.delete(this);
        super.close();
      }
    }
    Object.defineProperty(window, 'Notification', { value: Notification, writable: true, configurable: true });
  }
});
