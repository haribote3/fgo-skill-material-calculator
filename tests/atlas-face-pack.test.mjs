import assert from 'node:assert/strict';
import {test} from 'node:test';
import {decodeAtlasFacePack, encodeAtlasFacePack} from '../dist/atlas-face-pack.js';

const filenames = ['f_02.png', 'f_01_group.png'];
const catalog = JSON.stringify({servants:{1:filenames}});
const faces = filenames.map((filename, i) => ({
  filename,
  sourceSha256: (i ? 'ab' : 'cd').repeat(32),
  feature: {hash:i ? '01'.repeat(32) : '0'.repeat(64), rgb:Array.from({length:192}, (_, n) => (n + i * 127) % 256)},
}));

test('Atlas face pack preserves every hash, color and source digest', async () => {
  const bytes = await encodeAtlasFacePack(catalog, faces);
  assert.deepEqual(await decodeAtlasFacePack(bytes.buffer, catalog, filenames), faces.toReversed());
});

test('Atlas face pack rejects mismatched, truncated or corrupt data', async () => {
  const bytes = await encodeAtlasFacePack(catalog, faces);
  await assert.rejects(decodeAtlasFacePack(bytes.buffer, '{}', filenames), /版が異なります/);
  await assert.rejects(decodeAtlasFacePack(bytes.buffer, catalog, ['f_3.png', filenames[0]]), /版が異なります/);
  await assert.rejects(decodeAtlasFacePack(bytes.slice(0, -1).buffer, catalog, filenames), /形式が異なります/);
  const corrupt = bytes.slice();
  corrupt[corrupt.length - 1] ^= 1;
  await assert.rejects(decodeAtlasFacePack(corrupt.buffer, catalog, filenames), /破損しています/);
});
