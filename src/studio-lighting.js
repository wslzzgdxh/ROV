import * as THREE from 'three';

/** Neutral studio lights; the rig is separate from model/export geometry. */
export function createStudioLighting(scene) {
  const rig = new THREE.Group();
  rig.name = 'StudioLighting';
  const sky = new THREE.HemisphereLight(0xffffff, 0x555b63, 0.22);
  const key = new THREE.DirectionalLight(0xffffff, 4.5);
  key.name = 'KeyLight';
  key.position.set(-4.5, 6, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 0.5, far: 25 });
  key.shadow.normalBias = 0.006;
  key.shadow.bias = -0.00008;
  key.shadow.radius = 3;
  const fill = new THREE.DirectionalLight(0xf2f5ff, 0.65);
  fill.name = 'FillLight';
  fill.position.set(5, 2, 3);
  const rim = new THREE.DirectionalLight(0xffffff, 2.8);
  rim.name = 'RimLight';
  rim.position.set(2, 4, -5);
  rig.add(key, key.target, fill, fill.target, rim, rim.target);
  scene.add(sky, rig);
  let shadowsEnabled = true;
  return {
    setKeyStrength(value) {
      key.intensity = 4.5 * value;
      key.castShadow = shadowsEnabled && value > 0;
    },
    setAzimuth(degrees) { rig.rotation.y = THREE.MathUtils.degToRad(degrees + 40); },
    // Disabling renderer.shadowMap alone freezes the old map; removing the
    // light from the shadow-casting set also removes sampling of that map.
    setShadowsEnabled(enabled) {
      shadowsEnabled = enabled;
      key.castShadow = enabled && key.intensity > 0;
    },
  };
}
