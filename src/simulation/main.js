import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import modelUrl from '../../rov3d模型.glb?url';
import { refineSourceScene } from '../model/refine-surface.js';
import { createSourceROV } from '../model/source-components.js';
import { installOperableMotors } from '../model/operable-motors.js';
import { currentVector, currentHeading, createCurrentIndicator } from './ocean-current.js';
import { refractedSunDirection } from './underwater-light.js';
import { FISH_SPECIES } from './fish-species.js';
import { createOpenSea, sunOffset } from './open-sea.js';
import { ENVIRONMENTS, Simulation, makeOutletThruster, matrixRank } from './physics.js';

const $ = id => document.getElementById(id), viewport = $('viewport');
let renderer, scene, camera, controls, sim, vehicle, environmentGroup, motors = [], arrows = [], obstacles = [];
let openSea, sun, ambient, currentIndicator;
let paused = false, accumulator = 0, previous = 0, lastUI = 0;
const cameraEffect = { enabled: false, turbidity: 35, particles: 25, scatter: 20, noise: 12, vignette: 15 };
let effectCanvas, effectContext;
const effectNoise = document.createElement('canvas'); effectNoise.width = 128; effectNoise.height = 72;
const effectNoiseContext = effectNoise.getContext('2d');
const effectParticles = Array.from({ length: 140 }, (_, i) => ({x:(i*.61803398875)%1,y:(i*.75487766625)%1,r:.6+(i*17%18)/10,phase:i*2.31}));
const keys = new Set(), step = 1 / 120;
const controlKeys = new Set(['KeyW','KeyS','KeyA','KeyD','KeyR','KeyF','KeyQ','KeyE','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','ShiftLeft','ShiftRight','Space','Backspace']);
function clearKeys() { keys.clear(); }
function input() {
  const pair = (positive, negative) => Number(keys.has(positive)) - Number(keys.has(negative));
  return { x: pair('KeyA','KeyD'), y: pair('KeyR','KeyF'), z: pair('ArrowUp','ArrowDown'),
    yaw: pair('ArrowLeft','ArrowRight'), pitch: pair('KeyS','KeyW'), roll: pair('KeyE','KeyQ'), boost: keys.has('ShiftLeft') || keys.has('ShiftRight') };
}
function reset() { clearKeys(); accumulator = 0; sim.reset(); syncVehicle(); openSea?.update(0,sim.position); }
function syncVehicle() { vehicle.position.copy(sim.position); vehicle.quaternion.copy(sim.orientation); }
function setPaused(value) {
  paused = value; clearKeys(); accumulator = 0;
  $('pause').textContent = paused ? '继续' : '暂停'; $('step').disabled = !paused;
}
function disposeEnvironment() {
  openSea?.dispose?.();
  if (!environmentGroup) return;
  scene.remove(environmentGroup);
  const geometries=new Set(),materials=new Set(),textures=new Set();
  environmentGroup.traverse(o => {
    if(o.isInstancedMesh)o.dispose();
    if(o.geometry)geometries.add(o.geometry);
    for(const material of Array.isArray(o.material)?o.material:[o.material])if(material){
      materials.add(material);
      for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
      for(const uniform of Object.values(material.uniforms||{}))if(uniform?.value?.isTexture)textures.add(uniform.value);
    }
  });
  geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());
}
function updateCurrent(){
  currentVector(Number($('flow').value),Number($('flow-heading').value),sim.current);
  $('flow-value').textContent=`${sim.current.length().toFixed(2)} m/s`;
  $('flow-heading-value').textContent=`${Math.round(currentHeading(sim.current.length()>0?sim.current:currentVector(1,Number($('flow-heading').value))))}°`;
}
function updateSun() {
  const elevation=Number($('sun-elevation').value), azimuth=Number($('sun-azimuth').value), brightness=Number($('sun-brightness').value);
  $('sun-elevation-value').textContent=`${elevation}°`;
  $('sun-azimuth-value').textContent=`${azimuth}°`;
  $('sun-brightness-value').textContent=`${brightness.toFixed(2)}×`;
  sun.intensity=4*brightness;
  ambient.intensity=.25+brightness*1.8;
  const focus=sim?.position || new THREE.Vector3();
  sun.target.position.copy(focus); sun.position.copy(focus).add((openSea?refractedSunDirection(elevation,azimuth).multiplyScalar(50):sunOffset(elevation,azimuth)));
  openSea?.setSun(elevation,azimuth,brightness);
}
function buildEnvironment() {
  disposeEnvironment(); openSea = null; obstacles = []; environmentGroup = new THREE.Group(); scene.add(environmentGroup);
  const e = ENVIRONMENTS[$('environment').value], ocean = $('environment').value === 'ocean';
  sim.environment = e;
  scene.background = new THREE.Color(ocean ? 0x073b4d : 0x103746);
  scene.fog = new THREE.FogExp2(scene.background, ocean ? 0.035 : 0.013);
  const isOpen=$('environment').value==='openSea';
  $('sea-description').hidden=!isOpen;
  $('species-guide').hidden=!isOpen;
  if(isOpen){
    const sea=openSea=createOpenSea();environmentGroup.add(sea.root);
    $('status').textContent='正在生成珊瑚三维模型与海床…';
    sea.ready.then(()=>{
      if(openSea===sea)$('status').textContent='海底场景就绪 · 点击画面驾驶';
    }).catch(error=>{
      if(openSea===sea)$('status').textContent=`海底资源载入失败：${error.message}`;
      console.error(error);
    });
    scene.background=new THREE.Color(0x0a4b5a);scene.fog=new THREE.FogExp2(scene.background,.025);
  } else {
  $('status').textContent='模型就绪 · 点击画面驾驶';
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(e.width,e.length),new THREE.MeshStandardMaterial({color:ocean ? 0x6c7964 : 0x427b86,roughness:0.95}));
  floor.rotation.x = -Math.PI/2; floor.position.y = -e.depth; environmentGroup.add(floor);
  const grid = new THREE.GridHelper(Math.max(e.width,e.length),ocean ? 48 : 32,0x73b4b0,0x40737a); grid.position.y = -e.depth+0.01; environmentGroup.add(grid);
  const boxGeometry = new THREE.BoxGeometry(e.width,e.depth,e.length);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(boxGeometry),new THREE.LineBasicMaterial({color:0x76c5c6,transparent:true,opacity:0.5}));
  edges.position.y = -e.depth/2; environmentGroup.add(edges);
  const walls = new THREE.Mesh(boxGeometry,new THREE.MeshBasicMaterial({color:0x52b6c4,transparent:true,opacity:0.035,side:THREE.BackSide,depthWrite:false})); walls.position.copy(edges.position); environmentGroup.add(walls);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(e.width,e.length),new THREE.MeshBasicMaterial({color:0x79d9d7,transparent:true,opacity:0.12,side:THREE.DoubleSide,depthWrite:false})); water.rotation.x=-Math.PI/2; environmentGroup.add(water);
  if (ocean) for (let i=0;i<14;i++) {
    const radius=0.8+(i%4)*0.38;
    const center=new THREE.Vector3(Math.sin(i*2.4)*e.width*0.35,-e.depth+radius,Math.cos(i*2.4)*e.length*0.35);
    const rock=new THREE.Mesh(new THREE.IcosahedronGeometry(radius,1),new THREE.MeshStandardMaterial({color:0x526a63,roughness:1}));
    rock.position.copy(center); environmentGroup.add(rock); obstacles.push({center,radius});
  }
  }
  $('scene-name').textContent=e.label;
  controls.maxDistance=isOpen?60:Math.max(e.width,e.length)*1.5;
  reset(); camera.position.copy(sim.position).add(new THREE.Vector3(4,3,-5)); controls.target.copy(sim.position); controls.update();
  openSea?.update(0,sim.position);updateSun();
}
function physicsStep() {
  sim.step(step,input(),{emergency:keys.has('Space'),manual:$('mode').value==='manual',obstacles:openSea?.obstacles || obstacles});
  syncVehicle();
  openSea?.update(step,sim.position,sim.current,sim.velocity.length());
  motors.forEach((m,i)=>{
    m.angle += sim.forces[i]/m.spec.maxForce * 22 * step * m.rotationDirection;
    m.group.quaternion.setFromAxisAngle(m.localAxis,m.angle).multiply(m.rest);
  });
}
function updateUI() {
  $('depth').textContent=`${(-sim.position.y).toFixed(2)} m`;
  $('speed').textContent=`${sim.velocity.length().toFixed(2)} m/s`;
  const forward=new THREE.Vector3(0,0,1).applyQuaternion(sim.orientation);
  $('heading').textContent=`${((THREE.MathUtils.radToDeg(Math.atan2(forward.x,forward.z))+360)%360).toFixed(0)}°`;
  $('contact').textContent=paused?'已暂停':keys.has('Space')?'电机急停':sim.contact?'边界接触':'运行中';
  const flowSpeed=sim.current.length();
  $('current-hud').hidden=!$('show-current').checked;
  $('current-hud').textContent=flowSpeed<1e-5?'洋流 · 静水':`洋流 → ${Math.round(currentHeading(sim.current))}° · ${flowSpeed.toFixed(2)} m/s`;
  const residual=Math.hypot(...sim.residual).toFixed(1);
  const active=sim.motors.filter((_,i)=>sim.enabled[i]);
  $('allocation').textContent=`布局秩 ${matrixRank(active)}/6 · 分配残差 ${residual}（N / N·m 分量范数）。侧移与升降可能耦合，当前布局无法独立实现所有运动。`;
  motors.forEach((m,i)=>{
    const f=sim.forces[i],ratio=f/m.spec.maxForce;
    m.output.textContent=`${f.toFixed(1)}`;
    m.fill.style.left=`${ratio<0?50+ratio*50:50}%`; m.fill.style.width=`${Math.abs(ratio)*50}%`;
    m.fill.style.background=ratio<0?'#f0b875':'#6de0b8';
    arrows[i].visible=$('arrows').checked && Math.abs(f)>0.15;
    arrows[i].setDirection(m.spec.outletAxis.clone().multiplyScalar(f<0?-1:1)); arrows[i].setLength(0.15+Math.abs(ratio)*0.8,0.1,0.065);
  });
}
function frame(time) {
  requestAnimationFrame(frame);
  if(!sim) return;
  const dt=previous?Math.min((time-previous)/1000,0.1):0; previous=time;
  if(!paused && !document.hidden) {
    accumulator+=dt;
    while(accumulator>=step){ physicsStep(); accumulator-=step; }
  }
  const mode=$('camera').value;
  controls.enabled=mode==='orbit';
  if(mode==='orbit') controls.update();
  else if(mode==='fpv') {
    camera.position.copy(new THREE.Vector3(0,0.07,0.55).applyQuaternion(sim.orientation).add(sim.position));
    camera.up.copy(new THREE.Vector3(0,1,0).applyQuaternion(sim.orientation));
    camera.lookAt(new THREE.Vector3(0,0.07,3).applyQuaternion(sim.orientation).add(sim.position));
  } else {
    camera.up.set(0,1,0);
    const cameraOffset=new THREE.Vector3(3.2,2.1,-4).applyQuaternion(sim.orientation).add(sim.position);
    const lookOffset=openSea?new THREE.Vector3(0,-.8,1.5).applyQuaternion(sim.orientation).add(sim.position):sim.position;
    camera.position.lerp(cameraOffset,1-Math.exp(-dt*4)); camera.lookAt(lookOffset);
  }
  if(time-lastUI>80){updateUI();lastUI=time;}
  sun.target.position.copy(sim.position);
  const elevation=Number($('sun-elevation').value),azimuth=Number($('sun-azimuth').value);
  sun.position.copy(sim.position).add(openSea?refractedSunDirection(elevation,azimuth).multiplyScalar(50):sunOffset(elevation,azimuth));
  currentIndicator.update(sim.position,sim.current,sim.environment,$('show-current').checked);
  renderer.render(scene,camera);
  renderCameraEffect(time);
}
function renderCameraEffect(time) {
  if (!effectContext || !renderer) return;
  if (effectCanvas.width !== renderer.domElement.width || effectCanvas.height !== renderer.domElement.height) {
    effectCanvas.width=renderer.domElement.width; effectCanvas.height=renderer.domElement.height;
  }
  const ratio=renderer.getPixelRatio(), w=viewport.clientWidth, h=viewport.clientHeight, ctx=effectContext;
  ctx.setTransform(ratio,0,0,ratio,0,0); ctx.clearRect(0,0,w,h);
  if (!cameraEffect.enabled) return;
  const turbidity=cameraEffect.turbidity/100, particleLevel=cameraEffect.particles/100, scatter=cameraEffect.scatter/100, noise=cameraEffect.noise/100, vignette=cameraEffect.vignette/100;
  if(turbidity){ctx.fillStyle='rgba(24,111,138,'+(turbidity*.3)+')';ctx.fillRect(0,0,w,h);ctx.fillStyle='rgba(204,225,214,'+(turbidity*.16)+')';ctx.fillRect(0,0,w,h);}
  const seconds=time/1000;
  if(particleLevel) for(const p of effectParticles){
    const x=p.x*w,y=((p.y+seconds*(.018+p.r*.003))%1)*h,r=p.r*(.7+scatter*1.8),a=particleLevel*(.1+(p.phase%5)*.018);
    if(scatter>.08){const glow=ctx.createRadialGradient(x,y,0,x,y,r*4);glow.addColorStop(0,'rgba(231,249,244,'+(a*scatter*2.2)+')');glow.addColorStop(1,'rgba(231,249,244,0)');ctx.fillStyle=glow;ctx.beginPath();ctx.arc(x,y,r*4,0,Math.PI*2);ctx.fill();}
    ctx.fillStyle='rgba(223,244,240,'+a+')';ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
  }
  if(noise>.005){const image=effectNoiseContext.createImageData(128,72),t=Math.floor(seconds*24);for(let i=0;i<image.data.length;i+=4){const v=(i*29+t*71+(i/4*t*13))%251;image.data[i]=image.data[i+1]=image.data[i+2]=v;image.data[i+3]=(v>238?180:v<8?120:0)*noise;}effectNoiseContext.putImageData(image,0,0);ctx.imageSmoothingEnabled=false;ctx.globalAlpha=noise*.62;ctx.drawImage(effectNoise,0,0,w,h);ctx.globalAlpha=1;ctx.imageSmoothingEnabled=true;}
  if(vignette){const g=ctx.createRadialGradient(w/2,h/2,Math.min(w,h)*.18,w/2,h/2,Math.max(w,h)*.72);g.addColorStop(0,'rgba(2,12,19,0)');g.addColorStop(1,'rgba(2,12,19,'+(vignette*.62)+')');ctx.fillStyle=g;ctx.fillRect(0,0,w,h);}
}
async function init(){
  effectCanvas=$('camera-effect-overlay');effectContext=effectCanvas.getContext('2d',{alpha:true});
  renderer=new THREE.WebGLRenderer({antialias:true}); renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.outputColorSpace=THREE.SRGBColorSpace; renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.4; viewport.prepend(renderer.domElement);
  scene=new THREE.Scene(); currentIndicator=createCurrentIndicator();scene.add(currentIndicator.root); camera=new THREE.PerspectiveCamera(55,1,0.03,200); controls=new OrbitControls(camera,renderer.domElement); controls.enableDamping=true;
  ambient=new THREE.HemisphereLight(0xc5f4ff,0x394a35,3);scene.add(ambient);
  sun=new THREE.DirectionalLight(0xe0ffff,4);scene.add(sun,sun.target);
  const gltf=await new GLTFLoader().loadAsync(modelUrl);
  const rebuilt=createSourceROV(refineSourceScene(gltf.scene).scene);
  if(!rebuilt.audit.verified) throw new Error('模型分区核验失败');
  installOperableMotors(rebuilt);
  const root=rebuilt.root, bounds=new THREE.Box3().setFromObject(root), size=bounds.getSize(new THREE.Vector3());
  root.scale.multiplyScalar(1/size.z); root.updateMatrixWorld(true);
  const center=new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3()); root.position.sub(center); root.updateMatrixWorld(true);
  const specs=[];
  rebuilt.components.filter(c=>c.isMotor).forEach((c,i)=>{
    const group=c.movingAssembly;
    const position=group.getWorldPosition(new THREE.Vector3());
    const localAxis=new THREE.Vector3(...group.userData.axis).normalize();
    const axis=localAxis.clone().transformDirection(c.group.matrixWorld);
    const spec=makeOutletThruster(c.id,position.toArray(),axis.toArray(),c.id.startsWith('thruster-')?35:15);specs.push(spec);
    const row=document.createElement('div');row.className='motor';
    const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=true;enabled.setAttribute('aria-label',`启用${c.label}`);
    const label=document.createElement('div'); label.append(document.createTextNode(`${i+1} · ${c.label}`));
    const track=document.createElement('div');track.className='track';const fill=document.createElement('div');fill.className='fill';track.append(fill);label.append(track);
    const output=document.createElement('output');row.append(enabled,label,output);$('motors').append(row);
    enabled.addEventListener('change',()=>{sim.enabled[i]=enabled.checked;clearKeys();});
    motors.push({spec,group,localAxis,rest:group.quaternion.clone(),angle:0,rotationDirection:group.userData.rotationDirection||1,output,fill});
  });
  sim=new Simulation(specs); vehicle=new THREE.Group();vehicle.add(root);scene.add(vehicle);
  // Conservative bounding sphere encloses the entire model at any orientation.
  const centeredBounds=new THREE.Box3().setFromObject(root); let maxRadius=0;
  for(const x of [centeredBounds.min.x,centeredBounds.max.x]) for(const y of [centeredBounds.min.y,centeredBounds.max.y]) for(const z of [centeredBounds.min.z,centeredBounds.max.z]) maxRadius=Math.max(maxRadius,Math.hypot(x,y,z));
  sim.radius=maxRadius;
  specs.forEach(m=>{const arrow=new THREE.ArrowHelper(m.outletAxis,new THREE.Vector3(...m.position),0.4,0x89ffcb);vehicle.add(arrow);arrows.push(arrow);});
  $('species-list').replaceChildren(...FISH_SPECIES.map(species=>{
    const row=document.createElement('p');
    const title=document.createElement('strong');title.textContent=species.name;
    const info=document.createElement('span');
    info.textContent=`${species.scientific} · ${(species.length[0]*100).toFixed(1)}–${species.length[1]*100} cm\n巡游约 ${(species.length[0]*species.cruiseBL[0]).toFixed(2)}–${(species.length[1]*species.cruiseBL[1]).toFixed(2)} m/s（假设范围）`;
    const link=document.createElement('a');link.href=species.source;link.target='_blank';link.rel='noopener';link.textContent='物种资料 ↗';
    row.append(title,document.createElement('br'),info,document.createElement('br'),link);return row;
  }));
  buildEnvironment();
  $('environment').addEventListener('change',buildEnvironment);
  ['sun-elevation','sun-azimuth','sun-brightness'].forEach(id=>$(id).addEventListener('input',updateSun));
  $('pause').addEventListener('click',()=>setPaused(!paused));
  $('step').addEventListener('click',()=>{if(paused){physicsStep();updateUI();}});
  $('reset').addEventListener('click',reset);
  ['flow','flow-heading'].forEach(id=>$(id).addEventListener('input',updateCurrent));
  $('show-current').addEventListener('change',updateUI);
  $('camera').addEventListener('change',()=>{clearKeys(); camera.up.set(0,1,0);controls.target.copy(sim.position);controls.update();});
  $('camera-effect-enabled').addEventListener('change',event=>{cameraEffect.enabled=event.target.checked;});
  document.querySelectorAll('[data-camera-effect]').forEach(input=>input.addEventListener('input',()=>{const key=input.dataset.cameraEffect,value=Number(input.value);cameraEffect[key]=value;$(input.id+'-value').textContent=value+'%';}));
  $('camera-effect-reset').addEventListener('click',()=>{const defaults={turbidity:35,particles:25,scatter:20,noise:12,vignette:15};Object.assign(cameraEffect,defaults);for(const [key,value] of Object.entries(defaults)){$('camera-'+key).value=value;$('camera-'+key+'-value').textContent=value+'%';}$('camera-effect-enabled').checked=false;cameraEffect.enabled=false;});
  $('mode').addEventListener('change',clearKeys);
  viewport.addEventListener('pointerdown',()=>viewport.focus());
  viewport.addEventListener('keydown',event=>{
    if(!controlKeys.has(event.code))return;event.preventDefault();
    if(event.code==='Backspace'){if(!event.repeat)reset();return;} keys.add(event.code);
  });
  window.addEventListener('keyup',event=>keys.delete(event.code));
  window.addEventListener('blur',clearKeys);viewport.addEventListener('blur',clearKeys);
  document.addEventListener('visibilitychange',()=>{clearKeys();accumulator=0;previous=0;});
  new ResizeObserver(()=>{const w=viewport.clientWidth,h=viewport.clientHeight; renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}).observe(viewport);
  updateUI();requestAnimationFrame(frame);
}
init().catch(error=>{$('status').textContent=`载入失败：${error.message}`;viewport.dataset.error=error.message;console.error(error);});
