import * as THREE from 'three';
import { randomFor } from './fish-species.js';
import { applyUnderwaterMaterial } from './underwater-light.js';
import { reefHeight } from './fish-behavior.js';
import { organismCatalog } from './reef-organisms.js';

const detailedCorals=new Set(['branch','table','brain','massive']);

export function createReefHabitat(){
  const root=new THREE.Group();root.name='GreatBarrierReefInspiredHabitat';
  const time={value:0},flow={value:new THREE.Vector3()},catalog=organismCatalog().map(entry=>({...entry,perCell:Math.max(1,Math.round(entry.perCell*(detailedCorals.has(entry.id)?.08:.22)))}));
  catalog.push(
    {id:'rock',name:'礁石基座',geometry:new THREE.IcosahedronGeometry(1,1),color:0x777365,perCell:8,scale:[.3,.9],reef:true,solid:1},
    {id:'rubble',name:'碎珊瑚与砂砾',geometry:new THREE.DodecahedronGeometry(1,0),color:0xb0a58a,perCell:90,scale:[.02,.11]},
  );
  const batches=catalog.map(entry=>{
    const material=new THREE.MeshStandardMaterial({color:entry.color||0xffffff,vertexColors:!entry.color,roughness:.88,side:THREE.DoubleSide});
    if(entry.sway)material.onBeforeCompile=shader=>{
      shader.uniforms.reefTime=time;shader.uniforms.reefFlow=flow;
      shader.vertexShader='uniform float reefTime;uniform vec3 reefFlow;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        float swayWeight=pow(max(0.,position.y),1.5);
        transformed.x+=(sin(reefTime*1.2+position.x*5.)*.025+reefFlow.x*.06)*swayWeight;
        transformed.z+=(cos(reefTime*.9+position.z*4.)*.018+reefFlow.z*.06)*swayWeight;`);
    };
    applyUnderwaterMaterial(material);
    const mesh=new THREE.InstancedMesh(entry.geometry,material,entry.perCell*25);mesh.name=entry.name;mesh.frustumCulled=false;root.add(mesh);
    return {entry,mesh};
  });
  let lastCell='',obstacles=[];
  const dummy=new THREE.Object3D(),color=new THREE.Color(),centers=[[4.5,5],[13.5,11.5],[5.5,14.5]];

  function update(focus,dt=0,current=new THREE.Vector3()){
    time.value+=dt;flow.value.copy(current);
    const cx=Math.floor(focus.x/18),cz=Math.floor(focus.z/18),key=`${cx},${cz}`;
    if(key===lastCell)return;lastCell=key;obstacles=[];
    batches.forEach(({entry,mesh})=>{
      let index=0;
      for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++){
        const tx=cx+dx,tz=cz+dz;
        const seed=(Math.imul(tx,73856093)^Math.imul(tz,19349663)^Math.imul(entry.id.length*entry.id.charCodeAt(0),83492791))>>>0;
        const random=randomFor(seed);
        for(let i=0;i<entry.perCell;i++){
          const patch=i%3,angle=random()*Math.PI*2,radius=Math.sqrt(random())*3.8;
          const x=tx*18+(entry.reef?centers[patch][0]+Math.cos(angle)*radius:random()*18);
          const z=tz*18+(entry.reef?centers[patch][1]+Math.sin(angle)*radius:random()*18);
          const scale=entry.scale[0]+random()*(entry.scale[1]-entry.scale[0]);
          dummy.position.set(x,reefHeight(x,z),z);dummy.rotation.set(0,random()*Math.PI*2,0);dummy.scale.setScalar(scale);
          if(entry.id==='rock'){dummy.scale.y*=.4;dummy.position.y+=scale*.17;}
          if(entry.id==='rubble'){dummy.scale.y*=.5;dummy.position.y+=scale*.2;}
          dummy.updateMatrix();mesh.setMatrixAt(index,dummy.matrix);
          color.setHSL(.04+(random()*.10),.09+random()*.17,.68+random()*.18);mesh.setColorAt(index,color);
          if(entry.solid){
            const radius=scale*entry.solid;
            obstacles.push({center:dummy.position.clone().add(new THREE.Vector3(0,radius*.45,0)),radius});
          }
          index++;
        }
      }
      mesh.count=index;mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    });
  }
  return {root,ready:Promise.resolve(),dispose(){},get obstacles(){return obstacles;},get types(){return catalog.map(e=>e.name);},get organismCount(){return batches.reduce((n,{entry})=>n+entry.perCell*25,0);},update};
}
