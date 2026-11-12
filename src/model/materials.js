import * as THREE from 'three';

/** Small procedural weave; no photographed reference pixels are used. */
function carbonWeave() {
  const size = 128, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x + y) % 32, v = (x - y + 256) % 32;
      const over = (Math.floor(u / 16) + Math.floor(v / 16)) % 2 === 0;
      const fibre = over ? u % 16 : v % 16;
      const ridge = Math.sin(Math.PI * fibre / 16);
      const strands = (fibre % 3 === 0 ? 9 : 0);
      const value = Math.round(35 + ridge * 23 + strands + (over ? 6 : 0));
      const i = (y * size + x) * 4;
      data[i] = value; data[i + 1] = value + 1; data[i + 2] = value + 2; data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.name = 'Procedural_Carbon_Weave';
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(7, 5);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function createMaterials() {
  const make = (name, properties) => {
    const material = new THREE.MeshPhysicalMaterial(properties);
    material.name = name;
    return material;
  };
  return {
    shell: make('Shell_Matte_Graphite', { color: 0x23272d, metalness: 0.26, roughness: 0.48, clearcoat: 0.16 }),
    deck: make('Upper_Shell_Satin', { color: 0x34383d, metalness: 0.23, roughness: 0.46, clearcoat: 0.15 }),
    rubber: make('Elastomer_Seals', { color: 0x080a0d, roughness: 0.81, metalness: 0.02 }),
    black: make('Anodized_Black', { color: 0x101317, roughness: 0.36, metalness: 0.52 }),
    frame: make('Frame_Black_Coated_Tube', { color: 0x101315, roughness: 0.29, metalness: 0.64, clearcoat: 0.3 }),
    duct: make('Duct_Dark_Graphite', { color: 0x282c31, roughness: 0.46, metalness: 0.28 }),
    blade: make('Propeller_Black_Composite', { color: 0x11161b, roughness: 0.34, metalness: 0.27, side: THREE.DoubleSide }),
    metal: make('Brushed_Titanium', { color: 0x899096, roughness: 0.29, metalness: 0.92 }),
    darkMetal: make('Dark_Stainless', { color: 0x535a60, roughness: 0.31, metalness: 0.84 }),
    carbon: make('Carbon_Fibre_Front_Panel', { color: 0xc7c9ca, map: carbonWeave(), roughness: 0.34, metalness: 0.34, clearcoat: 0.43, clearcoatRoughness: 0.23 }),
    glass: make('Camera_Optical_Glass', { color: 0x243b4c, roughness: 0.055, metalness: 0.28, transmission: 0.18, thickness: 0.007, ior: 1.52, clearcoat: 1 }),
    innerGlass: make('Lens_Inner_Coating', { color: 0x193b50, roughness: 0.1, metalness: 0.58, clearcoat: 1 }),
    light: make('White_LED_Diffuser', { color: 0xe5f1f5, roughness: 0.22, metalness: 0.05, emissive: 0xa4c6d5, emissiveIntensity: 0.32, clearcoat: 0.35 }),
    highlight: make('Lens_Internal_Reflection', { color: 0xa5c6da, roughness: 0.16, metalness: 0.65 }),
  };
}
