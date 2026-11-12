import { readFileSync } from 'node:fs';
import * as THREE from 'three';

/** Load this embedded static GLB's original geometry without DOM/image decoding. */
export function loadSourceScene(path = new URL('../../rov3d模型.glb', import.meta.url)) {
  const file = readFileSync(path);
  if (file.toString('ascii', 0, 4) !== 'glTF' || file.readUInt32LE(4) !== 2) {
    throw new Error('Expected a GLB 2.0 file');
  }
  if (file.readUInt32LE(8) !== file.length) throw new Error('Truncated GLB file');
  let document, binary;
  for (let offset = 12; offset < file.length;) {
    const length = file.readUInt32LE(offset);
    const type = file.readUInt32LE(offset + 4);
    const chunk = file.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) document = JSON.parse(chunk.toString('utf8').trim());
    if (type === 0x004e4942) binary = chunk;
    offset += length + 8;
  }
  if (!document || !binary) throw new Error('GLB must contain JSON and binary chunks');
  const constructors = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  const widths = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  const attributes = new Map();
  function accessor(index) {
    if (attributes.has(index)) return attributes.get(index);
    const data = document.accessors[index];
    if (data.sparse) throw new Error('This fixture loader does not support sparse accessors');
    const view = document.bufferViews[data.bufferView];
    if (view.buffer !== 0) throw new Error('Expected one embedded binary buffer');
    const Type = constructors[data.componentType];
    const width = widths[data.type];
    if (!Type || !width) throw new Error('Unsupported accessor type');
    const array = new Type(data.count * width);
    const bytes = new Uint8Array(array.buffer);
    const itemBytes = Type.BYTES_PER_ELEMENT * width;
    const stride = view.byteStride || itemBytes;
    const start = (view.byteOffset || 0) + (data.byteOffset || 0);
    // Copy bytes directly, including UV seams and normal bit patterns.
    for (let i = 0; i < data.count; i++) {
      bytes.set(binary.subarray(start + i * stride, start + i * stride + itemBytes), i * itemBytes);
    }
    const result = new THREE.BufferAttribute(array, width, Boolean(data.normalized));
    attributes.set(index, result);
    return result;
  }
  const attributeNames = { POSITION: 'position', NORMAL: 'normal', TANGENT: 'tangent', TEXCOORD_0: 'uv', TEXCOORD_1: 'uv1', COLOR_0: 'color', JOINTS_0: 'skinIndex', WEIGHTS_0: 'skinWeight' };
  const materials = (document.materials || [{}]).map((data) => {
    const pbr = data.pbrMetallicRoughness || {};
    const material = new THREE.MeshStandardMaterial({
      metalness: pbr.metallicFactor ?? 1,
      roughness: pbr.roughnessFactor ?? 1,
      side: data.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    material.name = data.name || '';
    if (pbr.baseColorFactor) {
      material.color.fromArray(pbr.baseColorFactor);
      material.opacity = pbr.baseColorFactor[3];
    }
    return material;
  });
  function buildNode(index) {
    const data = document.nodes[index];
    if (data.skin !== undefined) throw new Error('Expected a static unskinned source');
    const group = new THREE.Group();
    group.name = data.name || `source-node-${index}`;
    if (data.matrix) {
      group.matrix.fromArray(data.matrix);
      group.matrix.decompose(group.position, group.quaternion, group.scale);
    } else {
      if (data.translation) group.position.fromArray(data.translation);
      if (data.rotation) group.quaternion.fromArray(data.rotation);
      if (data.scale) group.scale.fromArray(data.scale);
    }
    if (data.mesh !== undefined) {
      const mesh = document.meshes[data.mesh];
      mesh.primitives.forEach((primitive, i) => {
        if ((primitive.mode ?? 4) !== 4) throw new Error('Expected triangle primitives');
        const geometry = new THREE.BufferGeometry();
        for (const [name, id] of Object.entries(primitive.attributes)) {
          if (!attributeNames[name]) throw new Error(`Unsupported fixture attribute ${name}`);
          geometry.setAttribute(attributeNames[name], accessor(id));
        }
        if (primitive.indices !== undefined) geometry.setIndex(accessor(primitive.indices));
        const object = new THREE.Mesh(geometry, materials[primitive.material ?? 0]);
        object.name = `${mesh.name || `source-mesh-${data.mesh}`}-${i}`;
        group.add(object);
      });
    }
    for (const child of data.children || []) group.add(buildNode(child));
    return group;
  }
  const scene = new THREE.Scene();
  for (const index of document.scenes[document.scene || 0].nodes) scene.add(buildNode(index));
  scene.updateMatrixWorld(true);
  return scene;
}
