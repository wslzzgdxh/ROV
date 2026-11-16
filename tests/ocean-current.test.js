import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { currentVector,currentHeading,createCurrentIndicator } from '../src/simulation/ocean-current.js';
import { Simulation,ENVIRONMENTS } from '../src/simulation/physics.js';
import { FishPopulation } from '../src/simulation/fish-behavior.js';

test('current compass agrees with world heading and preserves configured speed',()=>{
  for(const [angle,expected] of [[0,[0,0,1]],[90,[1,0,0]],[180,[0,0,-1]],[270,[-1,0,0]]]){
    const flow=currentVector(.7,angle);
    assert.ok(flow.distanceTo(new Vector3(...expected).multiplyScalar(.7))<1e-10);
    assert.ok(Math.abs(currentHeading(flow)-angle)<1e-8);
  }
});
test('water drag advects an unpowered ROV with the actual current direction',()=>{
  for(const heading of [0,90,180,270]){
    const sim=new Simulation([]);sim.environment=ENVIRONMENTS.openSea;sim.reset();currentVector(.5,heading,sim.current);
    const before=sim.position.clone();for(let i=0;i<240;i++)sim.step(1/120);
    assert.ok(sim.position.clone().sub(before).dot(sim.current)>.05);
  }
});
test('fish and ROV share world current, indicator toggle does not change physical flow',()=>{
  const still=new FishPopulation(),flowing=new FishPopulation(),focus=new Vector3(0,-2,0),current=currentVector(.4,90);
  still.update(1/120,focus);flowing.update(1/120,focus,current);
  flowing.fish.forEach((f,i)=>{
    const drift=f.position.clone().sub(still.fish[i].position);
    assert.ok(Math.abs(drift.x-current.x/120)<1e-9);
    assert.ok(Math.abs(drift.z-current.z/120)<1e-9);
  });
  const indicator=createCurrentIndicator(),saved=current.clone();
  indicator.update(focus,current,ENVIRONMENTS.openSea,true);assert.equal(indicator.root.visible,true);
  indicator.update(focus,current,ENVIRONMENTS.openSea,false);assert.equal(indicator.root.visible,false);assert.ok(current.equals(saved));
  indicator.update(focus,new Vector3(),ENVIRONMENTS.openSea,true);assert.equal(indicator.root.visible,false);
  indicator.root.traverse(o=>{if(o.isInstancedMesh)o.dispose();o.geometry?.dispose();o.material?.dispose();});
});
