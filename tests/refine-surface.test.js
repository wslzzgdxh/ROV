import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { refineGeometry, refineSourceScene } from '../src/model/refine-surface.js';
import { loadSourceScene } from './helpers/load-source-scene.js';

test('surface refinement reduces local ripple without moving open borders or changing topology', () => {
  const source = new THREE.PlaneGeometry(1, 1, 32, 32);
  const p = source.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setZ(i, 0.002 * Math.sin(i * 2.7));
  source.computeVertexNormals();
  const before = p.array.slice();
  const { geometry, audit } = refineGeometry(source);
  const q = geometry.getAttribute('position');
  let oldEnergy = 0, newEnergy = 0;
  for (let i = 0; i < p.count; i++) {
    oldEnergy += p.getZ(i) ** 2; newEnergy += q.getZ(i) ** 2;
    if (Math.abs(p.getX(i)) === 0.5 || Math.abs(p.getY(i)) === 0.5) assert.equal(q.getZ(i), p.getZ(i));
  }
  assert.ok(newEnergy < oldEnergy * 0.5);
  assert.deepEqual(p.array, before);
  assert.deepEqual(geometry.index.array, source.index.array);
  assert.deepEqual(geometry.getAttribute('uv').array, source.getAttribute('uv').array);
  assert.ok(audit.maxDisplacement <= audit.displacementLimit + 1e-8);
});

test('actual ROV refinement preserves source, indices, UV seams and bounds within displacement cap', () => {
  const source = loadSourceScene(), meshes = [];
  source.traverse(o => { if (o.isMesh) meshes.push(o); });
  const originals = meshes.map(m => m.geometry.getAttribute('position').array.slice());
  const refined = refineSourceScene(source), outputs = [];
  refined.scene.traverse(o => { if (o.isMesh) outputs.push(o); });
  outputs.forEach((m, meshIndex) => {
    const original = meshes[meshIndex].geometry, geometry = m.geometry, audit = refined.audits[meshIndex];
    assert.deepEqual(original.getAttribute('position').array, originals[meshIndex]);
    assert.deepEqual(original.index.array, geometry.index.array);
    assert.deepEqual(original.getAttribute('uv').array, geometry.getAttribute('uv').array);
    assert.ok(audit.changedVertices > 1000);
    assert.ok(audit.maxDisplacement <= audit.displacementLimit + 1e-7);
    const seams = new Map(), p = original.getAttribute('position'), q = geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const key = [p.getX(i), p.getY(i), p.getZ(i)].join(',');
      const value = [q.getX(i), q.getY(i), q.getZ(i)];
      if (seams.has(key)) assert.deepEqual(value, seams.get(key));
      else seams.set(key, value);
    }
    for (const v of geometry.getAttribute('normal').array) assert.ok(Number.isFinite(v));
  });
});
