import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { loadSourceScene } from './helpers/load-source-scene.js';
import { refineSourceScene } from '../src/model/refine-surface.js';
import { createSourceROV } from '../src/model/source-components.js';
import { installOperableMotors } from '../src/model/operable-motors.js';
import { createMotorMotion } from '../src/motor-motion.js';
import { createMotorAnimationClip, prepareAnimatedExport } from '../src/model/motor-animation.js';

function meshList(root) {
  const meshes = [];
  root.traverse((object) => { if (object.isMesh) meshes.push(object); });
  return meshes;
}

function hash(array) {
  return createHash('sha256').update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)).digest('hex');
}

function geometrySnapshot(mesh) {
  return {
    attributes: Object.fromEntries(Object.entries(mesh.geometry.attributes).map(([name, attribute]) => [name, {
      hash: hash(attribute.array), count: attribute.count, itemSize: attribute.itemSize, normalized: attribute.normalized,
    }])),
    index: mesh.geometry.index ? hash(mesh.geometry.index.array) : null,
    matrix: mesh.matrix.toArray(), world: mesh.matrixWorld.toArray(),
  };
}

function sceneSnapshot(root) {
  return meshList(root).map((mesh) => ({ name: mesh.name, ...geometrySnapshot(mesh) }));
}

function matrixClose(actual, expected, message, tolerance = 1e-10) {
  actual.elements.forEach((value, index) => {
    assert.ok(Math.abs(value - expected.elements[index]) < tolerance, `${message}: matrix element ${index}`);
  });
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
const HULL_CAP_FACES = Object.fromEntries(HULL_CAPS.map((cap) => [cap.motor, cap.faces]));
const CAP_PLANES = Object.fromEntries(HULL_CAPS.map((cap) => [cap.motor, { ...cap, normal: cap.axis }]));

const source = loadSourceScene();
const originalSnapshot = sceneSnapshot(source);
const refinement = refineSourceScene(source);
const refinedSnapshot = sceneSnapshot(refinement.scene);
const rebuilt = createSourceROV(refinement.scene);
const { root, components } = rebuilt;
root.updateMatrixWorld(true);
const nonMotorBefore = new Map(components.filter((component) => !component.isMotor)
  .map((component) => [component.id, sceneSnapshot(component.group)]));
const hull = components.find((component) => component.id === 'hull');
const hullBefore = new Map(meshList(hull.group).map((mesh) => {
  const copy = mesh.clone(false);
  copy.geometry = mesh.geometry.clone();
  copy.matrixWorld.copy(mesh.matrixWorld);
  return [mesh.name, copy];
}));
const priorAssemblies = new Map(components.filter((component) => component.isMotor)
  .map((component) => [component.id, { fixed: component.fixedAssembly, moving: component.movingAssembly }]));
const reconstruction = installOperableMotors(rebuilt);
root.updateMatrixWorld(true);
const motors = components.filter((component) => component.isMotor);
const allMeshes = meshList(root);
const restMatrices = new Map(allMeshes.map((mesh) => [mesh, mesh.matrixWorld.clone()]));

test('the four approved large motors exactly retain their pre-correction geometry, material, hierarchy and shaft placement', () => {
  const baseline = JSON.parse(readFileSync(new URL('../output/operable/placement-before/large-motors-baseline.json', import.meta.url), 'utf8'));
  const large = components.filter((component) => component.id.startsWith('thruster-'));
  assert.equal(large.length, 4);
  assert.deepEqual(JSON.parse(JSON.stringify(large.map(largeMotorBaselineEntry))), baseline.components,
    'A small-motor correction changed an already approved large-motor surface or placement');
});

test('eight operable motors have a shared shaft, hub and blade rotation group', () => {
  assert.equal(components.length, 14);
  assert.equal(motors.length, 8);
  assert.equal(root.userData.motionReadyMotorCount, 8);
  assert.doesNotThrow(() => JSON.stringify(reconstruction), 'reconstruction report must remain serializable');
  for (const component of motors) {
    const fixed = component.fixedAssembly, moving = component.movingAssembly;
    assert.equal(fixed, priorAssemblies.get(component.id).fixed);
    assert.equal(moving, priorAssemblies.get(component.id).moving);
    assert.equal(fixed.parent, component.group);
    assert.equal(moving.parent, component.group);
    assert.equal(moving.userData.motionAvailable, true);
    assert.equal(moving.userData.geometryAvailable, true);
    assert.equal(moving.userData.separationStatus, 'reconstructed');
    assert.equal(moving.userData.geometryOrigin, 'reconstructed-operable-rotor');
    assert.deepEqual(moving.position.toArray(), moving.userData.pivot);
    assert.ok(Math.abs(new THREE.Vector3().fromArray(moving.userData.axis).length() - 1) < 1e-12);
    assert.ok(moving.quaternion.angleTo(new THREE.Quaternion().fromArray(moving.userData.restQuaternion)) < 1e-12);
    const roles = new Map();
    moving.traverse((object) => {
      if (!object.isMesh && object.userData.partRole) roles.set(object.userData.partRole, object);
    });
    for (const role of ['shaft', 'hub', 'blades']) {
      assert.ok(roles.has(role), `${component.id}: missing ${role} group`);
      assert.ok(meshList(roles.get(role)).length > 0, `${component.id}: empty ${role} group`);
    }
    const blades = meshList(moving).filter((mesh) => mesh.userData.partRole === 'blade');
    assert.equal(blades.length, 4, `${component.id}: expected four independently grouped blade surfaces`);
    assert.ok(meshList(fixed).length > 0, `${component.id}: missing stationary housing/support surfaces`);
  }
});

test('only the reviewed lower and aft outlet faces may change outside the eight motors, with former upper caps restored', () => {
  assert.deepEqual(sceneSnapshot(source), originalSnapshot);
  assert.deepEqual(sceneSnapshot(refinement.scene), refinedSnapshot);
  assert.equal(nonMotorBefore.size, 6);
  for (const component of components.filter((entry) => !entry.isMotor && entry.id !== 'hull')) {
    assert.deepEqual(sceneSnapshot(component.group), nonMotorBefore.get(component.id),
      `${component.id}: motor reconstruction modified an accepted non-motor surface`);
  }
  const allowed = new Set(Object.values(HULL_CAP_FACES).flat());
  const removed = [];
  assert.equal(meshList(hull.group).length, hullBefore.size);
  for (const mesh of meshList(hull.group)) {
    const before = hullBefore.get(mesh.name);
    assert.ok(before, `${mesh.name}: unexpected hull mesh`);
    matrixClose(mesh.matrix, before.matrix, `${mesh.name}: hull local placement changed`);
    matrixClose(mesh.matrixWorld, before.matrixWorld, `${mesh.name}: hull world placement changed`);
    const expectedFaces = before.userData.sourceTriangleIds.filter((face) => !allowed.has(face));
    assert.deepEqual(mesh.userData.sourceTriangleIds, expectedFaces, `${mesh.name}: non-cap source face removed or reordered`);
    removed.push(...before.userData.sourceTriangleIds.filter((face) => allowed.has(face)));
    const oldVertices = new Map(before.userData.sourceVertexIds.map((sourceId, index) => [sourceId, index]));
    assert.deepEqual(Object.keys(mesh.geometry.attributes), Object.keys(before.geometry.attributes));
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
      const previous = before.geometry.attributes[name];
      assert.equal(attribute.itemSize, previous.itemSize);
      assert.equal(attribute.normalized, previous.normalized);
      assert.equal(attribute.array.constructor, previous.array.constructor);
      const expected = new previous.array.constructor(attribute.array.length);
      mesh.userData.sourceVertexIds.forEach((sourceId, index) => {
        assert.ok(oldVertices.has(sourceId), `${mesh.name}: new hull vertex`);
        const oldIndex = oldVertices.get(sourceId);
        expected.set(previous.array.subarray(oldIndex * previous.itemSize, (oldIndex + 1) * previous.itemSize), index * attribute.itemSize);
      });
      assert.equal(hash(attribute.array), hash(expected), `${mesh.name}: retained ${name} attribute bytes changed`);
    }
    const oldFaces = new Map(before.userData.sourceTriangleIds.map((face, index) => [face, index]));
    for (let face = 0; face < expectedFaces.length; face++) {
      for (let corner = 0; corner < 3; corner++) {
        const actualVertex = mesh.userData.sourceVertexIds[mesh.geometry.index.getX(face * 3 + corner)];
        const oldVertex = before.userData.sourceVertexIds[before.geometry.index.getX(oldFaces.get(expectedFaces[face]) * 3 + corner)];
        assert.equal(actualVertex, oldVertex, `${mesh.name}: retained oriented triangle changed`);
      }
    }
  }
  assert.deepEqual(removed.sort((a, b) => a - b), [...allowed].sort((a, b) => a - b));
  const retainedHullFaces = new Set(meshList(hull.group).flatMap((mesh) => mesh.userData.sourceTriangleIds));
  assert.ok(RESTORED_UPPER_CAP_FACES.every((face) => retainedHullFaces.has(face)), 'The former incorrect upper cap holes were not restored');
  assert.equal(allowed.size, 1296);
  const scale = Math.max(...Object.values(root.userData.envelope));
  for (const [motorId, faceIds] of Object.entries(HULL_CAP_FACES)) {
    const reported = reconstruction.motors.find((motor) => motor.componentId === motorId).removedSourceTriangles
      .filter((entry) => hullBefore.has(entry.regionName));
    assert.deepEqual(reported.flatMap((entry) => entry.sourceTriangleIds).sort((a, b) => a - b), faceIds);
    const plane = CAP_PLANES[motorId];
    const center = new THREE.Vector3(...plane.center), normal = new THREE.Vector3(...plane.normal).normalize();
    for (const faceId of faceIds) {
      const before = [...hullBefore.values()].find((mesh) => mesh.userData.sourceTriangleIds.includes(faceId));
      const offset = before.userData.sourceTriangleIds.indexOf(faceId);
      const transform = new THREE.Matrix4().makeScale(1 / scale, 1 / scale, 1 / scale)
        .multiply(hull.group.matrixWorld.clone().invert()).multiply(before.matrixWorld);
      for (let corner = 0; corner < 3; corner++) {
        const point = new THREE.Vector3().fromBufferAttribute(before.geometry.attributes.position,
          before.geometry.index.getX(offset * 3 + corner)).applyMatrix4(transform).sub(center);
        const axial = point.dot(normal), radius = point.addScaledVector(normal, -axial).length();
        assert.ok(axial > plane.minAxial && axial < plane.maxAxial && radius < 0.032,
          `${faceId}: authorized exception escaped its lower/aft sleeve aperture`);
      }
    }
  }
});

test('small outlets use the lower slanted front ends and straight-aft rear ends with aligned open shafts', () => {
  const scale = Math.max(...Object.values(root.userData.envelope));
  const temporaryMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const sourceSurfaces = allMeshes.filter((mesh) => mesh.userData.sourceTriangleIds).map((mesh) => {
    const copy = new THREE.Mesh(mesh.geometry, temporaryMaterial);
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(mesh.matrixWorld);
    copy.matrixWorld.copy(mesh.matrixWorld);
    return copy;
  });
  try {
    for (const cap of HULL_CAPS) {
      const component = components.find((entry) => entry.id === cap.motor);
      const moving = component.movingAssembly;
      const axis = new THREE.Vector3().fromArray(moving.userData.axis);
      const center = moving.position.clone().multiplyScalar(1 / scale);
      assert.ok(center.distanceTo(new THREE.Vector3(...cap.center)) < 1e-12);
      assert.ok(axis.distanceTo(new THREE.Vector3(...cap.axis)) < 1e-12);
      assert.equal(moving.userData.axisSource, 'user-directed-layout');
      if (cap.motor.includes('front')) {
        assert.ok(center.y < 0 && Math.abs(center.x) > 0.35 && axis.y < -0.45,
          `${cap.motor}: propeller returned to the old high cap`);
      } else {
        assert.deepEqual(axis.toArray(), [0, 0, -1]);
        assert.ok(center.z < -0.43, `${cap.motor}: propeller is not at the aft outlet`);
      }
      const worldAxis = axis.clone().transformDirection(component.group.matrixWorld);
      for (const role of ['rotor-orientation', 'stator']) {
        let part;
        component.group.traverse((object) => { if (object.userData.partRole === role) part = object; });
        assert.ok(part, `${cap.motor}: missing ${role}`);
        assert.ok(new THREE.Vector3(0, 0, 1).transformDirection(part.matrixWorld).distanceTo(worldAxis) < 1e-12,
          `${cap.motor}: ${role} is not aligned with its drive shaft`);
      }
      // Independent axial rays sample the rotor disk. They must not hit a
      // retained generated cap across the outlet; reconstructed supports are
      // intentionally excluded because those are stationary mechanical parts.
      const pivot = component.group.localToWorld(moving.position.clone());
      const u = new THREE.Vector3().crossVectors(worldAxis, new THREE.Vector3(0, 1, 0)).normalize();
      const v = new THREE.Vector3().crossVectors(worldAxis, u).normalize();
      for (const radius of [0, 0.012, 0.021]) for (let spoke = 0; spoke < (radius ? 12 : 1); spoke++) {
        const angle = spoke * Math.PI / 6;
        const origin = pivot.clone().addScaledVector(u, radius * scale * Math.cos(angle))
          .addScaledVector(v, radius * scale * Math.sin(angle)).addScaledVector(worldAxis, -0.012 * scale);
        const ray = new THREE.Raycaster(origin, worldAxis, 0, 0.020 * scale);
        assert.equal(ray.intersectObjects(sourceSurfaces, false).length, 0,
          `${cap.motor}: an old source cap still plugs the rotor disk at radius ${radius}`);
      }
    }
  } finally {
    temporaryMaterial.dispose();
  }
});

test('removed source faces and added geometry are accounted for without claiming original topology preservation', () => {
  const retained = new Set(), removed = new Set();
  let generatedTriangles = 0;
  for (const mesh of allMeshes) {
    const count = (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
    if (mesh.userData.sourceTriangleIds) {
      assert.equal(mesh.userData.sourceTriangleIds.length, count, `${mesh.name}: retained provenance count differs from actual geometry`);
      for (const face of mesh.userData.sourceTriangleIds) {
        const key = `${mesh.userData.sourceMeshIndex}/${face}`;
        assert.ok(!retained.has(key), `${key}: retained source face is duplicated`);
        retained.add(key);
      }
    } else generatedTriangles += count;
  }
  for (const motor of reconstruction.motors) {
    for (const region of motor.removedSourceTriangles) {
      for (const face of region.sourceTriangleIds) {
        const key = `${region.sourceMeshIndex}/${face}`;
        assert.ok(!removed.has(key) && !retained.has(key), `${key}: removed face overlaps another removal or retained geometry`);
        removed.add(key);
      }
    }
  }
  let initialTriangles = 0;
  meshList(refinement.scene).forEach((mesh, sourceMeshIndex) => {
    const count = (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
    initialTriangles += count;
    for (let face = 0; face < count; face++) {
      const key = `${sourceMeshIndex}/${face}`;
      assert.ok(retained.has(key) || removed.has(key), `${key}: source face vanished without reconstruction accounting`);
    }
  });
  const actualTriangles = allMeshes.reduce((sum, mesh) => sum + (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3, 0);
  assert.equal(reconstruction.beforeTriangleCount, initialTriangles);
  assert.equal(reconstruction.removedSourceTriangleCount, removed.size);
  assert.equal(reconstruction.addedTriangleCount, generatedTriangles);
  assert.equal(reconstruction.afterTriangleCount, actualTriangles);
  assert.equal(actualTriangles, retained.size + generatedTriangles);
  assert.ok(removed.size > 0 && generatedTriangles > 0, 'operable reconstruction must report actual replacement geometry');
});

test('reconstructed surfaces keep fourteen exclusive component materials without textures', () => {
  assert.equal(new Set(components.map((component) => component.material)).size, 14);
  for (const component of components) {
    assert.equal(component.material.vertexColors, false);
    for (const [name, value] of Object.entries(component.material)) {
      if (/map$/i.test(name)) assert.equal(value, null, `${component.id}: texture slot ${name} is populated`);
      assert.ok(!value?.isTexture, `${component.id}: material contains a texture`);
    }
    for (const mesh of meshList(component.group)) {
      assert.equal(mesh.material, component.material, `${mesh.name}: differs from its parent component's material`);
    }
  }
});

test('all eight axes drive shaft, hub and blades while fixed surfaces and distances to the axis stay unchanged', () => {
  const motion = createMotorMotion(components, { rpm: 60, playing: false });
  assert.equal(motion.motors.length, 8);
  const movingOwner = new Map();
  for (const component of motors) for (const mesh of meshList(component.movingAssembly)) movingOwner.set(mesh, component);
  motion.setAllPlaying(true);
  try {
    assert.equal(motion.step(0.25), true);
    root.updateMatrixWorld(true);
    for (const mesh of allMeshes) {
      const component = movingOwner.get(mesh);
      if (!component) {
        matrixClose(mesh.matrixWorld, restMatrices.get(mesh), `${mesh.name}: stationary surface moved`);
        continue;
      }
      const moving = component.movingAssembly;
      const axis = new THREE.Vector3().fromArray(moving.userData.axis);
      const worldAxis = axis.clone().transformDirection(component.group.matrixWorld);
      const worldPivot = component.group.localToWorld(new THREE.Vector3().fromArray(moving.userData.pivot));
      const angle = (moving.userData.rotationDirection === -1 ? -1 : 1) * Math.PI / 2;
      const spin = new THREE.Matrix4().makeTranslation(...worldPivot.toArray())
        .multiply(new THREE.Matrix4().makeRotationAxis(worldAxis, angle))
        .multiply(new THREE.Matrix4().makeTranslation(...worldPivot.clone().negate().toArray()));
      matrixClose(mesh.matrixWorld, spin.multiply(restMatrices.get(mesh)), `${mesh.name}: did not rotate with its shaft`);
      const local = new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, 0);
      const before = local.clone().applyMatrix4(restMatrices.get(mesh)).sub(worldPivot);
      const after = local.clone().applyMatrix4(mesh.matrixWorld).sub(worldPivot);
      assert.ok(Math.abs(before.clone().cross(worldAxis).length() - after.clone().cross(worldAxis).length()) < 1e-10,
        `${mesh.name}: radius about motor axis changed`);
      assert.ok(Math.abs(before.dot(worldAxis) - after.dot(worldAxis)) < 1e-10, `${mesh.name}: slid along its shaft`);
    }
    const paused = motion.motors[0];
    motion.setMotorPlaying(paused.id, false);
    const pausedQuaternion = paused.group.quaternion.clone();
    motion.step(0.1);
    assert.ok(paused.group.quaternion.angleTo(pausedQuaternion) < 1e-12, 'individual pause failed');
    assert.ok(motion.motors.slice(1).every((motor) => Math.abs(motor.angle) > Math.PI / 2), 'pause stopped unrelated motors');
  } finally {
    motion.reset();
    root.updateMatrixWorld(true);
  }
  for (const mesh of allMeshes) matrixClose(mesh.matrixWorld, restMatrices.get(mesh), `${mesh.name}: reset did not restore rest pose`);
  assert.equal(motion.step(1), false, 'reset must stop playback');
  motion.setAllPlaying(true);
  motion.step(0.125);
  motion.setReverse(true);
  motion.step(0.125);
  for (const motor of motion.motors) assert.ok(motor.group.quaternion.angleTo(motor.restQuaternion) < 1e-12, 'reverse failed to retrace its rotation');
  motion.setRpm(0);
  assert.equal(motion.step(1), false, 'zero RPM changed a rotor');
  motion.reset();
  root.updateMatrixWorld(true);
});

test('hiding each motor removes all reconstructed shaft, blade and fixed-support meshes without residue', () => {
  for (const component of motors) {
    const members = new Set(meshList(component.group));
    try {
      component.group.visible = false;
      const visible = new Set();
      root.traverseVisible((object) => { if (object.isMesh) visible.add(object); });
      for (const mesh of allMeshes) assert.equal(visible.has(mesh), !members.has(mesh), `${component.id}/${mesh.name}: visibility escaped its component`);
    } finally {
      component.group.visible = true;
    }
  }
});

test('animated export preparation preserves static matrix placements and authored eight-track animation only moves rotors', () => {
  const clone = root.clone(true);
  clone.updateMatrixWorld(true);
  const before = new Map(meshList(clone).map((mesh) => [mesh.name, mesh.matrixWorld.clone()]));
  assert.equal(prepareAnimatedExport(clone), clone);
  for (const component of motors) {
    const moving = clone.getObjectByName(component.movingAssembly.name);
    assert.equal(moving.userData.pivot, undefined, 'extras.pivot is reserved and must not reach GLTFLoader');
    assert.deepEqual(moving.userData.shaftPivot, component.movingAssembly.userData.pivot);
    assert.equal(moving.pivot, null, 'custom shaft pivot must not activate the native Object3D pivot mechanism');
  }
  for (const mesh of meshList(clone)) {
    assert.equal(mesh.matrixAutoUpdate, true);
    matrixClose(mesh.matrixWorld, before.get(mesh.name), `${mesh.name}: converting static matrix to export TRS moved geometry`);
  }
  const clip = createMotorAnimationClip(clone, { rpm: 120 });
  assert.equal(clip.tracks.length, 8);
  assert.ok(Math.abs(clip.duration - 0.5) < 1e-12);
  const targets = new Set();
  for (const track of clip.tracks) {
    const binding = THREE.PropertyBinding.parseTrackName(track.name);
    assert.equal(binding.propertyName, 'quaternion');
    const target = THREE.PropertyBinding.findNode(clone, binding.nodeName);
    assert.equal(target?.userData.assemblyRole, 'moving');
    assert.equal(target?.userData.motionAvailable, true);
    targets.add(target);
    assert.equal(track.times.length, 5, 'full-turn animation requires intermediate keys');
    const first = new THREE.Quaternion().fromArray(track.values, 0);
    const last = new THREE.Quaternion().fromArray(track.values, track.values.length - 4);
    assert.ok(Math.abs(Math.abs(first.dot(last)) - 1) < 1e-6, 'animation does not close its loop');
  }
  assert.equal(targets.size, 8);
  const movingMeshes = new Set([...targets].flatMap(meshList));
  const mixer = new THREE.AnimationMixer(clone);
  const action = mixer.clipAction(clip).play();
  mixer.setTime(clip.duration * 0.137);
  clone.updateMatrixWorld(true);
  for (const target of targets) assert.ok(target.quaternion.angleTo(new THREE.Quaternion().fromArray(target.userData.restQuaternion)) > 0.1);
  for (const mesh of meshList(clone)) {
    if (!movingMeshes.has(mesh)) matrixClose(mesh.matrixWorld, before.get(mesh.name), `${mesh.name}: animation keyed a stationary surface`);
  }
  action.stop();
  clone.updateMatrixWorld(true);
  for (const mesh of meshList(clone)) matrixClose(mesh.matrixWorld, before.get(mesh.name), `${mesh.name}: stopping clip did not restore rest`);
});
