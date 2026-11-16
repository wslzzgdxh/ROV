import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyUnderwaterMaterial } from './underwater-light.js';
import { FISH_SPECIES } from './fish-species.js';

function colored(geometry,color){
  const flat=geometry.index?geometry.toNonIndexed():geometry.clone();geometry.dispose();flat.deleteAttribute('uv');
  const colors=[];for(let i=0;i<flat.attributes.position.count;i++)colors.push(...color);
  flat.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));return flat;
}
function fin(points,color){
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));g.computeVertexNormals();return colored(g,color);
}
// Canonical total length is exactly 1: snout z=+.5, caudal tips z=-.5.
export function createFishGeometry(species){
  const positions=[],colors=[],indices=[],rings=24,sides=16;
  for(let ring=0;ring<=rings;ring++){
    const t=ring/rings,z=-.32+t*.82,shape=Math.pow(Math.sin(Math.PI*t),.72);
    const radius=Math.max(.015,shape),height=species.depthRatio*.5*radius,width=species.widthRatio*.5*radius;
    for(let side=0;side<=sides;side++){
      const angle=side/sides*Math.PI*2,x=Math.cos(angle)*width,y=Math.sin(angle)*height;
      positions.push(x,y,z);
      const shade=.64+.36*(1-Math.sin(angle))*.5;
      let color=species.color.map(v=>v*shade);
      const band=species.stripes>0 && Math.cos((z+.35)*species.stripes*Math.PI*2/.85)>.65;
      if(band)color=color.map(v=>v*(species.id==='goatfish'?.48:.16));
      if(species.id==='sergeant'&&y>0&&z>.05)color=[color[0]*1.08,color[1],color[2]*.65];
      if(Math.abs(z-.23)<.015&&Math.abs(x)>width*.85)color=color.map(v=>v*.5);
      colors.push(...color);
      if(ring<rings&&side<sides){const a=ring*(sides+1)+side,b=a+sides+1;indices.push(a,a+1,b,b,a+1,b+1);}
    }
  }
  const body=new THREE.BufferGeometry();body.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));body.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));body.setIndex(indices);body.computeVertexNormals();
  const flat=body.toNonIndexed();body.dispose();const parts=[flat];
  const h=species.depthRatio*.5,finColor=species.color.map(v=>v*.75);
  parts.push(fin([0,h*.8,.24, 0,h*1.38,.10, 0,h*1.25,-.22, 0,h*.8,.24, 0,h*1.25,-.22, 0,h*.5,-.29],finColor));
  parts.push(fin([0,-h*.65,.04, 0,-h*1.28,-.16, 0,-h*.5,-.28],finColor));
  for(const sign of [-1,1])parts.push(fin([sign*species.widthRatio*.38,0,.20, sign*species.widthRatio*1.05,-h*.3,.01, sign*species.widthRatio*.35,-h*.4,.05],finColor));
  const fork=species.tailFork;
  parts.push(fin([0,0,-.29, 0,h*.85,-.5, 0,0,-.5+fork, 0,0,-.29, 0,0,-.5+fork, 0,-h*.85,-.5],finColor));
  for(const sign of [-1,1]){
    const eye=new THREE.SphereGeometry(.012,8,6);eye.translate(sign*species.widthRatio*.40,h*.26,.34);parts.push(colored(eye,[.009,.015,.019]));
    if(species.id==='goatfish'){
      const start=new THREE.Vector3(sign*.025,-h*.45,.43),end=new THREE.Vector3(sign*.05,-h*.45-.10,.46);
      const barbel=new THREE.CylinderGeometry(.002,.003,start.distanceTo(end),5);barbel.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),end.clone().sub(start).normalize()));barbel.translate(...start.add(end).multiplyScalar(.5).toArray());parts.push(colored(barbel,[.72,.66,.52]));
    }
  }
  const geometry=mergeGeometries(parts);parts.forEach(p=>p.dispose());geometry.computeBoundingSphere();return geometry;
}
export function createFishRenderer(population){
  const root=new THREE.Group();root.name='ReefFish_RealScale';
  const batches=FISH_SPECIES.map(species=>{
    const fish=population.fish.filter(f=>f.species===species),geometry=createFishGeometry(species);
    const swim=new THREE.InstancedBufferAttribute(new Float32Array(fish.length*3),3);swim.setUsage(THREE.DynamicDrawUsage);geometry.setAttribute('fishSwim',swim);
    const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.52,metalness:.08,side:THREE.DoubleSide});
    material.onBeforeCompile=shader=>{
      shader.vertexShader='attribute vec3 fishSwim;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        float rear=clamp((.30-position.z)/.8,0.,1.);
        transformed.x+=sin(fishSwim.x+position.z*8.)*fishSwim.z*rear*rear;
      `);
    };
    applyUnderwaterMaterial(material);
    const mesh=new THREE.InstancedMesh(geometry,material,fish.length);mesh.name=species.scientific;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;root.add(mesh);
    return {mesh,fish,swim};
  });
  const dummy=new THREE.Object3D(),forward=new THREE.Vector3(0,0,1);
  return {root,update(dt){
    batches.forEach(({mesh,fish,swim})=>{
      fish.forEach((f,i)=>{
        f.swimPhase=(f.swimPhase||f.phase)+dt*f.beat*Math.PI*2;
        dummy.position.copy(f.position);dummy.quaternion.setFromUnitVectors(forward,f.direction);dummy.scale.setScalar(f.length);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
        swim.setXYZ(i,f.swimPhase,f.beat,f.mode==='escape'?.12:.055);
      });mesh.instanceMatrix.needsUpdate=true;swim.needsUpdate=true;
    });
  }};
}
