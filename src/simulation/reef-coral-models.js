import * as THREE from 'three';

// Coral relief is generated as indexed triangle meshes with vertex color. The
// cups, grooves, branch walls, and plate rims are all geometry, not albedo maps.
function makeBuilder(){return {positions:[],colors:[],indices:[]};}
function vertex(out,p,c,shade=1){
  const i=out.positions.length/3;
  out.positions.push(p.x,p.y,p.z);out.colors.push(c.r*shade,c.g*shade,c.b*shade);return i;
}
function quad(out,a,b,c,d){out.indices.push(a,b,d,b,c,d);}
function finish(out){
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(out.positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(out.colors,3));
  geometry.setIndex(out.indices);geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
  return geometry;
}
function seeded(seed){const value=Math.sin(seed*127.1+311.7)*43758.5453123;return value-Math.floor(value);}
function palette(hexes){return hexes.map(hex=>new THREE.Color(hex));}
function basisAround(axis){
  const n=axis.clone().normalize(),reference=Math.abs(n.y)<.91?new THREE.Vector3(0,1,0):new THREE.Vector3(1,0,0);
  const u=new THREE.Vector3().crossVectors(n,reference).normalize(),v=new THREE.Vector3().crossVectors(n,u).normalize();
  return {n,u,v};
}

function addCup(out,center,axis,radius,colors,seed=0,segments=9){
  const {n,u,v}=basisAround(axis),rings=[[.56,-.30],[1,.27],[.65,.05]],rows=[];
  for(let ring=0;ring<rings.length;ring++){
    const [radial,height]=rings[ring],row=[];
    for(let j=0;j<segments;j++){
      const a=j/segments*Math.PI*2,variation=1+.045*Math.sin(a*3+seed);
      const p=center.clone().addScaledVector(n,height*radius).addScaledVector(u,Math.cos(a)*radius*radial*variation).addScaledVector(v,Math.sin(a)*radius*radial*variation);
      row.push(vertex(out,p,colors[ring],.93+.1*seeded(seed+ring*29+j)));
    }
    rows.push(row);
  }
  for(let r=0;r<rows.length-1;r++)for(let j=0;j<segments;j++){
    const k=(j+1)%segments;quad(out,rows[r][j],rows[r][k],rows[r+1][k],rows[r+1][j]);
  }
  const bottom=center.clone().addScaledVector(n,-.18*radius),bottomIndex=vertex(out,bottom,colors[2],.65);
  for(let j=0;j<segments;j++)out.indices.push(rows[1][j],rows[1][(j+1)%segments],rows[2][(j+1)%segments],rows[2][(j+1)%segments],bottomIndex,rows[2][j]);
}

function addTube(out,points,radiusStart,radiusEnd,color,seed,segments=11,radial=9){
  const curve=new THREE.CatmullRomCurve3(points),frames=curve.computeFrenetFrames(segments,false),rows=[];
  for(let i=0;i<=segments;i++){
    const t=i/segments,center=curve.getPointAt(t),radius=THREE.MathUtils.lerp(radiusStart,radiusEnd,t)*(1+.035*Math.sin(t*17+seed));
    const row=[];
    for(let j=0;j<radial;j++){
      const a=j/radial*Math.PI*2,normal=frames.normals[i],binormal=frames.binormals[i];
      const p=center.clone().addScaledVector(normal,Math.cos(a)*radius).addScaledVector(binormal,Math.sin(a)*radius);
      row.push(vertex(out,p,color,.9+.14*seeded(seed+i*31+j)));
    }
    rows.push(row);
  }
  for(let i=0;i<segments;i++)for(let j=0;j<radial;j++)quad(out,rows[i][j],rows[i][(j+1)%radial],rows[i+1][(j+1)%radial],rows[i+1][j]);
  return {curve,frames};
}

function growAcroporaBranch(out,base,direction,length,radius,depth,seed,colors){
  const axis=direction.clone().normalize(),side=new THREE.Vector3().crossVectors(axis,new THREE.Vector3(0,0,1));
  if(side.lengthSq()<.01)side.set(1,0,0);side.normalize();
  const drift=(seeded(seed)-.5)*.15*length,tip=base.clone().addScaledVector(axis,length).addScaledVector(side,drift);
  const p1=base.clone().lerp(tip,.30).addScaledVector(axis,.05*length),p2=base.clone().lerp(tip,.72).addScaledVector(side,drift*.35).addScaledVector(axis,.04*length);
  const {curve,frames}=addTube(out,[base,p1,p2,tip],radius,radius*.24,colors[0],seed);
  const tangent=curve.getTangentAt(.98);addCup(out,tip,tangent,radius*1.55,colors.slice(1),seed+41,8);
  for(let i=1;i<=2;i++){
    const t=.35+i*.20,center=curve.getPointAt(t),frameIndex=Math.min(10,Math.round(t*11));
    const a=seeded(seed+i*7)*Math.PI*2,radial=frames.normals[frameIndex].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[frameIndex],Math.sin(a)).normalize();
    const surface=center.clone().addScaledVector(radial,radius*(1-t)*.76);
    addCup(out,surface,radial,radius*.62,colors.slice(1),seed+i*97,7);
  }
  if(depth===0)return;
  const branches=depth===2?3:2;
  for(let i=0;i<branches;i++){
    const t=.43+i*.14,origin=curve.getPointAt(t),tangentAt=curve.getTangentAt(t);
    const angle=seeded(seed*3+i*11)*Math.PI*2,frame=frames.normals[Math.round(t*11)],binormal=frames.binormals[Math.round(t*11)];
    const radial=frame.clone().multiplyScalar(Math.cos(angle)).addScaledVector(binormal,Math.sin(angle));
    const childDirection=tangentAt.multiplyScalar(.42).addScaledVector(radial,.74).add(new THREE.Vector3(0,.26,0)).normalize();
    growAcroporaBranch(out,origin,childDirection,length*(.51+.1*seeded(seed+i)),radius*.61,depth-1,seed*1.73+i*13,colors);
  }
}

export function createBranchingAcropora(){
  const out=makeBuilder(),colors=palette(['#9d795c','#d3b891','#b89c79','#51463b']);
  const trunk=new THREE.Vector3(0,0,0);
  addTube(out,[trunk,new THREE.Vector3(.015,.22,-.01),new THREE.Vector3(-.03,.55,.02),new THREE.Vector3(0,.78,0)],.11,.045,colors[0],7,18,12);
  const primaryCount=9;
  for(let i=0;i<primaryCount;i++){
    const a=i/primaryCount*Math.PI*2,radial=new THREE.Vector3(Math.cos(a),0,Math.sin(a));
    const start=new THREE.Vector3(radial.x*.035,.1+(i%3)*.08,radial.z*.035);
    const direction=radial.multiplyScalar(.54+seeded(i+8)*.2).add(new THREE.Vector3(0,.82,0)).normalize();
    growAcroporaBranch(out,start,direction,.53+seeded(i+22)*.38,.067,2,i+17,colors);
  }
  return finish(out);
}

function plateHeight(radius,angle,baseY,seed){
  const edge=radius*(1+.055*Math.sin(angle*5+seed)+.028*Math.sin(angle*11-seed*.7));
  const wave=.025*Math.sin(angle*7+radius*8+seed)+.012*Math.sin(angle*15-radius*5);
  return {edge,y:baseY+wave-.035*(radius/Math.max(edge,.001))**2};
}
function addPlate(out,center,radius,baseY,seed,colors){
  const radialSteps=14,segments=84,top=[],bottom=[];
  for(let r=0;r<=radialSteps;r++){
    const t=r/radialSteps,topRow=[],bottomRow=[];
    for(let j=0;j<segments;j++){
      const a=j/segments*Math.PI*2,{edge,y}=plateHeight(radius*t,a,baseY,seed),rr=edge*t;
      const p=new THREE.Vector3(center.x+Math.cos(a)*rr,y,center.z+Math.sin(a)*rr),under=p.clone();under.y-=.035;
      const shade=.9+.13*seeded(seed+r*23+j);
      topRow.push(vertex(out,p,colors[0],shade));bottomRow.push(vertex(out,under,colors[1],shade*.97));
    }
    top.push(topRow);bottom.push(bottomRow);
  }
  for(let r=0;r<radialSteps;r++)for(let j=0;j<segments;j++){
    const k=(j+1)%segments;quad(out,top[r][j],top[r][k],top[r+1][k],top[r+1][j]);
    quad(out,bottom[r+1][j],bottom[r+1][k],bottom[r][k],bottom[r][j]);
  }
  for(let j=0;j<segments;j++){
    const k=(j+1)%segments;quad(out,top[radialSteps][j],top[radialSteps][k],bottom[radialSteps][k],bottom[radialSteps][j]);
  }
  const cupColors=[colors[2],colors[3],colors[4]];
  const count=Math.round(radius*radius*540),golden=2.3999632297;
  for(let i=0;i<count;i++){
    const rr=radius*Math.sqrt((i+.5)/count),a=i*golden+seed*.23,{edge,y}=plateHeight(rr,a,baseY,seed);
    const x=center.x+Math.cos(a)*Math.min(rr,edge*.98),z=center.z+Math.sin(a)*Math.min(rr,edge*.98);
    const point=new THREE.Vector3(x,y+.012,z),normal=new THREE.Vector3(-.08*Math.cos(a),1,-.08*Math.sin(a)).normalize();
    addCup(out,point,normal,.011+seeded(seed+i)*.009,cupColors,seed+i,7);
  }
}

export function createTableAcropora(){
  const out=makeBuilder(),colors=palette(['#ac8e73','#847261','#d4b797','#cbb18e','#51483e']);
  const trunk=new THREE.Vector3(0,0,0),up=new THREE.Vector3(0,1,0);
  addTube(out,[trunk,new THREE.Vector3(.02,.24,0),new THREE.Vector3(-.04,.58,.03),new THREE.Vector3(.02,.91,0)],.11,.035,colors[1],31,20,12);
  for(let i=0;i<5;i++){
    const a=i/5*Math.PI*2,dir=new THREE.Vector3(Math.cos(a),.32,Math.sin(a)).normalize();
    growAcroporaBranch(out,new THREE.Vector3(0,.35,0),dir,.30,.045,1,41+i,colors.slice(0,4));
  }
  addPlate(out,new THREE.Vector3(0,0,0),.74,.43,5,colors);
  addPlate(out,new THREE.Vector3(.07,0,-.05),.59,.69,17,colors);
  addPlate(out,new THREE.Vector3(-.08,0,.06),.92,.91,28,colors);
  void up;
  return finish(out);
}

function domePoint(rx,ry,rz,theta,phi,brain,seed){
  const x=Math.sin(theta)*Math.cos(phi),y=Math.cos(theta),z=Math.sin(theta)*Math.sin(phi);
  const groove=brain?Math.sin(phi*7+Math.sin(theta*9+seed)*1.8+Math.sin(phi*2.1)*.7)*.032:0;
  const rough=.022*Math.sin(phi*5+theta*8+seed)+.012*Math.sin(phi*13-theta*5+seed*2);
  const radial=1+groove+rough;
  return new THREE.Vector3(rx*x*radial,.025+ry*y*radial,rz*z*radial);
}
function makeDomeMesh(out,rx,ry,rz,brain,colors,seed){
  const rings=34,segments=96,rows=[];
  const top=vertex(out,new THREE.Vector3(0,.025+ry,0),colors[0]);
  for(let r=1;r<=rings;r++){
    const theta=r/rings*Math.PI/2,row=[];
    for(let j=0;j<segments;j++){
      const phi=j/segments*Math.PI*2,p=domePoint(rx,ry,rz,theta,phi,brain,seed),shade=.88+.16*seeded(r*71+j*13+seed);
      row.push(vertex(out,p,colors[0],shade));
    }
    rows.push(row);
  }
  for(let j=0;j<segments;j++)out.indices.push(top,rows[0][j],rows[0][(j+1)%segments]);
  for(let r=0;r<rows.length-1;r++)for(let j=0;j<segments;j++)quad(out,rows[r][j],rows[r][(j+1)%segments],rows[r+1][(j+1)%segments],rows[r+1][j]);
  const bottom=vertex(out,new THREE.Vector3(0,.015,0),colors[0],.8);
  for(let j=0;j<segments;j++)out.indices.push(rows[rings-1][j],bottom,rows[rings-1][(j+1)%segments]);
}
function addDomeCorallites(out,rx,ry,rz,brain,colors,seed,count){
  const golden=2.3999632297;
  for(let i=0;i<count;i++){
    const u=(i+.5)/count,theta=Math.acos(1-u),phi=i*golden+seed*.31;
    const point=domePoint(rx,ry,rz,theta,phi,brain,seed),normal=new THREE.Vector3(point.x/(rx*rx),Math.max(.25,point.y-.02)/(ry*ry),point.z/(rz*rz)).normalize();
    point.addScaledVector(normal,.004);
    const radius=(brain?.009:.012)+seeded(seed+i*3)*.009;
    addCup(out,point,normal,radius,colors.slice(1),seed+i*19,7);
  }
}
export function createMassivePorites(){
  const out=makeBuilder(),colors=palette(['#b59c77','#d3b893','#c3a77f','#8a7258']);
  const rx=.67,ry=.68,rz=.62;makeDomeMesh(out,rx,ry,rz,false,colors,19);addDomeCorallites(out,rx,ry,rz,false,colors,19,920);return finish(out);
}
export function createBrainCoral(){
  const out=makeBuilder(),colors=palette(['#91866f','#c2b08e','#aa9976','#51483c']);
  const rx=.62,ry=.55,rz=.64;makeDomeMesh(out,rx,ry,rz,true,colors,71);addDomeCorallites(out,rx,ry,rz,true,colors,71,760);return finish(out);
}
