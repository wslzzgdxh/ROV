import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createROV } from '../src/model/create-rov.js';

const { root, components } = createROV();
root.updateMatrixWorld(true);

function meshesIn(object) {
  const meshes = [];
  object.traverse((child) => { if (child.isMesh) meshes.push(child); });
  return meshes;
}

function triangleCount(object) {
  return meshesIn(object).reduce((sum, mesh) => sum + (
    mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count
  ) / 3, 0);
}

function componentIds(object) {
  return object.children.map((child) => child.userData.componentId).sort();
}

test('editable components are distinct, identified, nonempty root assemblies', () => {
  assert.ok(root.isGroup);
  assert.ok(Array.isArray(components));
  assert.ok(components.length >= 10, 'the vehicle must remain split into editable assemblies');
  const ids = components.map((component) => component.id);
  assert.ok(ids.every((id) => typeof id === 'string' && id.length > 0));
  assert.equal(new Set(ids).size, ids.length, 'component IDs must be unique');
  assert.equal(new Set(components.map((component) => component.group)).size, components.length);
  assert.deepEqual(componentIds(root), [...ids].sort());
  let meshCount = 0;
  for (const component of components) {
    assert.ok(component.group.isGroup, component.id);
    assert.equal(component.group.parent, root, `${component.id} must be independently movable`);
    assert.equal(component.group.userData.componentId, component.id);
    assert.ok(component.label?.length > 0, `${component.id} needs an editing label`);
    const meshes = meshesIn(component.group);
    assert.ok(meshes.length > 0, `${component.id} has no visible geometry`);
    meshCount += meshes.length;
  }
  assert.equal(meshCount, meshesIn(root).length, 'all visible geometry belongs to a component');
});

test('generated geometry has finite data, valid triangle indices and a practical size', () => {
  root.traverse((object) => {
    assert.ok(object.matrixWorld.elements.every(Number.isFinite), `${object.name}: nonfinite transform`);
    if (!object.isMesh) return;
    const geometry = object.geometry;
    const positions = geometry.getAttribute('position');
    assert.ok(positions && positions.count >= 3, `${object.name}: no triangle vertices`);
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      for (const value of attribute.array) {
        assert.ok(Number.isFinite(value), `${object.name}: invalid ${name} value`);
      }
    }
    if (geometry.index) {
      assert.equal(geometry.index.count % 3, 0, `${object.name}: incomplete triangle indices`);
      for (const index of geometry.index.array) {
        assert.ok(Number.isInteger(index) && index >= 0 && index < positions.count,
          `${object.name}: index outside its vertex buffer`);
      }
    } else {
      assert.equal(positions.count % 3, 0, `${object.name}: incomplete unindexed triangle`);
    }
  });
  const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  assert.ok(size.toArray().every(Number.isFinite));
  // Broad physical envelope checks catch runaway coordinates and collapsed axes.
  assert.ok(size.x > 0.6 && size.x < 1.1, `unexpected width ${size.x}`);
  assert.ok(size.y > 0.35 && size.y < 0.75, `unexpected height ${size.y}`);
  assert.ok(size.z > 0.75 && size.z < 1.3, `unexpected length ${size.z}`);
  assert.ok(triangleCount(root) > 0 && triangleCount(root) < 200_000,
    `triangle budget exceeded: ${triangleCount(root)}`);
});

test('cloning preserves assemblies while component transforms remain independent', () => {
  const clone = root.clone(true);
  clone.updateMatrixWorld(true);
  assert.deepEqual(componentIds(clone), componentIds(root));
  assert.equal(triangleCount(clone), triangleCount(root));
  const original = components[0].group;
  const moved = clone.children.find((child) => child.userData.componentId === components[0].id);
  const peer = clone.children.find((child) => child !== moved);
  assert.notEqual(moved, original);
  assert.notEqual(moved.children[0], original.children[0]);
  const originalPosition = original.position.clone();
  const peerMatrix = peer.matrixWorld.clone();
  const oldMovedMatrix = moved.matrixWorld.clone();
  moved.position.x += 0.25;
  clone.updateMatrixWorld(true);
  assert.ok(original.position.equals(originalPosition), 'editing a clone moved the original assembly');
  assert.ok(peer.matrixWorld.equals(peerMatrix), 'moving one component moved its sibling');
  assert.ok(!moved.matrixWorld.equals(oldMovedMatrix), 'component transform was ineffective');
});

test('export metadata is serializable and retains component identities and mesh references', () => {
  const json = JSON.parse(JSON.stringify(root.toJSON()));
  assert.deepEqual(json.object.children.map((child) => child.userData.componentId).sort(), componentIds(root));
  const geometryIds = new Set(json.geometries.map((geometry) => geometry.uuid));
  const materialIds = new Set(json.materials.map((material) => material.uuid));
  let meshCount = 0;
  const inspect = (object) => {
    if (object.type === 'Mesh') {
      meshCount += 1;
      assert.ok(geometryIds.has(object.geometry), `${object.name}: missing serialized geometry`);
      for (const id of Array.isArray(object.material) ? object.material : [object.material]) {
        assert.ok(materialIds.has(id), `${object.name}: missing serialized material`);
      }
    }
    for (const child of object.children || []) inspect(child);
  };
  for (const group of json.object.children) {
    assert.equal(group.type, 'Group');
    const before = meshCount;
    inspect(group);
    assert.ok(meshCount > before, `${group.userData.componentId}: missing serialized meshes`);
  }
  assert.equal(meshCount, meshesIn(root).length);
});
