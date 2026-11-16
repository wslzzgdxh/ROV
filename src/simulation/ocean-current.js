import * as THREE from 'three';

// World compass convention shared with the heading HUD: 0°=+Z, 90°=+X.
// A uniform horizontal flow, not a hydrodynamic/CFD solver.
export function currentVector(speed,heading,target=new THREE.Vector3()){
  const radians=THREE.MathUtils.degToRad(heading);
  return target.set(Math.sin(radians)*speed,0,Math.cos(radians)*speed);
}
export function currentHeading(vector){
  return (THREE.MathUtils.radToDeg(Math.atan2(vector.x,vector.z))+360)%360;
}
export function createCurrentIndicator(){
  const root=new THREE.Group();root.name='OceanCurrentDirection';
  const count=75;
  const material=new THREE.MeshBasicMaterial({color:0x62d9ff,transparent:true,opacity:.44,depthWrite:false});
  const shafts=new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,5),material,count);
  const heads=new THREE.InstancedMesh(new THREE.ConeGeometry(1,1,7),material,count);
  shafts.frustumCulled=heads.frustumCulled=false;root.add(shafts,heads);
  const dummy=new THREE.Object3D(),up=new THREE.Vector3(0,1,0),orientation=new THREE.Quaternion();
  const base=new THREE.Vector3(),direction=new THREE.Vector3();
  return {root,update(focus,current,environment,enabled){
    const speed=current.length();root.visible=enabled&&speed>1e-5;
    if(!root.visible)return;
    direction.copy(current).normalize();orientation.setFromUnitVectors(up,direction);
    const length=.45+Math.min(speed,1.5)*.65,headLength=.19;
    const gridX=Math.floor(focus.x/3)*3,gridZ=Math.floor(focus.z/3)*3;
    let i=0;
    for(let layer=0;layer<3;layer++)for(let x=-2;x<=2;x++)for(let z=-2;z<=2;z++){
      base.set(gridX+x*3,-environment.depth*(.22+layer*.28),gridZ+z*3);
      const inside=Math.abs(base.x)<environment.width/2-.4 && Math.abs(base.z)<environment.length/2-.4;
      dummy.quaternion.copy(orientation);dummy.position.copy(base).addScaledVector(direction,length*.5);
      dummy.scale.set(inside ? .012 : 0,inside ? length : 0,inside ? .012 : 0);dummy.updateMatrix();shafts.setMatrixAt(i,dummy.matrix);
      dummy.position.copy(base).addScaledVector(direction,length+headLength*.5);
      dummy.scale.set(inside ? .065 : 0,inside ? headLength : 0,inside ? .065 : 0);dummy.updateMatrix();heads.setMatrixAt(i,dummy.matrix);i++;
    }
    shafts.instanceMatrix.needsUpdate=heads.instanceMatrix.needsUpdate=true;
  }};
}
