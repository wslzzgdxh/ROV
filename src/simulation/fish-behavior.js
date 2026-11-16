import { Vector3 } from 'three';
import { FISH_SPECIES, randomFor } from './fish-species.js';
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export function reefHeight(x,z){return -10+.10*Math.sin(x*.27)*Math.cos(z*.31)+.06*Math.sin(x*.73+z*.43);}
export function habitatCenter(x,z){return {x:Math.floor(x/24)*24+12,z:Math.floor(z/24)*24+12};}
export class FishPopulation {
  constructor(){
    const random=randomFor(26837);this.time=0;this.fish=[];
    FISH_SPECIES.forEach((species,speciesIndex)=>{
      for(let i=0;i<species.count;i++){
        const length=species.length[0]+random()*(species.length[1]-species.length[0]);
        const school=Math.floor(i/(species.id==='chromis'?12:7));
        const angle=random()*Math.PI*2, radius=1+random()*3;
        const anchor=new Vector3((school-1)*9+(speciesIndex%2)*3,0,6+Math.floor(speciesIndex/2)*7);
        anchor.y=reefHeight(anchor.x,anchor.z)+species.altitude[0]+random()*(species.altitude[1]-species.altitude[0]);
        const cruise=length*(species.cruiseBL[0]+random()*(species.cruiseBL[1]-species.cruiseBL[0]));
        this.fish.push({species,speciesIndex,index:i,length,cruise,anchor,
          position:new Vector3(anchor.x+Math.cos(angle)*radius,anchor.y,anchor.z+Math.sin(angle)*radius),
          velocity:new Vector3(Math.cos(angle),0,-Math.sin(angle)).multiplyScalar(cruise),
          direction:new Vector3(Math.cos(angle),0,-Math.sin(angle)),
          phase:random()*Math.PI*2,beat:2,panic:0,mode:'cruise',turnRate:1.6+random(),
        });
      }
    });
  }
  update(dt,rov,current=new Vector3(),rovSpeed=0,obstacles=[]){
    if(dt<=0)return;this.time+=dt;
    // Snapshot avoids update-order bias in alignment, cohesion and separation.
    const positions=this.fish.map(f=>f.position.clone()),velocities=this.fish.map(f=>f.velocity.clone());
    this.fish.forEach((fish,index)=>{
      const {species,length}=fish, position=positions[index];
      // Recycle only outside the visible neighborhood, never teleport a nearby fish.
      if(Math.hypot(position.x-rov.x,position.z-rov.z)>55){
        const angle=fish.phase+this.time*.01;
        fish.position.set(rov.x+Math.sin(angle)*38,fish.anchor.y,rov.z+Math.cos(angle)*38);
        fish.anchor.x=fish.position.x;fish.anchor.z=fish.position.z;
        fish.anchor.y=reefHeight(fish.anchor.x,fish.anchor.z)+(species.altitude[0]+species.altitude[1])*.5;
        fish.position.y=fish.anchor.y;return;
      }
      const away=position.clone().sub(rov), distance=away.length();
      const alarmDistance=1.1+rovSpeed*.8+length*3;
      if(distance<alarmDistance)fish.panic=1.0;
      else fish.panic=Math.max(0,fish.panic-dt*.55);
      const feeding=(species.id==='goatfish'||species.id==='tang') && Math.sin(this.time*.25+fish.phase)>.4 && fish.panic===0;
      fish.mode=fish.panic>0?'escape':feeding?'forage':'cruise';
      const wander=new Vector3(Math.sin(this.time*.17+fish.phase),Math.sin(this.time*.31+fish.phase)*.12,Math.cos(this.time*.19+fish.phase));
      const goal=fish.anchor.clone().addScaledVector(wander,2.4);
      const floor=reefHeight(position.x,position.z);
      if(feeding)goal.y=floor+length*.6+.08;
      let desired=goal.sub(position).normalize();
      const alignment=new Vector3(),cohesion=new Vector3(),separation=new Vector3();let neighbors=0;
      for(let j=0;j<this.fish.length;j++){
        if(j===index||this.fish[j].species!==species)continue;
        const offset=position.clone().sub(positions[j]),d2=offset.lengthSq();
        if(d2<Math.pow(Math.max(.8,length*8),2)){
          alignment.add(velocities[j]);cohesion.add(positions[j]);neighbors++;
          const space=(length+this.fish[j].length)*1.2;
          if(d2<space*space)separation.addScaledVector(offset,1/Math.max(d2,.0001));
        }
      }
      if(neighbors){
        desired.addScaledVector(alignment.normalize(),species.schooling*.8);
        desired.addScaledVector(cohesion.divideScalar(neighbors).sub(position).normalize(),species.schooling*.5);
        desired.addScaledVector(separation.clampLength(0,2),1.6);
      }
      for(const obstacle of obstacles){
        const limit=obstacle.radius+length*2;
        if(Math.abs(position.x-obstacle.center.x)>limit||Math.abs(position.z-obstacle.center.z)>limit)continue;
        const avoid=position.clone().sub(obstacle.center), d=avoid.length();
        if(d<limit)desired.addScaledVector(avoid.normalize(),(limit-d)/limit*5);
      }
      if(fish.panic>0)desired.addScaledVector(away.normalize(),4*fish.panic);
      if(position.y<floor+length*.7+.05)desired.y+=2;
      if(position.y>-.6)desired.y-=2;
      desired.normalize();
      const oldDirection=fish.direction.clone();
      // Bounded angular velocity, including when desired heading is opposite.
      let angle=oldDirection.angleTo(desired), maxTurn=fish.turnRate*(fish.panic>0?2:1)*dt;
      if(angle>maxTurn){
        const axis=oldDirection.clone().cross(desired);
        if(axis.lengthSq()<1e-10)axis.set(0,1,0);
        fish.direction.applyAxisAngle(axis.normalize(),maxTurn).normalize();
      } else fish.direction.copy(desired);
      const target=fish.panic>0?length*species.burstBL:feeding?fish.cruise*.25:fish.cruise*(.85+.15*Math.sin(this.time*.9+fish.phase));
      const speed=fish.velocity.length(), acceleration=length*(fish.panic>0?9:1.8);
      const next=clamp(target,speed-acceleration*dt,speed+acceleration*dt);
      fish.velocity.copy(fish.direction).multiplyScalar(next);
      // Current advects fish; these are relative-to-water swimming speeds.
      fish.position.addScaledVector(fish.velocity,dt).addScaledVector(current,dt);
      fish.anchor.addScaledVector(current,dt*.1);
      fish.position.y=clamp(fish.position.y,reefHeight(fish.position.x,fish.position.z)+length*.55+.03,-.35);
      fish.beat=1.8+fish.velocity.length()/length*1.4;
    });
  }
}
