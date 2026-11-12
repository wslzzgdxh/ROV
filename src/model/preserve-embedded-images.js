const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const align4 = (length) => Math.ceil(length / 4) * 4;

function bytesOf(value, label) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  throw new TypeError(`${label} must be an ArrayBuffer or Uint8Array`);
}

/**
 * Replace exporter-reencoded images with original embedded bytes, in image order.
 * The supplied ROV has exactly one source image; no material/image remapping is
 * inferred. Counts must match. Existing BIN bytes and bufferViews stay untouched.
 */
export function restoreEmbeddedImages(exportedGlb, sourceImages) {
  const input = bytesOf(exportedGlb, 'exportedGlb');
  if (input.byteLength < 20) throw new Error('GLB is truncated');
  const header = new DataView(input.buffer, input.byteOffset, input.byteLength);
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2) {
    throw new Error('Expected a GLB 2.0 export');
  }
  if (header.getUint32(8, true) !== input.byteLength) throw new Error('GLB length does not match its header');
  const chunks = [];
  for (let offset = 12; offset < input.byteLength;) {
    if (offset + 8 > input.byteLength) throw new Error('Truncated GLB chunk header');
    const length = header.getUint32(offset, true), type = header.getUint32(offset + 4, true);
    if (length % 4 || offset + 8 + length > input.byteLength) throw new Error('Invalid GLB chunk length');
    chunks.push({ type, data: input.subarray(offset + 8, offset + 8 + length) });
    offset += 8 + length;
  }
  const jsonChunks = chunks.filter((chunk) => chunk.type === JSON_CHUNK);
  const binChunks = chunks.filter((chunk) => chunk.type === BIN_CHUNK);
  if (chunks[0]?.type !== JSON_CHUNK || jsonChunks.length !== 1 || binChunks.length !== 1) {
    throw new Error('Expected one JSON chunk followed by an embedded BIN chunk');
  }
  const document = JSON.parse(new TextDecoder().decode(jsonChunks[0].data).trim());
  if (!Array.isArray(sourceImages) || !Array.isArray(document.images) || sourceImages.length !== document.images.length) {
    throw new Error(`Image count mismatch: export has ${document.images?.length || 0}, source has ${sourceImages?.length ?? 'invalid'}`);
  }
  if (document.buffers?.length !== 1 || document.buffers[0].uri !== undefined) {
    throw new Error('Expected one embedded GLB buffer');
  }
  const originalBinary = binChunks[0].data;
  if (document.buffers[0].byteLength > originalBinary.byteLength) throw new Error('GLB buffer exceeds its BIN chunk');
  let binaryLength = originalBinary.byteLength;
  const images = sourceImages.map((image, index) => {
    const data = bytesOf(image?.data, `sourceImages[${index}].data`);
    if (!data.byteLength || typeof image.mimeType !== 'string' || !image.mimeType.startsWith('image/')) {
      throw new Error(`Invalid source image ${index}`);
    }
    const offset = align4(binaryLength);
    binaryLength = offset + data.byteLength;
    return { data, offset, mimeType: image.mimeType, name: image.name };
  });
  const binary = new Uint8Array(align4(binaryLength));
  binary.set(originalBinary);
  document.bufferViews ||= [];
  images.forEach((image, index) => {
    binary.set(image.data, image.offset);
    const view = document.bufferViews.push({ buffer: 0, byteOffset: image.offset, byteLength: image.data.byteLength }) - 1;
    const target = document.images[index];
    target.bufferView = view;
    target.mimeType = image.mimeType;
    if (image.name !== undefined) target.name = image.name;
    delete target.uri;
  });
  document.buffers[0].byteLength = binaryLength;
  const json = new TextEncoder().encode(JSON.stringify(document));
  const paddedJson = new Uint8Array(align4(json.byteLength)).fill(0x20);
  paddedJson.set(json);
  const outputChunks = chunks.map((chunk) => ({
    type: chunk.type,
    data: chunk.type === JSON_CHUNK ? paddedJson : chunk.type === BIN_CHUNK ? binary : chunk.data,
  }));
  const total = 12 + outputChunks.reduce((sum, chunk) => sum + 8 + chunk.data.byteLength, 0);
  const output = new Uint8Array(total), view = new DataView(output.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  let offset = 12;
  for (const chunk of outputChunks) {
    view.setUint32(offset, chunk.data.byteLength, true);
    view.setUint32(offset + 4, chunk.type, true);
    output.set(chunk.data, offset + 8);
    offset += 8 + chunk.data.byteLength;
  }
  return output.buffer;
}
