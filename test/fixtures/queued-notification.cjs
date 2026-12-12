'use strict';

// Stand in for a browser notification waiting for its icon to load. The
// service preload still runs normally, without posting a real desktop alert.
require('electron').contextBridge.executeInMainWorld({
  func: () => {
    window.Notification = class extends EventTarget {
      closed = false;
      close() { this.closed = true; }
    };
    window.hasNotificationFixture = true;
  }
});
