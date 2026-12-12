'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { blake2b } = require('@noble/hashes/blake2.js');
const { load } = require('js-yaml');
const { version } = require('../package.json');

function verify(directory) {
  const read = (...parts) => readFileSync(path.join(directory, ...parts));
  const resources = (...parts) => read('win-unpacked', 'resources', ...parts);
  const feed = load(resources('app-update.yml').toString());
  assert.ok(feed.provider === 'github' && feed.owner === 'naft3r-101' && feed.repo === 'relay' &&
    !feed.private && (feed.host ?? 'github.com') === 'github.com' && (feed.protocol ?? 'https') === 'https',
    'Expected the public GitHub feed for naft3r-101/relay');
  assert.ok(resources('mcp', 'server.mjs').equals(readFileSync(path.resolve(__dirname, '../mcp/server.mjs'))),
    'Packaged MCP server differs from source');

  const name = `Relay-Setup-${version}.exe`;
  const latest = load(read('latest.yml').toString());
  assert.equal(latest.version, version, 'Wrong release version in latest.yml');
  assert.equal(latest.path, name, 'Wrong installer path in latest.yml');
  assert.ok(Array.isArray(latest.files) && latest.files.length === 1 && latest.files[0].url === name,
    'Expected a single installer URL in latest.yml');
  const installer = read(name);
  assert.equal(latest.files[0].size, installer.length, 'Wrong installer size in latest.yml');
  const hash = createHash('sha512').update(installer).digest('base64');
  assert.ok(latest.sha512 === hash && latest.files[0].sha512 === hash, 'Wrong installer SHA-512 in latest.yml');

  // electron-builder stores one BLAKE2b digest per variable-length block in NSIS v2 maps.
  const map = JSON.parse(gunzipSync(read(name + '.blockmap')));
  assert.ok(map.version === '2' && map.files.length === 1 && map.files[0].offset === 0, 'Unexpected block map format');
  const { sizes, checksums } = map.files[0];
  assert.equal(sizes.length, checksums.length, 'Block count mismatch');
  let offset = 0;
  for (const [i, size] of sizes.entries()) {
    assert.ok(Number.isSafeInteger(size) && size > 0 && offset + size <= installer.length, `Invalid block ${i}`);
    const digest = blake2b(installer.subarray(offset, offset + size), { dkLen: 18 });
    assert.equal(checksums[i], Buffer.from(digest).toString('base64'), `Wrong checksum for block ${i}`);
    offset += size;
  }
  assert.equal(offset, installer.length, 'Block map does not cover the whole installer');
  console.log(`Verified ${name} (${installer.length} bytes, ${sizes.length} blocks), public update feed and MCP server.`);
}

try {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/verify-windows-release.cjs <directory>');
  verify(process.argv[2]);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
