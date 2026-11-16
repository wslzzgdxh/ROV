import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {createBranchingAcropora,createTableAcropora,createMassivePorites,createBrainCoral} from './reef-coral-models.js';

function tint(g,color){
  const geometry=g.index?g.toNonIndexed():g.clone();g.dispose();geometry.deleteAttribute('uv');
  const c=new THREE.Color(color),colors=[];
  for(let i=0;i<geometry.attributes.position.count;i++)colors.push(c.r,c.g,c.b);
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));return geometry;
}
function merge(parts){const geometry=mergeGeometries(parts);parts.forEach(g=>g.dispose());geometry.computeBoundingSphere();return geometry;}
function ball(position,scale,color,segments=12){const g=new THREE.SphereGeometry(1,segments,8);g.scale(...scale);g.translate(...position);return tint(g,color);}
function limb(a,b,r1,r2,color){
  const start=new THREE.Vector3(...a),end=new THREE.Vector3(...b),g=new THREE.CylinderGeometry(r2,r1,start.distanceTo(end),6);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),end.clone().sub(start).normalize()));g.translate(...start.add(end).multiplyScalar(.5).toArray());return tint(g,color);
}
function tube(points,radius,color){return tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p))),10,radius,5,false),color);}
function fan(){
  const parts=[];
  for(let i=0;i<14;i++){
    const a=(i/13-.5)*Math.PI*.85,tip=[Math.sin(a)*.62,.25+Math.cos(a)*.65,Math.sin(i*2.4)*.04];
    parts.push(tube([[0,0,0],[tip[0]*.35,.3,0],tip],.012,0x946b83));
    for(let j=1;j<4;j++){const t=j/4;parts.push(limb([tip[0]*t,tip[1]*t,0],[tip[0]*t+.08,tip[1]*t+.09,.015],.006,.003,0xb28c9c));}
  }return merge(parts);
}
function sponge(){
  const parts=[];
  for(let i=0;i<6;i++){
    const a=i*2.4,x=Math.cos(a)*.16,z=Math.sin(a)*.16,h=.28+(i%3)*.12,r=.065;
    const g=new THREE.CylinderGeometry(r,r*.8,h,12,1,true);g.translate(x,h*.5,z);parts.push(tint(g,0x9c7c45));
    const lip=new THREE.TorusGeometry(r,.012,5,12);lip.rotateX(Math.PI/2);lip.translate(x,h,z);parts.push(tint(lip,0xc3aa73));
    parts.push(ball([x,h-.045,z],[.045,.006,.045],0x322e24));
  }return merge(parts);
}
function anemone(){
  const parts=[ball([0,.04,0],[.20,.05,.20],0x776c4a),ball([0,.08,0],[.11,.02,.11],0x8b8051)];
  for(let i=0;i<56;i++){
    const a=i*2.399,r=.04+Math.sqrt(i/56)*.17,h=.12+(i%5)*.018;
    const x=Math.cos(a)*r,z=Math.sin(a)*r;
    parts.push(tube([[x,.06,z],[x*1.08,.12,z*1.08],[x*1.35,h+.08,z*1.35]],.009, i%4?0xaaa76d:0xb7bca0));
    parts.push(ball([x*1.35,h+.08,z*1.35],[.014,.019,.014],0xc3c19a,6));
  }return merge(parts);
}
function clam(){
  const parts=[];
  for(let side=-1;side<=1;side+=2){
    const g=new THREE.SphereGeometry(1,30,14,0,Math.PI*2,0,Math.PI*.5),p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i),ridge=1+.10*Math.cos(Math.atan2(z,x)*9);
      p.setXYZ(i,x*.28*ridge,y*.12+Math.abs(x)*.10,z*.38);
    }
    g.rotateZ(side*.5);g.translate(side*.12,.06,0);g.computeVertexNormals();parts.push(tint(g,0xb9b09a));
  }
  const mantle=new THREE.SphereGeometry(1,36,12),p=mantle.attributes.position;
  for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i);p.setXYZ(i,x*.25,y*.025+.17+Math.sin(z*18)*.025,z*.34);}
  mantle.computeVertexNormals();parts.push(tint(mantle,0x4a8883));return merge(parts);
}
function shell(){
  const g=new THREE.SphereGeometry(1,24,12,0,Math.PI*2,0,Math.PI*.5),p=g.attributes.position;
  for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),rib=1+.055*Math.cos(Math.atan2(z,x)*16);p.setXYZ(i,x*.075* rib,y*.035,z*.095* rib);}
  g.computeVertexNormals();return tint(g,0xd4c3a5);
}
function star(){
  const parts=[ball([0,.018,0],[.045,.025,.045],0x9b654f)];
  for(let i=0;i<5;i++){const a=i*Math.PI*.4;parts.push(tube([[0,.02,0],[Math.cos(a)*.11,.025,Math.sin(a)*.11],[Math.cos(a)*.21,.008,Math.sin(a)*.21]],.024,0x9b654f));}
  return merge(parts);
}
function urchin(){
  const parts=[ball([0,.065,0],[.07,.055,.07],0x282c2e)];
  for(let i=0;i<54;i++){const y=.08+(i/54)*.9,a=i*2.399,r=Math.sqrt(1-y*y),v=new THREE.Vector3(Math.cos(a)*r,y,Math.sin(a)*r);parts.push(limb(v.clone().multiplyScalar(.055).add(new THREE.Vector3(0,.045,0)).toArray(),v.multiplyScalar(.17).add(new THREE.Vector3(0,.045,0)).toArray(),.0035,.0005,0x333336));}
  return merge(parts);
}
function cucumber(){
  const parts=[ball([0,.045,0],[.065,.05,.23],0x544d37)];
  for(let i=0;i<25;i++){const a=i*2.399,z=(i/25-.5)*.4;parts.push(ball([Math.cos(a)*.05,.075+Math.sin(a)*.01,z],[.009,.012,.009],0x6d6548,6));}
  return merge(parts);
}
export function organismCatalog(){return [
  {id:'branch',name:'鹿角状分枝珊瑚',geometry:createBranchingAcropora(),perCell:22,scale:[.6,1.6],reef:true,solid:.52},
  {id:'table',name:'桌状与层板珊瑚',geometry:createTableAcropora(),perCell:12,scale:[.7,1.9],reef:true,solid:.48},
  {id:'brain',name:'脑状珊瑚',geometry:createBrainCoral(),perCell:9,scale:[.6,1.6],reef:true,solid:.5},
  {id:'massive',name:'团块珊瑚',geometry:createMassivePorites(),perCell:12,scale:[.8,2.2],reef:true,solid:.5},
  {id:'fan',name:'扇形软珊瑚',geometry:fan(),perCell:8,scale:[.5,1.3],reef:true,sway:true},
  {id:'sponge',name:'管状海绵',geometry:sponge(),perCell:7,scale:[.6,1.3],reef:true},
  {id:'anemone',name:'海葵',geometry:anemone(),perCell:7,scale:[.65,1.5],reef:true,sway:true},
  {id:'clam',name:'砗磲形双壳类',geometry:clam(),perCell:4,scale:[.6,1.5],reef:true},
  {id:'shell',name:'沙地贝壳',geometry:shell(),perCell:28,scale:[.6,1.5]},
  {id:'star',name:'海星',geometry:star(),perCell:4,scale:[.5,1.3]},
  {id:'urchin',name:'海胆',geometry:urchin(),perCell:6,scale:[.6,1.2],reef:true},
  {id:'cucumber',name:'海参',geometry:cucumber(),perCell:4,scale:[.7,1.3]},
];}
