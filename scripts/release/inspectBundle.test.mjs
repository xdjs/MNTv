import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bundleKind, inspectBundle } from './inspectBundle.mjs';

const stagingApi = 'fetch("https://musicnerd-api-staging.vercel.app"+path)';
const productionApi = 'fetch("https://api.musicnerd.net"+path); throw Error("Unexpected Stories artist"); invoke("recording-artists")';
const serverSwitch = 'localStorage.getItem("mntv:stories-environment");label="API environment"';

function bundle(...scripts) {
  const dir = mkdtempSync(join(tmpdir(), 'mntv-bundle-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<script src="/assets/index.js"></script>');
  scripts.forEach((code, index) => writeFileSync(join(dir, 'assets', `chunk-${index}.js`), code));
  return dir;
}

test('a public bundle is production-only', () => {
  assert.deepEqual(inspectBundle(bundle(productionApi), 'public'), []);
  assert.deepEqual(inspectBundle(bundle(productionApi, stagingApi), 'public'),
    ['assets/chunk-1.js contains the staging Music Nerd API (musicnerd-api-staging)']);
  assert.deepEqual(inspectBundle(bundle(productionApi,'host==="staging.mntv.musicnerd.net"'), 'public'),
    ['assets/chunk-1.js contains the staging TV host (staging.mntv.musicnerd.net)']);
  assert.equal(inspectBundle(bundle(productionApi,serverSwitch), 'public').length, 2);
  assert.ok(inspectBundle(bundle('fetch("https://api.musicnerd.net/photo")'), 'public').length);
  assert.ok(inspectBundle(bundle(productionApi, "1347421223:1460045044:QZARB1844151"), 'public').length);
});

test('a staging or preview bundle may read staging but has no switch', () => {
  assert.deepEqual(inspectBundle(bundle(stagingApi), 'review'), []);
  assert.deepEqual(inspectBundle(bundle(stagingApi, serverSwitch), 'review'), [
    'assets/chunk-1.js contains the server switch setting (mntv:stories-environment)',
    'assets/chunk-1.js contains the server switch control (API environment)',
  ]);
});

test('an internal bundle carries both APIs and the switch, so a public build cannot be archived as internal', () => {
  assert.deepEqual(inspectBundle(bundle(stagingApi, productionApi, serverSwitch), 'internal'), []);
  assert.deepEqual(inspectBundle(bundle(productionApi), 'internal'), [
    'missing the staging Music Nerd API (musicnerd-api-staging)',
    'missing the server switch setting (mntv:stories-environment)',
    'missing the server switch control (API environment)',
  ]);
});

test('the kind follows the same rule as the app', () => {
  assert.equal(bundleKind('production', {}), 'public');
  assert.equal(bundleKind('production', { VERCEL_ENV: 'production' }), 'public');
  assert.equal(bundleKind('production', { VERCEL_TARGET_ENV: 'staging', VERCEL_ENV: 'preview' }), 'review');
  assert.equal(bundleKind('production', { VERCEL_ENV: 'preview' }), 'review');
  assert.equal(bundleKind('staging', {}), 'review');
  assert.equal(bundleKind('internal', { VERCEL_ENV: 'production' }), 'internal');
  assert.throws(() => inspectBundle(bundle(), 'other'), /Unknown bundle kind/);
});
