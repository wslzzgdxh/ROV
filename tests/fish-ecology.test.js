import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { FishPopulation,reefHeight } from '../src/simulation/fish-behavior.js';
import { createFishGeometry } from '../src/simulation/fish-renderer.js';
import { FISH_SPECIES } from '../src/simulation/fish-species.js';
import { refractedSunDirection } from '../src/simulation/underwater-light.js';

test('fish total lengths are metre-scale and body+tail geometry spans exactly 1 canonical unit',()=>{
  const population=new FishPopulation();assert.equal(population.fish.length,78);
  for(const species of FISH_SPECIES){
    const geometry=createFishGeometry(species);geometry.computeBoundingBox();
    assert.ok(Math.abs(geometry.boundingBox.max.z-.5)<1e-6);
    assert.ok(Math.abs(geometry.boundingBox.min.z+.5)<1e-6);
    const fish=population.fish.filter(f=>f.species===species);
    assert.ok(fish.every(f=>f.length>=species.length[0]&&f.length<=species.length[1]&&f.length<=species.maxLength));
    assert.ok(fish.every(f=>f.cruise>=f.length*species.cruiseBL[0]&&f.cruise<=f.length*species.cruiseBL[1]));
    geometry.dispose();
  }
});
test('swimming obeys speed and turn limits, clears seabed, and pauses at dt=0',()=>{
  const population=new FishPopulation(),rov=new Vector3(0,-2,0),before=population.fish.map(f=>f.position.clone());
  population.update(0,rov);assert.ok(population.fish.every((f,i)=>f.position.equals(before[i])));
  for(let step=0;step<180;step++){
    const previous=population.fish.map(f=>({direction:f.direction.clone(),speed:f.velocity.length()}));
    population.update(1/60,rov);
    population.fish.forEach((f,i)=>{
      assert.ok(f.velocity.length()<=f.length*f.species.burstBL+1e-8);
      assert.ok(f.position.y>reefHeight(f.position.x,f.position.z));
      assert.ok(previous[i].direction.angleTo(f.direction)<=f.turnRate*2/60+1e-6);
      assert.ok(Math.abs(f.velocity.length()-previous[i].speed)<=f.length*9/60+1e-7);
    });
  }
  assert.ok(population.fish.some((f,i)=>f.position.distanceTo(before[i])>.05));
});
test('nearby ROV triggers finite escape and fish return to normal once it leaves',()=>{
  const population=new FishPopulation(),fish=population.fish[0];
  population.update(1/60,fish.position.clone().add(new Vector3(.1,0,0)));
  assert.equal(fish.mode,'escape');assert.equal(fish.panic,1);
  const far=fish.position.clone().add(new Vector3(10,0,0));
  for(let i=0;i<180;i++)population.update(1/60,far);
  assert.equal(fish.panic,0);assert.notEqual(fish.mode,'escape');
});
test('air-water refraction limits underwater solar angle and preserves heading',()=>{
  const grazing=refractedSunDirection(5,90),overhead=refractedSunDirection(90,0);
  assert.ok(grazing.y>.66);assert.ok(Math.abs(grazing.z)<1e-8);assert.ok(grazing.x>0);
  assert.ok(Math.abs(overhead.y-1)<1e-8);
});
