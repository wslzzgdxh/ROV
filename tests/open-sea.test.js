import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Simulation, ENVIRONMENTS } from '../src/simulation/physics.js';
import { refractedSunDirection } from '../src/simulation/underwater-light.js';
import { createOpenSea, wrapNear, sunOffset } from '../src/simulation/open-sea.js';

test('open sea has no horizontal walls but keeps 10m depth limits',()=>{
  const sim=new Simulation([]);sim.environment=ENVIRONMENTS.openSea;sim.reset();
  assert.equal(sim.position.y,-5);
  sim.position.set(100000,-5,-100000);sim.step(1/120);
  assert.equal(sim.position.x,100000);assert.equal(sim.position.z,-100000);assert.equal(sim.contact,false);
  sim.position.y=2;sim.step(1/120);assert.equal(sim.position.y,-sim.radius);
  sim.position.y=-12;sim.step(1/120);assert.equal(sim.position.y,-10+sim.radius+.16);
});
test('visible sea and fish follow distant vehicle coordinates without rendering edges',()=>{
  const sea=createOpenSea(),focus=new Vector3(10000,-5,-20000);
  assert.equal(sea.fishCount,78);sea.update(1/120,focus);
  const animated=sea.root.children.filter(o=>o.isMesh&&!o.isInstancedMesh);
  assert.equal(animated.length,1);
  assert.equal(animated[0].position.y,-10);
  assert.ok(animated.every(o=>o.position.x===focus.x && o.position.z===focus.z));
  const schools=[];sea.root.traverse(o=>{if(o.isInstancedMesh)schools.push(o);});
  assert.equal(schools.length,18);
  assert.ok(sea.benthicTypes.includes('海葵'));
  assert.ok(sea.benthicTypes.includes('沙地贝壳'));
  assert.ok(schools.every(o=>o.geometry?.attributes.position.count>0));
  assert.ok(schools.every(o=>Array.from(o.instanceMatrix.array).every(Number.isFinite)));
  for(const x of [-1e6,-100,0,100,1e6])assert.ok(Math.abs(wrapNear(x,focus.x,72)-focus.x)<=36);
  // Dispose the same resources as a real environment switch.
  sea.root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
});
test('sun altitude, heading and brightness update ocean lighting',()=>{
  assert.ok(sunOffset(90,0).y>49.99);
  assert.ok(sunOffset(30,90).x>40);
  const sea=createOpenSea();sea.setSun(20,-80,0.3);
  const uniforms=sea.root.children[0].material.uniforms;
  assert.equal(uniforms.strength.value,0.3);
  assert.ok(uniforms.sunlight.value.distanceTo(refractedSunDirection(20,-80))<1e-10);
  sea.root.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
});
