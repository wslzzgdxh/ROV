import * as THREE from 'three';

// Representative source colors: surface-area-weighted texture medians.
// Medians avoid turning baked highlights/shadows into contrasting paint colors.
// Sampling provenance: output/solid/component-color-samples.json.
export const COMPONENT_COLORS = Object.freeze({
  hull: 0x2e2f33,
  'frame-left': 0x5e6266,
  'frame-right': 0x585b5f,
  'thruster-front-left': 0x35383c,
  'thruster-front-right': 0x303337,
  'thruster-rear-left': 0x43474b,
  'thruster-rear-right': 0x3f4246,
  // These motors were previously subregions of top-equipment; keep that color.
  'motor-hull-front-left': 0x3f4145,
  'motor-hull-front-right': 0x3f4145,
  'motor-hull-rear-left': 0x3f4145,
  'motor-hull-rear-right': 0x3f4145,
  optics: 0x44464a,
  'top-equipment': 0x3f4145,
  cabling: 0x696c6f,
});

/** A fresh, texture-free material shared only within one top-level component. */
export function createComponentMaterial(id) {
  if (!Object.hasOwn(COMPONENT_COLORS, id)) throw new Error(`Unknown ROV component: ${id}`);
  const material = new THREE.MeshStandardMaterial({
    // Source roughness (.9) accompanied baked shading in its texture. A satin
    // surface makes the actual lights readable after removing that texture.
    color: COMPONENT_COLORS[id], roughness: 0.5, metalness: 0, vertexColors: false,
  });
  material.name = `ROV_${id}_Solid`;
  return material;
}
