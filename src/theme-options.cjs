'use strict';

// The scene fades to its frame color around the window controls.
const scenes = {
  aurora: { mode: 'dark', frame: '#0c2330' },
  sunrise: { mode: 'light', frame: '#ffe5d9' },
  tide: { mode: 'light', frame: '#d5f2fb' },
  blossom: { mode: 'light', frame: '#fbe5ef' },
  city: { mode: 'dark', frame: '#211a3c' },
  orbit: { mode: 'dark', frame: '#101735' }
};
const modes = ['system', 'light', 'dark'];
const validTheme = id => typeof id === 'string' && (modes.includes(id) || Object.hasOwn(scenes, id));
const validSiteMode = mode => mode === 'follow' || modes.includes(mode);

function defaultSchedule() {
  return { enabled: false, slots: [
    { time: '06:00', theme: 'sunrise' },
    { time: '12:00', theme: 'tide' },
    { time: '19:00', theme: 'aurora' }
  ] };
}

// Keep only recognized fields, both on disk and across the shell IPC boundary.
function readSchedule(value) {
  if (typeof value?.enabled !== 'boolean' || !Array.isArray(value.slots) || value.slots.length !== 3) return null;
  const slots = [];
  for (const slot of value.slots) {
    if (typeof slot?.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time) ||
        !validTheme(slot.theme) || slots.some(other => other.time === slot.time)) return null;
    slots.push({ time: slot.time, theme: slot.theme });
  }
  return { enabled: value.enabled, slots };
}

// The most recent local start wins, including yesterday's last start. Leave
// the fields in the user's order so editing a time never moves a focused row.
function activeSlot(schedule, now) {
  if (!schedule.enabled) return -1;
  const minute = now.getHours() * 60 + now.getMinutes();
  let active = -1;
  let shortest = 1440;
  for (const [index, { time }] of schedule.slots.entries()) {
    const [hours, minutes] = time.split(':').map(Number);
    const elapsed = (minute - hours * 60 - minutes + 1440) % 1440;
    if (elapsed < shortest) {
      active = index;
      shortest = elapsed;
    }
  }
  return active;
}

function resolveTheme(settings, now) {
  const slot = activeSlot(settings.themeSchedule, now);
  const id = slot === -1 ? settings.theme : settings.themeSchedule.slots[slot].theme;
  const mode = scenes[id]?.mode ?? id;
  const siteSource = settings.siteMode === 'follow' ? mode : settings.siteMode;
  return { slot, id, mode, siteSource, frame: scenes[id]?.frame };
}

module.exports = { validTheme, validSiteMode, defaultSchedule, readSchedule, resolveTheme };
