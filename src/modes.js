'use strict';

// The toolbar and its floating menu live in separate documents.
const relayModes = {
  normal: {
    label: 'Normal',
    note: 'Use your saved alert settings',
    icon: 'M6 9a6 6 0 0 1 12 0c0 4 1.5 5.3 2.2 6.5A1 1 0 0 1 19.3 17H4.7a1 1 0 0 1-.9-1.5C4.5 14.3 6 13 6 9ZM10 20a2.5 2.5 0 0 0 4 0'
  },
  dnd: {
    label: 'Do Not Disturb',
    note: 'Pause Relay alerts and keep all tabs',
    icon: 'M21.5 13.4A9.5 9.5 0 1 1 10.6 2.5a7.7 7.7 0 0 0 10.9 10.9ZM17 2q.45 3.55 4 4-3.55.45-4 4-.45-3.55-4-4 3.55-.45 4-4Z'
  },
  focus: {
    label: 'Focus',
    note: 'Hide entertainment and quiet chats',
    icon: 'M8 3H6a3 3 0 0 0-3 3v2m13-5h2a3 3 0 0 1 3 3v2M3 16v2a3 3 0 0 0 3 3h2m8 0h2a3 3 0 0 0 3-3v-2M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z'
  }
};
