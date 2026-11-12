import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { restoreEmbeddedImages } from '../src/model/preserve-embedded-images.js';

function unpack(input) {
  const bytes = Buffer.from(input);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  let document, binary;
  for (let offset = 12; offset < bytes.length;) {
    const length = bytes.readUInt32LE(offset), type = bytes.readUInt32LE(offset + 4);
    assert.equal(length % 4, 0);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) document = JSON.parse(data.toString('utf8').trim());
    if (type === 0x004e4942) binary = data;
    offset += length + 8;
  }
  return { document, binary };
}

// Keep the real model's geometry, but substitute a valid tiny PNG as an exporter
// image fixture. Restoration must recover the actual 4K JPEG, including its MIME.
const source = unpack(readFileSync(new URL('../rov3d模型.glb', import.meta.url)));
const imageView = source.document.bufferViews[source.document.images[0].bufferView];
const originalJpeg = source.binary.subarray(imageView.byteOffset || 0, (imageView.byteOffset || 0) + imageView.byteLength);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=', 'base64');
const fixtureDocument = structuredClone(source.document);
const pngOffset = source.binary.length;
fixtureDocument.images[0] = { mimeType: 'image/png', bufferView: fixtureDocument.bufferViews.length };
fixtureDocument.bufferViews.push({ buffer: 0, byteOffset: pngOffset, byteLength: png.length });
fixtureDocument.buffers[0].byteLength = pngOffset + png.length;
const jsonBytes = Buffer.from(JSON.stringify(fixtureDocument));
const json = Buffer.alloc(Math.ceil(jsonBytes.length / 4) * 4, 0x20);
jsonBytes.copy(json);
const binary = Buffer.alloc(Math.ceil((pngOffset + png.length) / 4) * 4);
source.binary.copy(binary);
png.copy(binary, pngOffset);
const fixture = Buffer.alloc(12 + 8 + json.length + 8 + binary.length);
fixture.write('glTF', 0);
fixture.writeUInt32LE(2, 4);
fixture.writeUInt32LE(fixture.length, 8);
fixture.writeUInt32LE(json.length, 12);
fixture.writeUInt32LE(0x4e4f534a, 16);
json.copy(fixture, 20);
fixture.writeUInt32LE(binary.length, 20 + json.length);
fixture.writeUInt32LE(0x004e4942, 24 + json.length);
binary.copy(fixture, 28 + json.length);

function imageBytes(model) {
  const view = model.document.bufferViews[model.document.images[0].bufferView];
  assert.equal(view.byteOffset % 4, 0);
  return model.binary.subarray(view.byteOffset, view.byteOffset + view.byteLength);
}

test('real GLB restores exact original JPEG bytes without changing any geometry accessor', () => {
  const inputBefore = Buffer.from(fixture);
  const restored = unpack(restoreEmbeddedImages(fixture, [{
    data: originalJpeg.buffer.slice(originalJpeg.byteOffset, originalJpeg.byteOffset + originalJpeg.byteLength),
    mimeType: 'image/jpeg', name: 'original-camera-texture.jpg',
  }]));
  assert.deepEqual(imageBytes(restored), originalJpeg);
  assert.equal(restored.document.images[0].mimeType, 'image/jpeg');
  assert.equal(restored.document.images[0].name, 'original-camera-texture.jpg');
  assert.ok(restored.document.images[0].bufferView >= fixtureDocument.bufferViews.length);
  assert.deepEqual(restored.binary.subarray(0, binary.length), binary, 'existing BIN bytes changed');
  assert.deepEqual(restored.document.bufferViews.slice(0, fixtureDocument.bufferViews.length), fixtureDocument.bufferViews);
  for (const key of ['accessors', 'meshes', 'nodes', 'scenes', 'materials', 'textures']) {
    assert.deepEqual(restored.document[key], fixtureDocument[key], `${key} metadata changed`);
  }
  for (const accessor of source.document.accessors) {
    const view = source.document.bufferViews[accessor.bufferView];
    const start = view.byteOffset || 0, end = start + view.byteLength;
    assert.deepEqual(restored.binary.subarray(start, end), source.binary.subarray(start, end), 'geometry accessor bytes changed');
  }
  assert.ok(restored.document.buffers[0].byteLength <= restored.binary.length);
  assert.ok(restored.binary.length - restored.document.buffers[0].byteLength < 4);
  assert.deepEqual(fixture, inputBefore, 'input export was mutated');
});

test('image count mismatches fail and Uint8Array subviews retain only their image bytes', () => {
  assert.throws(() => restoreEmbeddedImages(fixture, []), /Image count mismatch/);
  assert.throws(() => restoreEmbeddedImages(fixture, [{}, {}]), /Image count mismatch/);
  const padded = new Uint8Array(originalJpeg.length + 12).fill(0x55);
  padded.set(originalJpeg, 5);
  const restored = unpack(restoreEmbeddedImages(fixture, [{
    data: padded.subarray(5, 5 + originalJpeg.length), mimeType: 'image/jpeg',
  }]));
  assert.deepEqual(imageBytes(restored), originalJpeg);
});
