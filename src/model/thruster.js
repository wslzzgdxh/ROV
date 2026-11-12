import * as THREE from 'three';
import { assembly, part, cylinder, strut, revolved, ring, plate, bolt } from './geometry.js';

function propellerBlade(name, innerRadius, outerRadius, angle, handedness, material) {
  const radialSteps = 8, chordSteps = 4, positions = [], indices = [];
  const point = (i, j, side) => {
    const t = i / radialSteps, s = j / chordSteps;
    const r = THREE.MathUtils.lerp(innerRadius, outerRadius, t);
    const sweep = angle + handedness * (0.08 + 0.43 * t);
    const width = 0.013 + 0.022 * Math.sin(Math.PI * (0.13 + 0.79 * t));
    const c = (s - 0.5) * width;
    const x = r * Math.cos(sweep) - c * Math.sin(sweep);
    const y = r * Math.sin(sweep) + c * Math.cos(sweep);
    const z = handedness * ((s - 0.5) * (0.024 - t * 0.011) + Math.sin(t * Math.PI) * 0.004) + side * 0.0011;
    return [x, y, z];
  };
  const layerSize = (radialSteps + 1) * (chordSteps + 1);
  for (const side of [-1, 1]) {
    for (let i = 0; i <= radialSteps; i += 1) {
      for (let j = 0; j <= chordSteps; j += 1) positions.push(...point(i, j, side));
    }
  }
  for (let layer = 0; layer < 2; layer += 1) {
    const offset = layer * layerSize;
    for (let i = 0; i < radialSteps; i += 1) {
      for (let j = 0; j < chordSteps; j += 1) {
        const a = offset + i * (chordSteps + 1) + j, b = a + 1, c = b + chordSteps + 1, d = c - 1;
        if (layer) indices.push(a, b, d, b, c, d);
        else indices.push(a, d, b, b, d, c);
      }
    }
  }
  const edge = [];
  for (let j = 0; j <= chordSteps; j += 1) edge.push(j);
  for (let i = 1; i <= radialSteps; i += 1) edge.push(i * (chordSteps + 1) + chordSteps);
  for (let j = chordSteps - 1; j >= 0; j -= 1) edge.push(radialSteps * (chordSteps + 1) + j);
  for (let i = radialSteps - 1; i > 0; i -= 1) edge.push(i * (chordSteps + 1));
  for (let i = 0; i < edge.length; i += 1) {
    const a = edge[i], b = edge[(i + 1) % edge.length];
    indices.push(a, b, a + layerSize, b, b + layerSize, a + layerSize);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return part(name, geometry, material, '带扭角曲面桨叶');
}

/** Independent propulsor assembly, axis +Z, duct center at local origin. */
export function createThruster(id, parameters, materials, handedness = 1) {
  const p = parameters, m = materials;
  const root = assembly(id, '水平推进器');
  const duct = assembly(`${id}-duct`, '开口导流罩');
  const outer = p.outerRadius, inner = p.innerRadius, half = p.ductLength / 2;
  duct.add(revolved(`${id}-duct-shell`, [
    [inner + 0.005, -half], [outer - 0.004, -half], [outer, -half + 0.006],
    [outer, half - 0.005], [outer - 0.003, half], [inner + 0.006, half],
    [inner, half - 0.009], [inner, -half + 0.009], [inner + 0.005, -half],
  ], m.duct, 56));
  const rearLip = ring(`${id}-rear-lip`, inner + 0.004, outer - 0.002, 0.0024, m.black, 48);
  rearLip.position.z = -half + 0.001;
  duct.add(rearLip);
  root.add(duct);

  const support = assembly(`${id}-stator`, '电机支撑与安装座');
  for (let i = 0; i < 4; i += 1) {
    const angle = Math.PI / 4 + i * Math.PI / 2;
    const a = [Math.cos(angle) * 0.023, Math.sin(angle) * 0.023, -0.021];
    const b = [Math.cos(angle + 0.12) * inner, Math.sin(angle + 0.12) * inner, -0.024];
    support.add(strut(`${id}-stator-arm-${i + 1}`, a, b, 0.003, m.black, 10));
    const fastener = bolt(`${id}-duct-bolt-${i + 1}`, 0.0033, m.darkMetal, m.rubber);
    fastener.position.set(Math.cos(angle) * (outer - 0.004), Math.sin(angle) * (outer - 0.004), half + 0.0015);
    support.add(fastener);
  }
  const saddle = plate(`${id}-mounting-saddle`, 0.039, 0.056, 0.009, 0.008, m.black);
  saddle.position.set(0, -outer - 0.003, 0);
  support.add(saddle);
  root.add(support);

  const motor = assembly(`${id}-motor`, '密封电机与端盖');
  const r = p.motorRadius;
  motor.add(revolved(`${id}-motor-housing`, [
    [0, -0.032], [r * 0.75, -0.031], [r, -0.023],
    [r, p.motorFrontZ - 0.017], [r * 0.94, p.motorFrontZ - 0.006],
    [r * 0.68, p.motorFrontZ], [0, p.motorFrontZ],
  ], m.black, 40));
  const band = ring(`${id}-motor-front-seal`, r * 0.92, r * 1.035, 0.005, m.rubber, 32);
  band.position.z = p.motorFrontZ - 0.024;
  motor.add(band);
  const endCap = cylinder(`${id}-motor-end-cap`, r * 0.71, 0.0017, m.darkMetal, 32);
  endCap.position.z = p.motorFrontZ + 0.0008;
  motor.add(endCap);
  root.add(motor);

  const rotor = assembly(`${id}-rotor`, '螺旋桨转子');
  rotor.position.z = 0.004;
  for (let i = 0; i < p.bladeCount; i += 1) {
    rotor.add(propellerBlade(`${id}-blade-${i + 1}`, r * 0.86, inner - 0.0025, i * Math.PI * 2 / p.bladeCount, handedness, m.blade));
  }
  const hub = ring(`${id}-rotor-hub`, r * 0.98, r * 1.19, 0.016, m.blade, 32);
  rotor.add(hub);
  root.add(rotor);
  return root;
}
