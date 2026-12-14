import { FEATURE_VERSION, type Feature } from './recognition-core.js';

export type PackedFace = {filename: string; sourceSha256: string; feature: Feature};

// Bump the format version when the reference image crop or resampling changes.
const signature = new TextEncoder().encode(`FGO-ATLAS-FACE-1\0${FEATURE_VERSION}\0`);
const shaBytes = 32;
const rgbBytes = 192;
const hashBytes = 8;
const recordBytes = shaBytes + hashBytes + rgbBytes;
const headerBytes = signature.length + shaBytes * 2;
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const digest = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const catalogDigest = (catalogText: string, filenames: string[]) =>
  digest(new TextEncoder().encode(catalogText + '\0' + JSON.stringify(filenames)));

export async function encodeAtlasFacePack(catalogText: string, faces: readonly PackedFace[]) {
  const sorted = [...faces].sort((a, b) => a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0);
  const bytes = new Uint8Array(headerBytes + recordBytes * sorted.length);
  const records = bytes.subarray(headerBytes);
  for (const [i, {filename, sourceSha256, feature}] of sorted.entries()) {
    if (filename === sorted[i - 1]?.filename || !/^[0-9a-f]{64}$/.test(sourceSha256) ||
        !/^0[01]{63}$/.test(feature.hash) || feature.rgb.length !== rgbBytes ||
        feature.rgb.some(value => !Number.isInteger(value) || value < 0 || value > 255))
      throw new Error(`顔見本の特徴量を確認できませんでした: ${filename}`);
    const offset = i * recordBytes;
    for (let j = 0; j < shaBytes; j++)
      records[offset + j] = Number.parseInt(sourceSha256.slice(j * 2, j * 2 + 2), 16);
    for (let j = 0; j < hashBytes; j++)
      records[offset + shaBytes + j] = Number.parseInt(feature.hash.slice(j * 8, j * 8 + 8), 2);
    records.set(feature.rgb, offset + shaBytes + hashBytes);
  }
  bytes.set(signature);
  bytes.set(await catalogDigest(catalogText, sorted.map(face => face.filename)), signature.length);
  bytes.set(await digest(records), signature.length + shaBytes);
  return bytes;
}

export async function decodeAtlasFacePack(buffer: ArrayBuffer, catalogText: string, filenames: Iterable<string>) {
  const sorted = [...filenames].sort();
  const bytes = new Uint8Array(buffer);
  if (bytes.length !== headerBytes + recordBytes * sorted.length ||
      !equal(bytes.subarray(0, signature.length), signature))
    throw new Error('顔見本の特徴量の形式が異なります。');
  if (!equal(bytes.subarray(signature.length, signature.length + shaBytes), await catalogDigest(catalogText, sorted)))
    throw new Error('顔見本の一覧と特徴量の版が異なります。');
  const records = bytes.subarray(headerBytes);
  if (!equal(bytes.subarray(signature.length + shaBytes, headerBytes), await digest(records)))
    throw new Error('顔見本の特徴量が破損しています。');
  return sorted.map((filename, i): PackedFace => {
    const offset = i * recordBytes;
    const hashStart = offset + shaBytes, rgbStart = hashStart + hashBytes;
    if (records[hashStart] >= 128) throw new Error('顔見本のハッシュが不正です。');
    return {
      filename,
      sourceSha256: Array.from(records.subarray(offset, hashStart), byte => byte.toString(16).padStart(2, '0')).join(''),
      feature: {
        hash: Array.from(records.subarray(hashStart, rgbStart), byte => byte.toString(2).padStart(8, '0')).join(''),
        rgb: Array.from(records.subarray(rgbStart, offset + recordBytes)),
      },
    };
  });
}
