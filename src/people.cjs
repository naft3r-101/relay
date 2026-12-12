'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto');
const derive = require('node:util').promisify(scrypt);
const intervals = [0, 30, 60, 120, 300, 600, 900, 1800];
const validPin = pin => typeof pin === 'string' && /^[0-9]{4}$/.test(pin);
const recoveryHash = (id, code) => createHash('sha256').update(id + ':' + code).digest();
const backoff = attempts => attempts < 5 ? 0 : Math.min(900, 30 * 2 ** (attempts - 5));
// Only profiles made by the earlier preview can have a longer PIN.
const legacyPin = (person, pin) => !person.fourDigit && typeof pin === 'string' && /^[0-9]{5,8}$/.test(pin);
const hash = (pin, salt) => derive(pin, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 });
const validName = name => typeof name === 'string' && name.trim().length > 0 && name.length <= 28 && !/[\p{Cc}\p{Cf}]/u.test(name);

// The first person keeps the original app data. Extra people get random IDs,
// never a path derived from a display name. Only the main process sees hashes.
function createPeople(root) {
  const file = path.join(root, 'people.json');
  let people = [];
  try {
    people = JSON.parse(fs.readFileSync(file, 'utf8')).people;
    if (!Array.isArray(people) || !people.length || people.some((p, i) =>
      !validName(p.name) || (i ? !/^[a-f0-9-]{36}$/.test(p.id) : p.id !== 'owner') ||
      !/^[a-f0-9]{64}$/.test(p.digest) || !/^[a-f0-9]{32}$/.test(p.salt) ||
      (p.recovery !== undefined && !/^[a-f0-9]{64}$/.test(p.recovery?.digest)) ||
      !intervals.includes(p.idle) || typeof p.minimize !== 'boolean') ||
      new Set(people.map(p => p.id)).size !== people.length) throw Error('Invalid profile data');
  } catch (error) {
    if (error.code !== 'ENOENT') throw Error('Could not read the PIN settings. Relay has kept the profiles locked.');
  }
  let current = people.length ? null : 'owner';
  let revision = 0;
  let busy = false;

  function save(next) {
    if (next.length) {
      fs.writeFileSync(file + '.tmp', JSON.stringify({ people: next }), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    } else fs.unlinkSync(file);
    people = next;
  }
  function update(person) {
    save(people.map(p => p.id === person.id ? person : p));
  }
  const active = () => people.find(p => p.id === current);
  const list = () => people.map(({ id, name, fourDigit }) => ({ id, name, legacy: !fourDigit }));
  const options = () => ({
    id: current, people: list(), idle: active()?.idle ?? 300, minimize: active()?.minimize ?? true,
    hasRecovery: !!active()?.recovery
  });
  // Separate counters let the owner recover after failed PIN attempts. A bad
  // recovery code must never block a normal unlock.
  function checkRecovery(person, code) {
    const key = person.recovery;
    const invalid = 'Check the recovery code and selected profile.';
    if (!key || typeof code !== 'string' || code.length > 100) return invalid;
    const remaining = key.retryAt - Date.now();
    if (remaining > 0) return 'Try again in ' + Math.ceil(remaining / 1000) + ' seconds.';
    const normalized = code.replace(/[\s-]/g, '').toUpperCase();
    if (!/^[0-9A-F]{32}$/.test(normalized)) return invalid;
    if (timingSafeEqual(recoveryHash(person.id, normalized), Buffer.from(key.digest, 'hex'))) return;
    const attempts = (key.attempts || 0) + 1;
    const seconds = backoff(attempts);
    update({ ...person, recovery: { ...key, attempts, retryAt: Date.now() + seconds * 1000 } });
    return seconds ? 'Too many attempts. Try again in ' + seconds + ' seconds.' : invalid;
  }
  async function request(action, data = {}) {
    const lockedAction = action === 'unlock' || action === 'recover';
    if (!data || typeof data !== 'object' || lockedAction !== (current === null)) return 'Session changed.';
    if (busy) return 'Please wait a moment.';
    const start = revision;
    busy = true;
    try {
      const person = lockedAction ? people.find(p => p.id === data.id) : active();
      if (action === 'preferences') {
        if (!person || !intervals.includes(data.idle) || typeof data.minimize !== 'boolean') return 'Invalid lock settings.';
        update({ ...person, idle: data.idle, minimize: data.minimize });
        return;
      }
      if (action === 'setup' ? people.length : !person) return 'Select a profile.';
      if (!['setup', 'add', 'change', 'unlock', 'disable', 'issueRecovery', 'recover'].includes(action)) return 'Invalid action.';
      if (action === 'setup' && data.idle !== undefined && !intervals.includes(data.idle)) return 'Invalid lock settings.';
      if (action === 'disable' && people.length !== 1) return 'Keep a PIN while sharing Relay.';
      if (action === 'recover') {
        const error = checkRecovery(person, data.code);
        if (error) return error;
      } else if (action !== 'setup') {
        const remaining = person.retryAt - Date.now();
        if (remaining > 0) return 'Try again in ' + Math.ceil(remaining / 1000) + ' seconds.';
        if (!validPin(data.pin) && !legacyPin(person, data.pin)) return 'Enter your four-digit PIN.';
        const key = await hash(data.pin, person.salt);
        if (start !== revision) return 'Session changed.';
        if (!timingSafeEqual(key, Buffer.from(person.digest, 'hex'))) {
          const attempts = (person.attempts || 0) + 1;
          const seconds = backoff(attempts);
          update({ ...person, attempts, retryAt: Date.now() + seconds * 1000 });
          return seconds ? 'Too many attempts. Try again in ' + seconds + ' seconds.' : 'Incorrect PIN. Try again.';
        }
        if (person.attempts || (!person.fourDigit && validPin(data.pin))) {
          update({ ...person, attempts: 0, retryAt: 0, fourDigit: validPin(data.pin) });
        }
        if (action === 'unlock') { current = person.id; return; }
        if (action === 'disable') { save([]); return; }
        if (action === 'issueRecovery') {
          const code = randomBytes(16).toString('hex').toUpperCase();
          const digest = recoveryHash(person.id, code).toString('hex');
          update({ ...active(), recovery: { digest } });
          return { code: code.match(/.{4}/g).join('-') };
        }
      }
      if (!validPin(data.next)) return 'Choose a four-digit PIN.';
      if (data.next !== data.confirm) return 'The new PINs don’t match.';
      const requestedName = action === 'recover' ? person.name : data.name;
      if (!validName(requestedName)) return 'Enter a name of up to 28 characters.';
      const name = requestedName.trim();
      const id = action === 'add' ? randomUUID() : action === 'recover' ? person.id : current;
      if (people.some(p => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) return 'That name is in use.';
      const salt = randomBytes(16).toString('hex');
      const digest = (await hash(data.next, salt)).toString('hex');
      if (start !== revision) return 'Session changed.';
      const record = { id, name, salt, digest, fourDigit: true, attempts: 0, retryAt: 0 };
      // Consume the recovery code in the same atomic write as the new PIN.
      if (action === 'change' || action === 'recover') update({ ...person, ...record, recovery: undefined });
      else save([...people, { ...record, idle: action === 'setup' ? data.idle ?? 300 : 300, minimize: true }]);
    } finally {
      busy = false;
    }
  }

  return {
    request, list, options,
    get enabled() { return !!people.length; },
    get locked() { return current === null; },
    get id() { return current; },
    get idle() { return active()?.idle ?? 0; },
    get minimize() { return !!active()?.minimize; },
    get folder() {
      if (current === null) throw Error('Locked');
      return current === 'owner' ? root : path.join(root, 'people', current);
    },
    partition(original) {
      if (current === null) throw Error('Locked');
      return current === 'owner' ? original : 'persist:' + current + '-' + original.slice('persist:'.length);
    },
    lock() {
      revision++;
      if (people.length) current = null;
    }
  };
}

module.exports = { createPeople };
