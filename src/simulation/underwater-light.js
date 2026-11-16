import { Vector3, MathUtils } from 'three';
// Snell's law for air -> seawater, using an illustrative index 1.333.
export function refractedSunDirection(elevation,azimuth){
  const incidence=MathUtils.degToRad(90-elevation),az=MathUtils.degToRad(azimuth);
  const underwater=Math.asin(Math.sin(incidence)/1.333);
  return new Vector3(Math.sin(underwater)*Math.sin(az),Math.cos(underwater),Math.sin(underwater)*Math.cos(az));
}
// RGB attenuation is an illustrative clear-coastal-water approximation, not
// measured spectral optics. Keep material hooks composable with fish body waves.
export function applyUnderwaterMaterial(material){
  const previous=material.onBeforeCompile;
  const previousShaderKey=previous.toString();
  material.customProgramCacheKey=()=>`marine-depth-v1:${previousShaderKey}`;
  material.onBeforeCompile=function(shader,renderer){
    previous.call(this,shader,renderer);
    shader.vertexShader='varying float marineDepth;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
      vec4 marinePosition=vec4(transformed,1.);
      #ifdef USE_INSTANCING
        marinePosition=instanceMatrix*marinePosition;
      #endif
      marineDepth=max(0.,-(modelMatrix*marinePosition).y);
    `);
    shader.fragmentShader='varying float marineDepth;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <tonemapping_fragment>',`gl_FragColor.rgb*=exp(-vec3(.12,.045,.025)*marineDepth);
      #include <tonemapping_fragment>`);
  };
}
