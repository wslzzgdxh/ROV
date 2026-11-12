#!/usr/bin/env node
// Actual GLB geometry and animation audit; reconstructed motors intentionally
// change topology. This does not claim preservation of all original triangles.
// node scripts/verify-operable-export.mjs [export.glb] [source.glb] [report.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadSourceScene } from '../tests/helpers/load-source-scene.js';
import { refineSourceScene } from '../src/model/refine-surface.js';
import { createSourceROV } from '../src/model/source-components.js';
import { installOperableMotors } from '../src/model/operable-motors.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const exportedPath = resolve(process.argv[2] || `${project}/output/operable/rov-operable-components.glb`);
const sourcePath = resolve(process.argv[3] || `${project}/rov3d模型.glb`);
const reportPath = resolve(process.argv[4] || `${project}/output/operable/export-audit.json`);
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function documentOf(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length) {
    throw new Error('Expected a complete GLB 2.0 document');
  }
  for (let offset = 12; offset < bytes.length;) {
    const size = bytes.readUInt32LE(offset);
    if (bytes.readUInt32LE(offset + 4) === 0x4e4f534a) return JSON.parse(bytes.toString('utf8', offset + 8, offset + 8 + size).trim());
    offset += size + 8;
  }
  throw new Error('GLB JSON chunk is missing');
}

function meshList(root) {
  const result = [];
  root.traverse((object) => { if (object.isMesh) result.push(object); });
  return result;
}

function triangles(mesh) {
  return (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
}

function compactAttribute(attribute) {
  if (!attribute.isInterleavedBufferAttribute) return attribute.array;
  const output = new attribute.data.array.constructor(attribute.count * attribute.itemSize);
  for (let vertex = 0; vertex < attribute.count; vertex++) {
    for (let component = 0; component < attribute.itemSize; component++) {
      output[vertex * attribute.itemSize + component] = attribute.data.array[vertex * attribute.data.stride + attribute.offset + component];
    }
  }
  return output;
}

function geometryIdentity(mesh) {
  const attributes = Object.fromEntries(Object.entries(mesh.geometry.attributes).sort(([a], [b]) => a.localeCompare(b))
    .map(([name, attribute]) => {
      const array = compactAttribute(attribute);
      return [name, { type: array.constructor.name, itemSize: attribute.itemSize, count: attribute.count,
        normalized: attribute.normalized, sha256: sha256(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)) }];
    }));
  const index = mesh.geometry.index;
  const indices = index ? Uint32Array.from({ length: index.count }, (_, i) => index.getX(i)) : null;
  return { attributes, index: indices ? { count: index.count, sha256: sha256(new Uint8Array(indices.buffer)) } : null };
}

function identities(root) {
  return meshList(root).map((mesh) => ({ name: mesh.name, ...geometryIdentity(mesh), matrixWorld: mesh.matrixWorld.toArray() }));
}

function ownerOf(object, key) {
  for (let node = object; node; node = node.parent) if (node.userData[key]) return node;
  return null;
}

function movingOwner(object) {
  for (let node = object; node; node = node.parent) if (node.userData.assemblyRole === 'moving') return node;
  return null;
}

function matrixDelta(a, b) {
  return Math.max(...a.elements.map((value, index) => Math.abs(value - b.elements[index])));
}

function materialTextureReferences(document) {
  const found = [];
  const visit = (value, path) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const at = `${path}.${key}`;
      if (/texture/i.test(key) && child !== null && child !== undefined) found.push(at);
      visit(child, at);
    }
  };
  (document.materials || []).forEach((material, index) => visit(material, `materials[${index}]`));
  return found;
}

function largeMotorBaselineEntry(component) {
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const arrayDigest = (array) => digest(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  const material = component.material.toJSON();
  delete material.metadata; delete material.uuid;
  const objects = [], meshes = [];
  component.group.traverse((object) => {
    objects.push({ name: object.name, parent: object.parent?.name ?? null, type: object.type,
      matrix: object.matrix.toArray(), matrixWorld: object.matrixWorld.toArray(),
      assemblyRole: object.userData.assemblyRole ?? null, partRole: object.userData.partRole ?? null });
    if (!object.isMesh) return;
    meshes.push({ name: object.name,
      attributes: Object.fromEntries(Object.entries(object.geometry.attributes).sort(([a], [b]) => a.localeCompare(b)).map(([name, attribute]) => [name, {
        arrayType: attribute.array.constructor.name, count: attribute.count, itemSize: attribute.itemSize,
        normalized: attribute.normalized, sha256: arrayDigest(attribute.array),
      }])),
      index: object.geometry.index ? { arrayType: object.geometry.index.array.constructor.name,
        count: object.geometry.index.count, sha256: arrayDigest(object.geometry.index.array) } : null,
      matrix: object.matrix.toArray(), matrixWorld: object.matrixWorld.toArray(),
      sourceMeshIndex: object.userData.sourceMeshIndex ?? null,
      sourceTriangleIdsSha256: object.userData.sourceTriangleIds ? digest(JSON.stringify(object.userData.sourceTriangleIds)) : null,
      sourceVertexIdsSha256: object.userData.sourceVertexIds ? digest(JSON.stringify(object.userData.sourceVertexIds)) : null,
      geometryOrigin: object.userData.geometryOrigin ?? null, partRole: object.userData.partRole ?? null,
    });
  });
  return { id: component.id, material, moving: { name: component.movingAssembly.name,
    axis: component.movingAssembly.userData.axis, pivot: component.movingAssembly.userData.pivot,
    restQuaternion: component.movingAssembly.userData.restQuaternion,
    rotationDirection: component.movingAssembly.userData.rotationDirection }, objects, meshes };
}

// Frozen source-face ranges for the user-directed lower/aft outlets.
// Expansion locks every face ID; the builder's current report is not the oracle.
const HULL_CAPS = [
  { motor: "motor-hull-front-left", center: [-0.35603224806650474, -0.00508211991645216, 0.2752581607316241], axis: [-0.883273562513484, -0.45111824887694324, -0.127750300566922],
    minAxial: -0.044, maxAxial: 0.001, faces: [
      455173, [455176, 455177], 455179, [455182, 455186], 455200, [455359, 455364], [455366, 455368], [455371, 455377],
      [455379, 455385], 455387, 456239, [456241, 456277], [456283, 456285], [456372, 456387], 456390, [456395, 456396],
      [456404, 456405], [497784, 497787], [497790, 497804], [497911, 497951], [497954, 497955], 497959, [497963, 498046], [498049, 498054],
      498056, [498060, 498061], 498063, [498067, 498205], [498207, 498211], 498213, 498216, 498224,
      498228, [498231, 498265], 498267, [498269, 498323], 498325, 498347, [498352, 498366], 498373,
      498376, [498748, 498806],
    ].flatMap((range) => Array.isArray(range) ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i) : [range]) },
  { motor: "motor-hull-front-right", center: [0.35603224806650474, -0.00508211991645216, 0.2752581607316241], axis: [0.883273562513484, -0.45111824887694324, -0.127750300566922],
    minAxial: -0.044, maxAxial: 0.001, faces: [
      317425, 317427, [317429, 317430], [317433, 317437], [317439, 317463], 317612, [317614, 317627], 317717,
      [317725, 317728], 317730, 317733, [317735, 317841], [317843, 317844], [317849, 317850], [317882, 317883], 317885,
      [317909, 317913], 317915, [317917, 317959], [317962, 317963], [318094, 318095], [319390, 319395], [319397, 319400], [319409, 319413],
      319415, 319417, [319419, 319422], [319424, 319425], [319589, 319591], [319593, 319599], 319601, [319603, 319637],
      [374314, 374349], 374351, [374353, 374454], [374457, 374467], [374469, 374470], [374475, 374476], 374516, [374521, 374623],
      374683, [374686, 374728], [374731, 374745], 374747, 374749, 375484, 375487, [375489, 375490],
      375498, [375500, 375502],
    ].flatMap((range) => Array.isArray(range) ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i) : [range]) },
  { motor: "motor-hull-rear-left", center: [-0.259, -0.114, -0.433], axis: [0, 0, -1],
    minAxial: -0.022, maxAxial: 0.001, faces: [
      148923, 148931, 148934, [148955, 148956], [148959, 148965], [148967, 148981], 149190, [149193, 149196],
      149198, 149204, 149208, 149210, [149269, 149270], [149272, 149286], 149289,
    ].flatMap((range) => Array.isArray(range) ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i) : [range]) },
  { motor: "motor-hull-rear-right", center: [0.259, -0.114, -0.433], axis: [0, 0, -1],
    minAxial: -0.022, maxAxial: 0.001, faces: [
      [9018, 9019], 9045, [9047, 9062], [9065, 9068], 9070, 14496, [14550, 14551], 14553,
      14556, [14562, 14576], 14582, 15411, [15413, 15419],
    ].flatMap((range) => Array.isArray(range) ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i) : [range]) },
];
const RESTORED_UPPER_CAP_FACES = [446902, 446903, 446904, 446905, 446906, 446907, 446908, 446909, 446910, 446913, 446914, 446922, 446923, 446924, 486191, 486193, 342064, 342081, 342082, 342084, 342085, 342086, 342088, 342090, 342091, 342114, 342115, 342117, 342135, 342138, 342144, 385912, 385915, 385916, 385917, 385918, 385919, 385921, 385928];

function auditHullApertures(hull, before, root, reconstruction) {
  const allowed = new Set(HULL_CAPS.flatMap((cap) => cap.faces));
  const actuallyRemoved = [];
  const meshes = meshList(hull.group);
  check(meshes.length === before.size, 'Hull mesh membership changed during motor reconstruction');
  for (const mesh of meshes) {
    const old = before.get(mesh.name);
    check(Boolean(old), `${mesh.name}: unexpected reconstructed hull surface`);
    if (!old) continue;
    check(matrixDelta(mesh.matrixWorld, old.matrixWorld) < 1e-12 && matrixDelta(mesh.matrix, old.matrix) < 1e-12,
      `${mesh.name}: hull placement changed during motor reconstruction`);
    const expectedIds = old.userData.sourceTriangleIds.filter((face) => !allowed.has(face));
    actuallyRemoved.push(...old.userData.sourceTriangleIds.filter((face) => allowed.has(face)));
    check(JSON.stringify(mesh.userData.sourceTriangleIds) === JSON.stringify(expectedIds), `${mesh.name}: hull lost or reordered non-cap faces`);
    const oldVertexOffsets = new Map(old.userData.sourceVertexIds.map((id, i) => [id, i]));
    check(JSON.stringify(Object.keys(mesh.geometry.attributes).sort()) === JSON.stringify(Object.keys(old.geometry.attributes).sort()),
      `${mesh.name}: hull attribute set changed`);
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
      const previous = old.geometry.attributes[name];
      if (!previous) continue;
      check(attribute.array.constructor === previous.array.constructor && attribute.itemSize === previous.itemSize
        && attribute.normalized === previous.normalized, `${mesh.name}: retained hull attribute layout changed`);
      const expectedBytes = new previous.array.constructor(attribute.array.length);
      mesh.userData.sourceVertexIds.forEach((id, i) => {
        const oldOffset = oldVertexOffsets.get(id);
        check(oldOffset !== undefined, `${mesh.name}: hull gained a reconstructed vertex`);
        expectedBytes.set(previous.array.subarray(oldOffset * previous.itemSize, (oldOffset + 1) * previous.itemSize), i * attribute.itemSize);
      });
      check(Buffer.from(expectedBytes.buffer).equals(Buffer.from(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength)),
        `${mesh.name}: retained hull ${name} attribute bytes changed`);
    }
    const oldFaceOffsets = new Map(old.userData.sourceTriangleIds.map((id, i) => [id, i]));
    let indicesEqual = true;
    expectedIds.forEach((id, i) => {
      for (let corner = 0; corner < 3; corner++) {
        const a = mesh.userData.sourceVertexIds[mesh.geometry.index.getX(i * 3 + corner)];
        const b = old.userData.sourceVertexIds[old.geometry.index.getX(oldFaceOffsets.get(id) * 3 + corner)];
        if (a !== b) indicesEqual = false;
      }
    });
    check(indicesEqual, `${mesh.name}: retained hull oriented triangles changed`);
  }
  check(JSON.stringify(actuallyRemoved.sort((a, b) => a - b)) === JSON.stringify([...allowed].sort((a, b) => a - b)),
    'The hull outlet exceptions must remove exactly the reviewed 1,296 source faces');
  const retainedHullFaces = new Set(meshes.flatMap((mesh) => mesh.userData.sourceTriangleIds));
  const formerUpperCapsRestored = RESTORED_UPPER_CAP_FACES.every((face) => retainedHullFaces.has(face));
  check(formerUpperCapsRestored, 'The former incorrect upper motor cap holes have not been restored');
  check(allowed.size === 1296, 'Unexpected reviewed hull outlet exception count');
  const scale = Math.max(...Object.values(root.userData.envelope));
  let maxCapAxialDistance = 0, maxCapVertexRadius = 0;
  for (const cap of HULL_CAPS) {
    const reportIds = reconstruction.motors.find((motor) => motor.componentId === cap.motor).removedSourceTriangles
      .filter((region) => before.has(region.regionName)).flatMap((region) => region.sourceTriangleIds).sort((a, b) => a - b);
    check(JSON.stringify(reportIds) === JSON.stringify(cap.faces), `${cap.motor}: reconstruction report misattributes hull cap removals`);
    const center = new THREE.Vector3(...cap.center), normal = new THREE.Vector3(...cap.axis).normalize();
    for (const id of cap.faces) {
      const old = [...before.values()].find((mesh) => mesh.userData.sourceTriangleIds.includes(id));
      check(Boolean(old), `${id}: reviewed cap source face missing before reconstruction`);
      if (!old) continue;
      const offset = old.userData.sourceTriangleIds.indexOf(id);
      const transform = new THREE.Matrix4().makeScale(1 / scale, 1 / scale, 1 / scale)
        .multiply(hull.group.matrixWorld.clone().invert()).multiply(old.matrixWorld);
      for (let corner = 0; corner < 3; corner++) {
        const point = new THREE.Vector3().fromBufferAttribute(old.geometry.attributes.position,
          old.geometry.index.getX(offset * 3 + corner)).applyMatrix4(transform).sub(center);
        const axial = point.dot(normal);
        const radius = point.addScaledVector(normal, -point.dot(normal)).length();
        maxCapAxialDistance = Math.max(maxCapAxialDistance, Math.abs(axial));
        maxCapVertexRadius = Math.max(maxCapVertexRadius, radius);
        check(axial > cap.minAxial && axial < cap.maxAxial && radius < 0.032, `${id}: hull exception lies outside its reviewed lower/aft sleeve aperture`);
      }
    }
  }
  return { approvedRemovedFaceCount: allowed.size, sourceFaceIds: HULL_CAPS.map(({ motor, faces }) => ({ motor, faces })),
    retainedAttributeBytesAndOrientedFacesChecked: true, formerUpperCapsRestored, maxCapAxialDistance, maxCapVertexRadius };
}

async function main() {
  const sourceBytes = readFileSync(sourcePath), exportedBytes = readFileSync(exportedPath);
  const document = documentOf(exportedBytes);
  for (const node of document.nodes || []) {
    if (node.extras?.assemblyRole === 'moving') {
      check(node.extras.pivot === undefined && Array.isArray(node.extras.shaftPivot),
        `${node.name}: motor pivot must use shaftPivot; extras.pivot is reserved by Three.js GLTFLoader`);
    }
  }
  check((document.images || []).length === 0 && (document.textures || []).length === 0, 'Operable export contains image or texture resources');
  check(materialTextureReferences(document).length === 0, 'Operable export materials reference textures');
  check((document.materials || []).length === 14, 'Operable export must retain fourteen independent component materials');

  const original = loadSourceScene(sourcePath);
  const originalBefore = identities(original);
  const originalTriangleCount = meshList(original).reduce((sum, mesh) => sum + triangles(mesh), 0);
  const refinement = refineSourceScene(original);
  const expected = createSourceROV(refinement.scene);
  expected.root.updateMatrixWorld(true);
  const nonMotorBefore = new Map(expected.components.filter((component) => !component.isMotor)
    .map((component) => [component.id, identities(component.group)]));
  const hull = expected.components.find((component) => component.id === 'hull');
  const hullBefore = new Map(meshList(hull.group).map((mesh) => {
    const copy = mesh.clone(false);
    copy.geometry = mesh.geometry.clone();
    copy.matrixWorld.copy(mesh.matrixWorld);
    return [mesh.name, copy];
  }));
  const reconstruction = installOperableMotors(expected);
  expected.root.updateMatrixWorld(true);
  check(JSON.stringify(identities(original)) === JSON.stringify(originalBefore), 'Building expected operable motors mutated the original source input');
  for (const component of expected.components.filter((component) => !component.isMotor && component.id !== 'hull')) {
    check(JSON.stringify(identities(component.group)) === JSON.stringify(nonMotorBefore.get(component.id)),
      `${component.id}: reconstruction altered a non-motor component`);
  }

  const largeMotorBaselinePath = `${project}/output/operable/placement-before/large-motors-baseline.json`;
  const largeMotorBaselineBytes = readFileSync(largeMotorBaselinePath);
  const largeMotorBaseline = JSON.parse(largeMotorBaselineBytes);
  const largeMotors = expected.components.filter((component) => component.id.startsWith('thruster-'));
  const approvedLargeMotorsUnchanged = largeMotors.length === 4
    && JSON.stringify(largeMotors.map(largeMotorBaselineEntry)) === JSON.stringify(largeMotorBaseline.components);
  check(approvedLargeMotorsUnchanged, 'The four approved large motors changed after correcting small-motor placement');

  const hullCapAudit = auditHullApertures(hull, hullBefore, expected.root, reconstruction);

  const buffer = exportedBytes.buffer.slice(exportedBytes.byteOffset, exportedBytes.byteOffset + exportedBytes.byteLength);
  const loaded = await new GLTFLoader().parseAsync(buffer, '');
  loaded.scene.updateMatrixWorld(true);
  const expectedMeshes = meshList(expected.root), actualMeshes = meshList(loaded.scene);
  const expectedByName = new Map(expectedMeshes.map((mesh) => [mesh.name, mesh]));
  const actualByName = new Map(actualMeshes.map((mesh) => [mesh.name, mesh]));
  check(expectedByName.size === expectedMeshes.length && actualByName.size === actualMeshes.length, 'Mesh names must uniquely identify source and reconstructed surfaces');
  check(expectedMeshes.length === actualMeshes.length, 'Export mesh count differs from the authored operable assembly');
  let geometryMatches = 0, maxRestMatrixDelta = 0;
  const componentIds = new Set(expected.components.map((component) => component.id));
  for (const [name, expectedMesh] of expectedByName) {
    const actual = actualByName.get(name);
    check(Boolean(actual), `Missing exported mesh: ${name}`);
    if (!actual) continue;
    const matches = JSON.stringify(geometryIdentity(expectedMesh)) === JSON.stringify(geometryIdentity(actual));
    check(matches, `${name}: exported attribute bytes or oriented index sequence differ from expected reconstructed geometry`);
    if (matches) geometryMatches++;
    const delta = matrixDelta(expectedMesh.matrixWorld, actual.matrixWorld);
    maxRestMatrixDelta = Math.max(maxRestMatrixDelta, delta);
    check(Number.isFinite(delta) && delta < 1e-10, `${name}: animated GLB rest transform differs by ${delta}`);
    const expectedOwner = ownerOf(expectedMesh, 'componentId')?.userData.componentId;
    const actualOwner = ownerOf(actual, 'componentId')?.userData.componentId;
    check(expectedOwner === actualOwner && componentIds.has(actualOwner), `${name}: exported component ownership differs`);
    check(!Array.isArray(actual.material) && Math.hypot(actual.material.color.r - expectedMesh.material.color.r,
      actual.material.color.g - expectedMesh.material.color.g, actual.material.color.b - expectedMesh.material.color.b) < 1e-7
      && Math.abs(actual.material.roughness - expectedMesh.material.roughness) < 1e-7
      && Math.abs(actual.material.metalness - expectedMesh.material.metalness) < 1e-7,
    `${name}: exported solid material differs from its authored component color/finish`);
  }
  for (const name of actualByName.keys()) check(expectedByName.has(name), `Unexpected exported mesh: ${name}`);

  const actualComponents = [], movingGroups = [];
  loaded.scene.traverse((object) => {
    if (object.userData.componentId) actualComponents.push(object);
    if (object.userData.assemblyRole === 'moving') movingGroups.push(object);
  });
  check(actualComponents.length === 14, 'Export must contain fourteen component groups');
  check(movingGroups.length === 8 && movingGroups.every((group) => group.userData.motionAvailable), 'All eight motors must contain an operable moving assembly');
  const materials = new Set();
  for (const component of actualComponents) {
    const members = meshList(component);
    const local = new Set(members.map((mesh) => mesh.material));
    check(local.size === 1 && members.length > 0, `${component.name}: component must own one material across all descendant meshes`);
    for (const material of local) {
      check(!Array.isArray(material) && !material.vertexColors, `${component.name}: inherited vertex colors or multiple materials`);
      check(!materials.has(material), `${component.name}: shares a material with another component`);
      materials.add(material);
    }
  }
  check(materials.size === 14, 'Actual loaded scene does not have fourteen exclusive materials');
  for (const moving of movingGroups) {
    const expectedMoving = expected.components.find((component) => component.id === moving.userData.ownerComponentId)?.movingAssembly;
    check(Boolean(expectedMoving), `${moving.name}: no corresponding authored motor`);
    if (expectedMoving) {
      for (const key of ['axis', 'restQuaternion']) {
        check(JSON.stringify(moving.userData[key]) === JSON.stringify(expectedMoving.userData[key]), `${moving.name}: ${key} differs from its authored shaft`);
      }
      check(JSON.stringify(moving.userData.shaftPivot) === JSON.stringify(expectedMoving.userData.pivot), `${moving.name}: shaftPivot differs from its authored axis origin`);
      check(moving.pivot === null, `${moving.name}: reserved pivot metadata caused GLTFLoader to rewrite node transforms`);
      check(moving.userData.rotationDirection === expectedMoving.userData.rotationDirection, `${moving.name}: shaft rotation direction differs`);
    }
    const roleGroups = new Map();
    moving.traverse((object) => { if (!object.isMesh && object.userData.partRole) roleGroups.set(object.userData.partRole, object); });
    for (const role of ['shaft', 'hub', 'blades']) check(roleGroups.has(role) && meshList(roleGroups.get(role)).length > 0, `${moving.name}: missing linked ${role}`);
    check(meshList(moving).filter((mesh) => mesh.userData.partRole === 'blade').length === 4, `${moving.name}: expected four blade surfaces`);
    check(moving.userData.separationStatus === 'reconstructed', `${moving.name}: export hides the reconstructed origin`);
  }

  for (const cap of HULL_CAPS) {
    const moving = movingGroups.find((group) => group.userData.ownerComponentId === cap.motor);
    if (!moving) { check(false, `${cap.motor}: missing corrected outlet`); continue; }
    const scale = Math.max(...Object.values(expected.root.userData.envelope));
    const axis = new THREE.Vector3().fromArray(moving.userData.axis);
    const center = new THREE.Vector3().fromArray(moving.userData.shaftPivot).multiplyScalar(1 / scale);
    check(center.distanceTo(new THREE.Vector3(...cap.center)) < 1e-12
      && axis.distanceTo(new THREE.Vector3(...cap.axis)) < 1e-12, `${cap.motor}: corrected outlet axis or position changed`);
    check(moving.userData.axisSource === 'user-directed-layout', `${cap.motor}: outlet layout provenance is absent`);
    check(cap.motor.includes('front') ? (center.y < 0 && Math.abs(center.x) > 0.35 && axis.y < -0.45)
      : (axis.equals(new THREE.Vector3(0, 0, -1)) && center.z < -0.43), `${cap.motor}: propeller does not face its lower/aft outlet`);
  }

  check(loaded.animations.length === 1, 'Expected one loopable all-motor animation');
  const clip = loaded.animations[0];
  const targets = new Set();
  if (clip) {
    check(clip.tracks.length === 8, 'Animation must have exactly eight tracks');
    check(clip.duration > 0 && Number.isFinite(clip.duration), 'Animation duration is invalid');
    for (const track of clip.tracks) {
      const binding = THREE.PropertyBinding.parseTrackName(track.name);
      const target = THREE.PropertyBinding.findNode(loaded.scene, binding.nodeName);
      check(binding.propertyName === 'quaternion' && movingGroups.includes(target), `${track.name}: animation targets a fixed or non-rotational property`);
      targets.add(target);
      check(track.times.length >= 5, `${track.name}: full-turn quaternion animation lacks intermediate keys`);
      const first = new THREE.Quaternion().fromArray(track.values, 0);
      const last = new THREE.Quaternion().fromArray(track.values, track.values.length - 4);
      check(Math.abs(Math.abs(first.dot(last)) - 1) < 1e-6, `${track.name}: animation endpoints do not form a loop`);
    }
    check(targets.size === 8 && movingGroups.every((group) => targets.has(group)), 'Animation does not uniquely target every motor');
  }
  const restMatrices = new Map(actualMeshes.map((mesh) => [mesh, mesh.matrixWorld.clone()]));
  let maxAnimatedMatrixDelta = 0, maxAxisRadiusDelta = 0, maxFixedMatrixDelta = 0;
  const sampledTimes = [];
  if (clip && clip.duration > 0 && targets.size === 8 && !targets.has(null)) {
    const mixer = new THREE.AnimationMixer(loaded.scene);
    const action = mixer.clipAction(clip).play();
    for (const phase of [0.137, 0.417, 0.731]) {
      const time = clip.duration * phase;
      sampledTimes.push(time);
      mixer.setTime(time);
      loaded.scene.updateMatrixWorld(true);
      for (const moving of movingGroups) {
        const axis = new THREE.Vector3().fromArray(moving.userData.axis).normalize();
        const rest = new THREE.Quaternion().fromArray(moving.userData.restQuaternion);
        const angle = phase * Math.PI * 2 * (moving.userData.rotationDirection === -1 ? -1 : 1);
        const expectedQuaternion = new THREE.Quaternion().setFromAxisAngle(axis, angle).multiply(rest);
        check(Math.abs(Math.abs(expectedQuaternion.dot(moving.quaternion)) - 1) < 1e-6,
          `${moving.name}: actual GLB playback does not follow its parent-local shaft axis at ${time}s`);
      }
      for (const mesh of actualMeshes) {
        const moving = movingOwner(mesh);
        if (!moving) {
          const delta = matrixDelta(mesh.matrixWorld, restMatrices.get(mesh));
          maxFixedMatrixDelta = Math.max(maxFixedMatrixDelta, delta);
          check(delta < 1e-10, `${mesh.name}: fixed surface moved during actual GLB playback`);
          continue;
        }
        const worldAxis = new THREE.Vector3().fromArray(moving.userData.axis).transformDirection(moving.parent.matrixWorld);
        const worldPivot = moving.parent.localToWorld(new THREE.Vector3().fromArray(moving.userData.shaftPivot));
        const angle = phase * Math.PI * 2 * (moving.userData.rotationDirection === -1 ? -1 : 1);
        const expectedMatrix = new THREE.Matrix4().makeTranslation(...worldPivot.toArray())
          .multiply(new THREE.Matrix4().makeRotationAxis(worldAxis, angle))
          .multiply(new THREE.Matrix4().makeTranslation(...worldPivot.clone().negate().toArray()))
          .multiply(restMatrices.get(mesh));
        const delta = matrixDelta(mesh.matrixWorld, expectedMatrix);
        maxAnimatedMatrixDelta = Math.max(maxAnimatedMatrixDelta, delta);
        check(delta < 2e-6, `${mesh.name}: blade/shaft linkage differs from expected rotation`);
        const local = new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 0);
        const before = local.clone().applyMatrix4(restMatrices.get(mesh)).sub(worldPivot);
        const after = local.clone().applyMatrix4(mesh.matrixWorld).sub(worldPivot);
        const radiusDelta = Math.abs(before.clone().cross(worldAxis).length() - after.clone().cross(worldAxis).length());
        maxAxisRadiusDelta = Math.max(maxAxisRadiusDelta, radiusDelta);
        check(radiusDelta < 2e-7, `${mesh.name}: animated vertex changed its distance to the shaft axis`);
      }
    }
    action.stop();
    loaded.scene.updateMatrixWorld(true);
    for (const mesh of actualMeshes) check(matrixDelta(mesh.matrixWorld, restMatrices.get(mesh)) < 1e-10, `${mesh.name}: stopping animation did not restore rest pose`);
  }

  const retainedSourceFaces = new Set();
  let reconstructedTriangleCount = 0;
  for (const mesh of expectedMeshes) {
    if (mesh.userData.sourceTriangleIds) {
      for (const face of mesh.userData.sourceTriangleIds) retainedSourceFaces.add(`${mesh.userData.sourceMeshIndex}/${face}`);
    } else reconstructedTriangleCount += triangles(mesh);
  }
  const report = {
    verified: failures.length === 0, checkedAt: new Date().toISOString(),
    geometryPolicy: 'reconstructed-operable-assemblies', expectedRefined: true,
    note: 'The original surface is refined first; fused motor internals are then replaced or supplemented with explicit operable geometry. Original triangle completeness and original position identity are not claimed.',
    source: { path: sourcePath, sha256: sha256(sourceBytes), originalTriangleCount },
    exported: { path: exportedPath, sha256: sha256(exportedBytes), bytes: exportedBytes.length },
    comparison: 'Actual GLTFLoader meshes compared by attribute bytes, oriented index sequence, component ownership and world rest matrices against the authored operable assembly; actual quaternion animation evaluated with AnimationMixer.',
    sourceRefinement: { applied: true, audits: refinement.audits },
    reconstruction: { retainedSourceTriangleCount: retainedSourceFaces.size,
      removedSourceTriangleCount: originalTriangleCount - retainedSourceFaces.size, reconstructedTriangleCount,
      reportedSummary: expected.root.userData.operableMotors || null },
    largeMotorBaseline: { path: largeMotorBaselinePath, sha256: sha256(largeMotorBaselineBytes),
      componentCount: largeMotors.length, exactGeometryMaterialsHierarchyAndPlacementMatch: approvedLargeMotorsUnchanged },
    originalInputUnchanged: JSON.stringify(identities(original)) === JSON.stringify(originalBefore),
    nonMotorComponentCount: nonMotorBefore.size, fullyUnchangedNonMotorComponentCount: 5, hullCapAudit,
    expectedMeshCount: expectedMeshes.length, exportedMeshCount: actualMeshes.length, matchingGeometryCount: geometryMatches,
    expectedTriangleCount: expectedMeshes.reduce((sum, mesh) => sum + triangles(mesh), 0),
    exportedTriangleCount: actualMeshes.reduce((sum, mesh) => sum + triangles(mesh), 0),
    maxRestMatrixDelta, componentCount: actualComponents.length, motorCount: movingGroups.length,
    materialCount: materials.size, textures: (document.textures || []).length, images: (document.images || []).length,
    animation: { clipCount: loaded.animations.length, trackCount: clip?.tracks.length ?? 0, duration: clip?.duration ?? 0,
      targetCount: targets.size, sampledTimes, maxAnimatedMatrixDelta, maxAxisRadiusDelta, maxFixedMatrixDelta },
    failures,
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`${report.verified ? 'PASS' : 'FAIL'}: ${report.exportedTriangleCount.toLocaleString('en-US')} operable triangles; ${geometryMatches}/${expectedMeshes.length} geometry matches; ${movingGroups.length} motors; ${clip?.tracks.length ?? 0} animated quaternion tracks; rest matrix delta ${maxRestMatrixDelta}; fixed animation delta ${maxFixedMatrixDelta}.`);
  console.log('Geometry policy: refined source plus reconstructed motor internals; original complete-triangle preservation is not claimed.');
  console.log(`Audit: ${reportPath}`);
  for (const failure of failures) console.error(`- ${failure}`);
  if (!report.verified) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Operable export audit failed: ${error.stack || error.message}`);
  process.exitCode = 1;
});
