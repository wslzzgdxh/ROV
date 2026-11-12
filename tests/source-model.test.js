import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { loadSourceScene } from './helpers/load-source-scene.js';
import { createSourceROV } from '../src/model/source-components.js';
import { refineSourceScene } from '../src/model/refine-surface.js';

const source = loadSourceScene();
const sourceMeshes = [];
source.traverse((object) => { if (object.isMesh) sourceMeshes.push(object); });
const sourceTexture = new THREE.DataTexture(new Uint8Array([120, 40, 200, 255]), 1, 1);
sourceTexture.needsUpdate = true;
const sourceMaterials = [...new Set(sourceMeshes.flatMap((mesh) => Array.isArray(mesh.material) ? mesh.material : [mesh.material]))];
for (const material of sourceMaterials) {
  for (const name of Object.keys(material)) {
    if (/map$/i.test(name)) material[name] = sourceTexture;
  }
  material.vertexColors = true;
}

function hashArray(array) {
  return createHash('sha256').update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)).digest('hex');
}

function snapshot(scene) {
  const data = [];
  scene.traverse((object) => {
    data.push({
      uuid: object.uuid, parent: object.parent?.uuid, name: object.name,
      children: object.children.map((child) => child.uuid),
      position: object.position.toArray(), quaternion: object.quaternion.toArray(), scale: object.scale.toArray(),
      matrix: object.matrix.toArray(), world: object.matrixWorld.toArray(), userData: structuredClone(object.userData),
      ...(object.isMesh ? {
        geometry: object.geometry.uuid,
        material: (Array.isArray(object.material) ? object.material : [object.material]).map((material) => material.uuid),
        attributes: Object.fromEntries(Object.entries(object.geometry.attributes).map(([name, attribute]) => [name, {
          hash: hashArray(attribute.array), size: attribute.itemSize, normalized: attribute.normalized,
        }])),
        index: object.geometry.index ? hashArray(object.geometry.index.array) : null,
      } : {}),
    });
  });
  return data;
}

const before = snapshot(source);
const sourceBounds = new THREE.Box3().setFromObject(source);
const rotation = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
const rotatedBounds = sourceBounds.clone().applyMatrix4(rotation);
const center = rotatedBounds.getCenter(new THREE.Vector3());
const canonical = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z).multiply(rotation);
const expectedBounds = rotatedBounds.clone().translate(center.clone().negate());
const sourceTriangleCount = sourceMeshes.reduce((sum, mesh) => sum +
  (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3, 0);
const result = createSourceROV(source);
const { root, components } = result;
root.updateMatrixWorld(true);
const outputMeshes = [];
root.traverse((object) => { if (object.isMesh) outputMeshes.push(object); });

function regionGroups(group) {
  const regions = [];
  group.traverse((object) => {
    if (!object.isMesh && typeof object.userData.region === 'string') regions.push(object);
  });
  return regions;
}

function assemblyGroup(component, role) {
  const matches = component.group.children.filter((child) => child.userData.assemblyRole === role);
  assert.equal(matches.length, 1, `${component.id}: expected one ${role} assembly`);
  return matches[0];
}

test('source partition assigns every original triangle exactly once without changing its corners', () => {
  assert.equal(sourceTriangleCount, 501_942, 'fixture triangle count changed');
  const coverage = sourceMeshes.map((mesh) => new Uint8Array(
    (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3));
  let outputTriangleCount = 0;
  for (const mesh of outputMeshes) {
    const { sourceMeshIndex, sourceTriangleIds, sourceVertexIds } = mesh.userData;
    assert.ok(Number.isInteger(sourceMeshIndex) && sourceMeshes[sourceMeshIndex], `${mesh.name}: invalid source mesh`);
    assert.ok(sourceTriangleIds && sourceVertexIds, `${mesh.name}: missing provenance`);
    const original = sourceMeshes[sourceMeshIndex].geometry;
    const geometry = mesh.geometry;
    const count = (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
    assert.equal(count, sourceTriangleIds.length, `${mesh.name}: face provenance length`);
    assert.equal(sourceVertexIds.length, geometry.getAttribute('position').count, `${mesh.name}: vertex provenance length`);
    for (let face = 0; face < count; face++) {
      const sourceFace = sourceTriangleIds[face];
      assert.ok(Number.isInteger(sourceFace) && sourceFace >= 0 && sourceFace < coverage[sourceMeshIndex].length);
      assert.equal(++coverage[sourceMeshIndex][sourceFace], 1, `source triangle ${sourceFace} assigned twice`);
      for (let corner = 0; corner < 3; corner++) {
        const localIndex = geometry.index ? geometry.index.getX(face * 3 + corner) : face * 3 + corner;
        const originalIndex = original.index ? original.index.getX(sourceFace * 3 + corner) : sourceFace * 3 + corner;
        assert.equal(sourceVertexIds[localIndex], originalIndex, `${mesh.name}: changed face ${sourceFace}, corner ${corner}`);
      }
    }
    outputTriangleCount += count;
  }
  assert.equal(outputTriangleCount, sourceTriangleCount);
  for (const faces of coverage) assert.ok(faces.every((count) => count === 1), 'unassigned source triangles');
});

test('partitioned position, normal and UV buffers preserve the source bit patterns', () => {
  for (const mesh of outputMeshes) {
    const original = sourceMeshes[mesh.userData.sourceMeshIndex].geometry;
    const ids = mesh.userData.sourceVertexIds;
    assert.deepEqual(Object.keys(mesh.geometry.attributes).sort(), Object.keys(original.attributes).sort());
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
      const sourceAttribute = original.getAttribute(name);
      assert.equal(attribute.itemSize, sourceAttribute.itemSize);
      assert.equal(attribute.normalized, sourceAttribute.normalized);
      assert.equal(attribute.array.constructor, sourceAttribute.array.constructor);
      const bytesPerVertex = attribute.itemSize * attribute.array.BYTES_PER_ELEMENT;
      const originalBytes = new Uint8Array(sourceAttribute.array.buffer, sourceAttribute.array.byteOffset, sourceAttribute.array.byteLength);
      const outputBytes = new Uint8Array(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength);
      for (let vertex = 0; vertex < ids.length; vertex++) {
        assert.ok(Number.isInteger(ids[vertex]) && ids[vertex] >= 0 && ids[vertex] < sourceAttribute.count);
        for (let byte = 0; byte < bytesPerVertex; byte++) {
          if (outputBytes[vertex * bytesPerVertex + byte] !== originalBytes[ids[vertex] * bytesPerVertex + byte]) {
            assert.fail(`${mesh.name}: modified ${name} byte at local vertex ${vertex}`);
          }
        }
      }
    }
  }
});

test('observed rail, deck and raised-part faces keep physical ownership before and after surface refinement', () => {
  // These source faces were inspected on the left/right upper tubes at their
  // aft, middle and forward sections. The old partition left all six in hull,
  // producing a second material stripe along each otherwise continuous tube.
  // Fixed fixture face IDs make this independent of the classifier's masks.
  const cases = [
    { face: 251780, component: 'frame-left', location: 'left upper tube, aft' },
    { face: 252056, component: 'frame-left', location: 'left upper tube, middle' },
    { face: 460056, component: 'frame-left', location: 'left upper tube, forward' },
    { face: 114104, component: 'frame-right', location: 'right upper tube, aft' },
    { face: 121087, component: 'frame-right', location: 'right upper tube, middle' },
    { face: 325042, component: 'frame-right', location: 'right upper tube, forward' },
    // Broad rear frame uprights previously acquired the adjacent duct color.
    { face: 171609, component: 'frame-left', location: 'left rear upright outer wall' },
    { face: 16421, component: 'frame-right', location: 'right rear upright outer wall' },
    // Flat deck faces formerly mislabelled as a rear motor or top fixture.
    { face: 122260, component: 'hull', location: 'flat rear deck beside the right motor' },
    { face: 337499, component: 'hull', location: 'shallow front deck cover' },
    // Neighbouring real raised parts must retain their independent ownership.
    { face: 7951, component: 'motor-hull-rear-right', location: 'actual lower rear-right angled motor wall' },
    { face: 390632, component: 'motor-hull-front-right', location: 'front-right angled motor' },
    { face: 447355, component: 'motor-hull-front-left', location: 'front-left angled motor' },
    { face: 343455, component: 'top-equipment', location: 'raised central connector' },
  ];
  const wanted = new Set(cases.map(({ face }) => face));
  const refinement = refineSourceScene(source);
  const refined = createSourceROV(refinement.scene);
  for (const [profile, assembly] of [['original', result], ['refined', refined]]) {
    const owners = new Map();
    for (const component of assembly.components) {
      component.group.traverse((object) => {
        if (!object.isMesh || object.userData.sourceMeshIndex !== 0) return;
        for (const face of object.userData.sourceTriangleIds) {
          if (wanted.has(face)) {
            assert.ok(!owners.has(face), `${profile}: fixture face ${face} is assigned twice`);
            owners.set(face, component.id);
          }
        }
      });
    }
    for (const { face, component, location } of cases) {
      assert.equal(owners.get(face), component, `${profile}: ${location}, source face ${face}`);
    }
    assert.equal(assembly.audit.verified, true, `${profile}: semantic fixes changed or omitted geometry`);
  }
});

test('semantic components are nonempty and preserve canonical world placement', () => {
  assert.equal(components.length, 14);
  assert.equal(new Set(components.map((component) => component.id)).size, 14);
  assert.deepEqual(root.scale.toArray(), [1, 1, 1], 'source geometry must not be resized');
  assert.equal(root.children.length, components.length);
  for (const component of components) {
    assert.equal(component.group.parent, root);
    assert.equal(component.group.userData.componentId, component.id);
    let triangles = 0;
    component.group.traverse((object) => {
      if (object.isMesh) triangles += (object.geometry.index?.count ?? object.geometry.getAttribute('position').count) / 3;
    });
    assert.ok(triangles > 0, `${component.id}: empty component`);
  }
  for (const mesh of outputMeshes) {
    const expected = canonical.clone().multiply(sourceMeshes[mesh.userData.sourceMeshIndex].matrixWorld);
    mesh.matrixWorld.elements.forEach((value, index) => {
      assert.ok(Number.isFinite(value) && Math.abs(value - expected.elements[index]) < 1e-10,
        `${mesh.name}: unexpected geometry transform`);
    });
  }
  const bounds = new THREE.Box3().setFromObject(root);
  assert.ok(bounds.min.distanceTo(expectedBounds.min) < 1e-6 && bounds.max.distanceTo(expectedBounds.max) < 1e-6,
    'partitioned assembly bounds differ from the canonical source');
});

test('partitioning leaves the original source scene and its buffers untouched', () => {
  assert.deepEqual(snapshot(source), before);
  for (const material of sourceMaterials) {
    assert.equal(material.vertexColors, true);
    for (const name of Object.keys(material)) {
      if (/map$/i.test(name)) assert.equal(material[name], sourceTexture, `source ${name} was changed`);
    }
  }
});

test('fourteen independent component materials use solid colors without inheriting any source texture', () => {
  assert.equal(new Set(components.map((component) => component.material)).size, 14);
  for (const component of components) {
    const material = component.material;
    assert.equal(material.type, 'MeshStandardMaterial');
    assert.equal(material.vertexColors, false);
    assert.ok(!sourceMaterials.includes(material), `${component.id}: source material was reused`);
    assert.equal(component.color, `#${material.color.getHexString()}`);
    assert.equal(component.group.userData.color, component.color);
    for (const [name, value] of Object.entries(material)) {
      if (/map$/i.test(name)) assert.equal(value, null, `${component.id}: ${name} is not empty`);
      assert.ok(!value?.isTexture, `${component.id}: inherited a texture`);
    }
    component.group.traverse((object) => {
      if (object.isMesh) assert.equal(object.material, material, `${component.id}: submesh has a different material`);
    });
  }
});

test('all eight motors are selectable components and hull motors retain their cylinder regions', () => {
  const hullMotors = {
    'motor-hull-front-left': 'front-left-cylinder',
    'motor-hull-front-right': 'front-right-cylinder',
    'motor-hull-rear-left': 'rear-left-cylinder',
    'motor-hull-rear-right': 'rear-right-cylinder',
  };
  const expectedMotorIds = ['thruster-front-left', 'thruster-front-right', 'thruster-rear-left', 'thruster-rear-right',
    ...Object.keys(hullMotors)];
  assert.deepEqual(components.filter((component) => component.isMotor).map((component) => component.id).sort(), expectedMotorIds.sort());
  assert.equal(root.userData.motorCount, 8);
  assert.equal(components.reduce((sum, component) => sum + component.group.userData.motorCount, 0), 8);
  for (const component of components) {
    assert.equal(typeof component.isMotor, 'boolean', `${component.id}: missing motor classification`);
    assert.equal(component.group.userData.motorCount, expectedMotorIds.includes(component.id) ? 1 : 0);
  }
  for (const [id, region] of Object.entries(hullMotors)) {
    const component = components.find((entry) => entry.id === id);
    assert.ok(component, `missing hull motor ${id}`);
    assert.equal(component.group.parent, root, `${id} must be independently selectable`);
    assert.deepEqual(regionGroups(component.group).map((child) => child.userData.region), [region]);
  }
  const top = components.find((component) => component.id === 'top-equipment');
  assert.deepEqual(regionGroups(top.group).map((child) => child.userData.region), ['top-fixtures']);
  for (const component of components) {
    for (const region of regionGroups(component.group)) {
      let triangleCount = 0;
      region.traverse((object) => {
        if (object.isMesh) triangleCount += (object.geometry.index?.count ?? object.geometry.getAttribute('position').count) / 3;
      });
      assert.ok(triangleCount > 0, `${component.id}/${region.userData.region}: empty surface region`);
    }
  }
});

test('motor assemblies distinguish candidate moving surfaces from unresolved and unobserved internals', () => {
  let candidateAssemblyCount = 0;
  for (const component of components.filter((entry) => entry.isMotor)) {
    const fixed = assemblyGroup(component, 'fixed');
    const moving = assemblyGroup(component, 'moving');
    const fixedRegions = regionGroups(fixed).map((group) => group.userData.region);
    const movingRegions = regionGroups(moving).map((group) => group.userData.region);
    const { axis, pivot, restQuaternion, motionAvailable, geometryAvailable, separationStatus } = moving.userData;
    assert.equal(motionAvailable, false, `${component.id}: incomplete surface separation cannot be declared ready to animate`);
    assert.ok(Array.isArray(axis) && axis.length === 3 && axis.every(Number.isFinite), `${component.id}: invalid axis`);
    assert.ok(Math.abs(new THREE.Vector3().fromArray(axis).length() - 1) < 1e-12, `${component.id}: axis is not normalized`);
    assert.ok(Array.isArray(pivot) && pivot.length === 3 && pivot.every(Number.isFinite), `${component.id}: invalid pivot`);
    assert.deepEqual(moving.position.toArray(), pivot, `${component.id}: moving origin must be its declared pivot`);
    assert.ok(Array.isArray(restQuaternion) && restQuaternion.length === 4 && restQuaternion.every(Number.isFinite),
      `${component.id}: invalid rest quaternion`);
    assert.ok(new THREE.Quaternion().fromArray(restQuaternion).angleTo(moving.quaternion) < 1e-12,
      `${component.id}: initial rotation does not match its declared rest pose`);
    if (component.id.startsWith('thruster-')) {
      candidateAssemblyCount++;
      assert.equal(component.group.children.length, 3, `${component.id}: expected fixed, moving and unresolved assemblies`);
      const unresolved = assemblyGroup(component, 'unresolved');
      assert.deepEqual(regionGroups(unresolved).map((group) => group.userData.region), ['rotor-supports'],
        `${component.id}: fused rotor/support surfaces must remain unresolved`);
      assert.equal(separationStatus, 'partial');
      assert.equal(geometryAvailable, true);
      for (const region of ['duct', 'motor']) {
        assert.ok(fixedRegions.includes(region), `${component.id}: ${region} must stay fixed`);
      }
      assert.deepEqual(movingRegions, ['hub-candidate'], `${component.id}: only the candidate hub surface may move`);
    } else {
      assert.equal(component.group.children.length, 2, `${component.id}: expected fixed and empty moving assemblies`);
      assert.equal(separationStatus, 'unobserved');
      assert.equal(geometryAvailable, false);
      assert.equal(fixedRegions.length, 1, `${component.id}: keep the existing cylinder in its fixed assembly`);
      assert.deepEqual(movingRegions, [], `${component.id}: invented a moving region`);
      assert.equal(moving.children.length, 0, `${component.id}: pending moving assembly must be empty`);
    }
  }
  assert.equal(candidateAssemblyCount, 4);
  assert.equal(root.userData.movingAssemblyCount, 4);
  assert.equal(root.userData.motionReadyMotorCount, 0);
});

test('a quarter turn of a candidate assembly preserves fixed and unresolved surfaces and restores exact geometry', () => {
  for (const component of components.filter((entry) => entry.isMotor)) {
    const moving = assemblyGroup(component, 'moving');
    if (!moving.userData.geometryAvailable) continue;
    const movingMeshes = new Set();
    moving.traverse((object) => { if (object.isMesh) movingMeshes.add(object); });
    assert.ok(movingMeshes.size > 0, `${component.id}: no moving geometry`);
    const restMatrices = new Map(outputMeshes.map((mesh) => [mesh, mesh.matrixWorld.clone()]));
    const attributeHashes = new Map([...movingMeshes].map((mesh) => [mesh,
      Object.fromEntries(Object.entries(mesh.geometry.attributes).map(([name, attribute]) => [name, hashArray(attribute.array)]))]));
    const restQuaternion = moving.quaternion.clone();
    const axis = new THREE.Vector3().fromArray(moving.userData.axis);
    const pivot = new THREE.Vector3().fromArray(moving.userData.pivot);
    const worldPivot = component.group.localToWorld(pivot.clone());
    const worldAxis = axis.clone().transformDirection(component.group.matrixWorld);
    const expectedRotation = new THREE.Matrix4().makeTranslation(...worldPivot.toArray())
      .multiply(new THREE.Matrix4().makeRotationAxis(worldAxis, Math.PI / 2))
      .multiply(new THREE.Matrix4().makeTranslation(...worldPivot.clone().negate().toArray()));
    try {
      moving.quaternion.copy(restQuaternion).premultiply(new THREE.Quaternion().setFromAxisAngle(axis, Math.PI / 2));
      root.updateMatrixWorld(true);
      let changed = false;
      for (const mesh of outputMeshes) {
        const rest = restMatrices.get(mesh);
        const expected = movingMeshes.has(mesh) ? expectedRotation.clone().multiply(rest) : rest;
        mesh.matrixWorld.elements.forEach((value, index) => {
          assert.ok(Math.abs(value - expected.elements[index]) < 1e-10,
            `${component.id}/${mesh.name}: surface did not follow its expected fixed/moving transform`);
          if (movingMeshes.has(mesh) && Math.abs(value - rest.elements[index]) > 1e-6) changed = true;
        });
      }
      assert.ok(changed, `${component.id}: candidate surface did not turn`);
      assert.ok(moving.getWorldPosition(new THREE.Vector3()).distanceTo(worldPivot) < 1e-12,
        `${component.id}: rotation moved the pivot itself`);
      moving.visible = false;
      const visibleMeshes = new Set();
      root.traverseVisible((object) => { if (object.isMesh) visibleMeshes.add(object); });
      for (const mesh of outputMeshes) {
        assert.equal(visibleMeshes.has(mesh), !movingMeshes.has(mesh),
          `${component.id}/${mesh.name}: hiding the candidate surface affected a fixed, unresolved or unrelated surface`);
      }
    } finally {
      moving.quaternion.copy(restQuaternion);
      moving.visible = true;
      root.updateMatrixWorld(true);
    }
    for (const mesh of outputMeshes) {
      mesh.matrixWorld.elements.forEach((value, index) => {
        assert.ok(Math.abs(value - restMatrices.get(mesh).elements[index]) < 1e-12, `${mesh.name}: rest pose did not restore`);
      });
    }
    for (const [mesh, hashes] of attributeHashes) {
      for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
        assert.equal(hashArray(attribute.array), hashes[name], `${mesh.name}: animation modified ${name} geometry`);
      }
    }
  }
});

test('hiding a component removes every one of its submeshes from visible traversal', () => {
  for (const component of components) {
    const members = new Set();
    component.group.traverse((object) => { if (object.isMesh) members.add(object); });
    try {
      component.group.visible = false;
      const visibleMeshes = [];
      root.traverseVisible((object) => { if (object.isMesh) visibleMeshes.push(object); });
      assert.ok(visibleMeshes.every((mesh) => !members.has(mesh)), `${component.id}: hidden child still visible`);
      assert.equal(visibleMeshes.length, outputMeshes.length - members.size, 'hiding one component affected other groups');
    } finally {
      component.group.visible = true;
    }
  }
});
