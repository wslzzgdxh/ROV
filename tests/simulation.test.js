import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Simulation, makeThruster, makeOutletThruster, allocate, matrixRank, ENVIRONMENTS } from '../src/simulation/physics.js';
const motor=()=>makeThruster('center',[0,0,0],[0,0,1],35);
test('allocation respects limits and reports unreachable motion',()=>{
  const m=[motor()], result=allocate(m,[10,0,100,0,0,0]);
  assert.equal(result.forces[0],35);assert.equal(result.residual[0],10);assert.equal(matrixRank(m),1);
  assert.equal(allocate(m,[0,0,20,0,0,0],[false]).forces[0],0);
});
test('off-center force creates r cross F torque',()=>{
  assert.deepEqual(makeThruster('offset',[1,0,0],[0,0,1]).column,[0,0,1,0,-1,0]);
});
test('neutral buoyancy remains at rest, propulsion accelerates and emergency cuts motors',()=>{
  const sim=new Simulation([motor()]);
  for(let i=0;i<120;i++)sim.step(1/120);
  assert.ok(sim.velocity.length()<1e-9);
  for(let i=0;i<120;i++)sim.step(1/120,{z:1});
  assert.ok(sim.position.z>0.1);assert.ok(sim.forces[0]>0);
  const speed=sim.velocity.z;sim.step(1/120,{}, {emergency:true});
  assert.equal(sim.forces[0],0);assert.ok(sim.velocity.z>0);assert.ok(sim.velocity.z<speed);
});
test('walls, surface and rocks prevent penetration',()=>{
  const sim=new Simulation([motor()]);
  sim.position.set(100,100,100);sim.step(1/120);
  assert.equal(sim.position.x,ENVIRONMENTS.tank.width/2-sim.radius);
  assert.equal(sim.position.y,-sim.radius);assert.ok(sim.contact);
  const center=new Vector3(0,-3,0);sim.position.copy(center);
  sim.step(1/120,{}, {obstacles:[{center,radius:1}]});
  assert.ok(sim.position.distanceTo(center)>=1+sim.radius-1e-9);
});
test('fixed time steps are repeatable and disabled motors produce zero force',()=>{
  const a=new Simulation([motor()]),b=new Simulation([motor()]);
  for(let i=0;i<240;i++){a.step(1/120,{z:1});b.step(1/120,{z:1});}
  assert.deepEqual(a.position.toArray(),b.position.toArray());
  a.enabled[0]=false;a.step(1/120,{z:1});assert.equal(a.forces[0],0);
});

test('outlet flow opposes vehicle force for forward and reverse commands',()=>{
  const m=makeOutletThruster('outlet',[1,0,0],[0,0,1],35);
  assert.equal(m.axis.dot(m.outletAxis),-1);
  assert.equal(m.column[4],1);
  for(const command of [-1,1]) {
    const centered=makeOutletThruster('center',[0,0,0],[0,0,1],35);
    const sim=new Simulation([centered]);
    for(let i=0;i<120;i++)sim.step(1/120,{z:command});
    assert.ok(sim.velocity.z*command>0, 'vehicle follows the requested direction');
    assert.ok(centered.outletAxis.z*sim.forces[0]*command<0, 'water flows opposite the requested movement');
  }
});
