import * as THREE from 'three';
import { FishPopulation } from './fish-behavior.js';
import { createFishRenderer } from './fish-renderer.js';
import { createReefHabitat } from './reef-habitat.js';
import { refractedSunDirection } from './underwater-light.js';
import { FISH_COUNT } from './fish-species.js';

// Only the visible neighborhood is drawn. Coordinates and physics have no X/Z walls.
export const SEA_RADIUS = 300;
export function wrapNear(value, focus, span = 100) {
  return focus + ((value - focus + span / 2) % span + span) % span - span / 2;
}
export function sunOffset(elevation, azimuth, radius = 50) {
  const el = THREE.MathUtils.degToRad(elevation), az = THREE.MathUtils.degToRad(azimuth);
  return new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).multiplyScalar(radius);
}
export function createOpenSea() {
  const root = new THREE.Group(); root.name='OpenSea_10m';
  const animated = [];
  let elapsed = 0;
  const fallbackTexture=(r,g,b,color=false)=>{
    const texture=new THREE.DataTexture(new Uint8Array([r,g,b,255]),1,1,THREE.RGBAFormat);
    texture.needsUpdate=true;if(color)texture.colorSpace=THREE.SRGBColorSpace;return texture;
  };
  const uniforms = {
    time:{value:0},strength:{value:1},sunlight:{value:new THREE.Vector3(.5,1,.5).normalize()},
    sandColorMap:{value:fallbackTexture(190,174,132,true)},
    sandNormalMap:{value:fallbackTexture(128,128,255)},
    sandRoughnessMap:{value:fallbackTexture(210,210,210)},
  };
  const sand = new THREE.Mesh(new THREE.PlaneGeometry(SEA_RADIUS*2,SEA_RADIUS*2,128,128), new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 world; void main(){vec4 p=modelMatrix*vec4(position,1.);p.y+=.10*sin(p.x*.27)*cos(p.z*.31)+.06*sin(p.x*.73+p.z*.43);world=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader: `varying vec3 world; uniform float time; uniform float strength; uniform vec3 sunlight;
    uniform sampler2D sandColorMap;uniform sampler2D sandNormalMap;uniform sampler2D sandRoughnessMap;
    float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    void main(){vec2 p=world.xz;vec2 uv=p*.12;vec3 scannedSand=texture2D(sandColorMap,uv).rgb;
      vec3 tangentNormal=texture2D(sandNormalMap,uv).rgb*2.-1.;
      vec3 normal=normalize(vec3(tangentNormal.x,tangentNormal.z,tangentNormal.y));
      float roughness=texture2D(sandRoughnessMap,uv).r;
      float ripple=sin(p.x*14.+sin(p.y*.6)*2.)*0.012;
      vec2 shift=sunlight.xz*6.;vec2 q=p+shift;
      vec2 warped=q+vec2(sin(q.y*.31+time*.08),sin(q.x*.26-time*.06))*1.1;
      float a=sin(warped.x*2.4+sin(warped.y*.8+time*.16)*1.7);
      float b=sin(warped.y*2.5+sin(warped.x*.9-time*.13)*1.6);
      float caustic=pow(max(0.,1.-abs(a*b)*.96),18.);
      vec3 lightDirection=normalize(sunlight);vec3 viewDirection=normalize(cameraPosition-world);
      float diffuse=.38+.62*max(0.,dot(normal,lightDirection));
      float specular=pow(max(0.,dot(normal,normalize(lightDirection+viewDirection))),mix(72.,7.,roughness))*(1.-roughness)*.28;
      float illumination=.17+strength*(.26+.57*max(.05,sunlight.y));
      vec3 base=scannedSand*vec3(1.04,.99,.9)+ripple;
      vec3 color=base*exp(-vec3(.12,.045,.025)*10.)*illumination*diffuse
        +vec3(1.,.91,.72)*(specular+caustic*.018*strength*max(.05,sunlight.y));
      gl_FragColor=vec4(color,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  }));
  sand.rotation.x=-Math.PI/2; sand.position.y=-10;root.add(sand);animated.push(sand);
  const population=new FishPopulation(), fishRenderer=createFishRenderer(population), habitat=createReefHabitat();
  root.add(habitat.root,fishRenderer.root);
  const mapsReady = typeof document === 'undefined' ? Promise.resolve(null) : Promise.all([
    new THREE.TextureLoader().loadAsync('/assets/sand-pbr/sand-color.jpg'),
    new THREE.TextureLoader().loadAsync('/assets/sand-pbr/sand-normal.jpg'),
    new THREE.TextureLoader().loadAsync('/assets/sand-pbr/sand-roughness.jpg'),
  ]);
  const ready=Promise.all([habitat.ready,mapsReady]).then(([,maps])=>{
    if (!maps) return;
    const [colorMap,normalMap,roughnessMap]=maps;
    colorMap.colorSpace=THREE.SRGBColorSpace;
    for(const texture of [colorMap,normalMap,roughnessMap]){texture.wrapS=THREE.RepeatWrapping;texture.wrapT=THREE.RepeatWrapping;texture.anisotropy=8;texture.needsUpdate=true;}
    uniforms.sandColorMap.value.dispose();uniforms.sandNormalMap.value.dispose();uniforms.sandRoughnessMap.value.dispose();
    uniforms.sandColorMap.value=colorMap;uniforms.sandNormalMap.value=normalMap;uniforms.sandRoughnessMap.value=roughnessMap;
  });
  return {
    root,
    ready,
    dispose(){habitat.dispose();},
    get fishCount(){return FISH_COUNT;},
    population,
    get benthicTypes(){return habitat.types;},
    get obstacles(){return habitat.obstacles;},
    setSun(elevation,azimuth,brightness){uniforms.sunlight.value.copy(refractedSunDirection(elevation,azimuth));uniforms.strength.value=brightness;},
    update(dt,focus,current=new THREE.Vector3(),rovSpeed=0){
      elapsed+=dt;uniforms.time.value=elapsed;
      animated.forEach(mesh=>{mesh.position.x=focus.x;mesh.position.z=focus.z;});
      habitat.update(focus,dt,current);
      population.update(dt,focus,current,rovSpeed,habitat.obstacles);
      fishRenderer.update(dt);

    },
  };
}
