'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DimSum, releaseUrlForDish, slim, CATALOG_URL } = require('../src/engine/dimsum');

const INDEX = { dishes: [
  { id: 'hk-dish-0001', name: { en: 'Classic Har Gow', zhHant: '蝦餃' }, jyutping: 'haa1 gaau2', image: { path: 'images/hk-dish-0001-classic-har-gow.png', alt: { en: 'Har gow in a steamer' } } },
  { id: 'hk-dish-0002', name: { en: 'Siu Mai' }, image: { path: 'images/hk-dish-0002-siu-mai.png' } },
  { id: 'bad' },
] };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

function fakeDownload(calls, { failImages = false, failIndex = false } = {}) {
  return async (url, dest) => {
    calls.push(url);
    if (url === CATALOG_URL) { if (failIndex) throw new Error('offline'); fs.writeFileSync(dest, JSON.stringify(INDEX)); return { sha256: 'abc' }; }
    if (failImages) throw new Error('HTTP 404');
    fs.writeFileSync(dest, PNG); return { sha256: 'def' };
  };
}

test('release volumes map dish numbers to the right part', () => {
  assert.match(releaseUrlForDish({ id: 'hk-dish-0995', image: 'images/a.png' }), /\/catalog-v1\/a\.png$/);
  assert.match(releaseUrlForDish({ id: 'hk-dish-0996', image: 'images/a.png' }), /\/catalog-v1-part-002\/a\.png$/);
  assert.match(releaseUrlForDish({ id: 'hk-dish-1986', image: 'images/a.png' }), /\/catalog-v1-part-003\/a\.png$/);
});

test('slim keeps only usable dishes', () => {
  const d = slim(INDEX);
  assert.equal(d.length, 2);
  assert.equal(d[1].alt, 'Photograph of Siu Mai');
});

test('pick caches the catalogue and picture in app data', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-'));
  const calls = [];
  const ds = new DimSum({ dataDir: dir, download: fakeDownload(calls) });
  const a = await ds.pick(() => 0);
  assert.equal(a.en, 'Classic Har Gow');
  assert.equal(a.yue, '蝦餃');
  assert.match(a.image, /^data:image\/png;base64,/);
  assert.equal(a.revision, 'sha256:abc');
  await ds.pick(() => 0);
  assert.equal(calls.length, 2, 'second pick uses the cache');
});

test('a missing public picture is reported, never filled in', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-'));
  const ds = new DimSum({ dataDir: dir, download: fakeDownload([], { failImages: true }) });
  const a = await ds.pick(() => 0.9);
  assert.equal(a.image, null);
  assert.equal(a.imageMissing, true);
  assert.equal(fs.readdirSync(path.join(dir, 'dimsum', 'images')).length, 0);
});

test('offline with an old cache still works, offline without one fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-'));
  let t = 0;
  await new DimSum({ dataDir: dir, download: fakeDownload([]), now: () => t }).catalog();
  t = 30 * 24 * 3600 * 1000;
  const c = await new DimSum({ dataDir: dir, download: fakeDownload([], { failIndex: true }), now: () => t }).catalog();
  assert.equal(c.dishes.length, 2);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-'));
  await assert.rejects(new DimSum({ dataDir: empty, download: fakeDownload([], { failIndex: true }) }).catalog());
});
