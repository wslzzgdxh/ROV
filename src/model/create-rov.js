import * as THREE from 'three';
import { ROV_PARAMETERS } from './parameters.js';
import { createMaterials } from './materials.js';
import { createThruster } from './thruster.js';
import { assembly, part, cylinder, strut, tube, ring, revolved, roundedPolygon, plate, orientZ, framePath, strap, bolt } from './geometry.js';

function interpolate(a, b, c, d, t) {
  return 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
}

function hullProfile(p, t) {
  const sections = [
    [-0.5, 0.376, 0.169, 0.006], [-0.45, 0.459, 0.216, 0.003],
    [-0.28, 0.516, 0.247, 0.001], [0, 0.535, 0.252, 0],
    [0.25, 0.533, 0.244, -0.001], [0.41, 0.490, 0.218, -0.002],
    [0.5, 0.455, 0.190, -0.005],
  ];
  const position = t * (sections.length - 1);
  const index = Math.min(sections.length - 2, Math.floor(position));
  const local = position - index;
  const sample = (i) => sections[Math.max(0, Math.min(sections.length - 1, i))];
  const values = [0, 1, 2, 3].map((key) => interpolate(sample(index - 1)[key], sample(index)[key], sample(index + 1)[key], sample(index + 2)[key], local));
  return {
    z: values[0] * p.length,
    width: values[1] * p.width / 0.535,
    height: values[2] * p.height / 0.252,
    y: values[3] + p.centerY,
  };
}

function loftHull(p, upperOnly = false) {
  const rings = p.longitudinalSegments, segments = upperOnly ? 26 : p.sectionSegments;
  const positions = [], uvs = [], indices = [];
  for (let i = 0; i <= rings; i += 1) {
    const profile = hullProfile(p, i / rings);
    for (let j = 0; j <= segments; j += 1) {
      const theta = j / segments * (upperOnly ? Math.PI : Math.PI * 2);
      const c = Math.cos(theta), s = Math.sin(theta);
      const belly = 1 - 0.20 * Math.max(0, -s);
      const padding = upperOnly ? 0.0012 : 0;
      const x = Math.sign(c) * Math.abs(c) ** 0.70 * (profile.width / 2 + padding) * belly;
      const y = Math.sign(s) * Math.abs(s) ** (s < 0 ? 0.95 : 0.77) * (profile.height / 2 + padding) + profile.y + (upperOnly ? 0.0005 : 0);
      positions.push(x, y, profile.z);
      uvs.push(j / segments, i / rings);
      if (i < rings && j < segments) {
        const a = i * (segments + 1) + j, b = a + 1, d = a + segments + 1, cIndex = d + 1;
        indices.push(a, b, d, b, cIndex, d);
      }
    }
  }
  if (!upperOnly) {
    const back = hullProfile(p, 0), front = hullProfile(p, 1);
    const backIndex = positions.length / 3;
    positions.push(0, back.y, back.z); uvs.push(0.5, 0.5);
    const frontIndex = positions.length / 3;
    positions.push(0, front.y, front.z); uvs.push(0.5, 0.5);
    for (let j = 0; j < segments; j += 1) {
      indices.push(backIndex, j + 1, j);
      const a = rings * (segments + 1) + j;
      indices.push(frontIndex, a, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createHull(p, m) {
  const hull = assembly('hull', '主壳体');
  const shell = assembly('hull-shells', '上下壳体');
  shell.add(part('hull-lower-pressure-shell', loftHull(p.hull), m.shell, '多截面下壳'));
  shell.add(part('hull-upper-deck-cover', loftHull(p.hull, true), m.deck, '曲面上甲板'));
  for (const side of [-1, 1]) {
    const points = Array.from({ length: 17 }, (_, i) => {
      const profile = hullProfile(p.hull, i / 16);
      return [side * profile.width / 2, profile.y + 0.0002, profile.z];
    });
    shell.add(tube(`hull-${side < 0 ? 'left' : 'right'}-gasket`, points, 0.0015, m.rubber, 64, 6));
  }
  hull.add(shell);
  const face = assembly('hull-front-panel', '碳纤维前面板');
  const outline = [[-0.190, 0.065], [0.190, 0.065], [0.237, 0.027], [0.221, -0.071], [0.177, -0.108], [-0.177, -0.108], [-0.221, -0.071], [-0.237, 0.027]];
  const bezel = new THREE.ExtrudeGeometry(roundedPolygon(outline.map(([x, y]) => [x * 1.025, y * 1.025]), 0.009), {
    depth: 0.009, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 2, curveSegments: 5,
  });
  const outer = part('hull-front-panel-bezel', bezel, m.black, '前面板边框');
  outer.position.z = p.hull.frontPanelZ - 0.011;
  face.add(outer);
  const carbonGeometry = new THREE.ShapeGeometry(roundedPolygon(outline, 0.010), 7);
  const uv = carbonGeometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, (uv.getX(i) + 0.24) / 0.48, (uv.getY(i) + 0.11) / 0.175);
  const carbon = part('hull-front-carbon-skin', carbonGeometry, m.carbon, '碳纤维表层');
  carbon.position.z = p.hull.frontPanelZ + 0.0015;
  face.add(carbon);
  for (const [i, [x, y]] of [[-0.192, 0.045], [0.192, 0.045], [-0.192, -0.079], [0.192, -0.079]].entries()) {
    const fastener = bolt(`hull-face-bolt-${i + 1}`, 0.0034, m.darkMetal, m.rubber);
    fastener.position.set(x, y, p.hull.frontPanelZ + 0.003);
    face.add(fastener);
  }
  hull.add(face);
  const details = assembly('hull-side-fittings', '侧壁接口与封盖');
  for (const side of [-1, 1]) {
    const sideName = side < 0 ? 'left' : 'right';
    for (const [index, z] of [0.242, -0.255].entries()) {
      const port = assembly(`hull-${sideName}-angled-port-${index + 1}`, '斜向圆形接口');
      port.add(revolved(`hull-${sideName}-port-rim-${index + 1}`, [[0.027, -0.006], [0.036, -0.009], [0.041, 0.001], [0.039, 0.011], [0.029, 0.011], [0.027, -0.006]], m.black, 32));
      const recess = cylinder(`hull-${sideName}-port-recess-${index + 1}`, 0.0275, 0.002, m.rubber, 28);
      recess.position.z = -0.005;
      port.add(recess);
      port.position.set(side * 0.252, -0.035, z);
      orientZ(port, [side, -0.22, index === 0 ? 0.25 : -0.25]);
      details.add(port);
    }
    const indicator = assembly(`hull-${sideName}-side-lamp`, '侧面圆形灯窗');
    indicator.add(ring(`hull-${sideName}-side-lamp-ring`, 0.0125, 0.0185, 0.006, m.black, 32));
    const diffuser = cylinder(`hull-${sideName}-side-diffuser`, 0.0126, 0.004, m.light, 32);
    diffuser.position.z = 0.001;
    indicator.add(diffuser);
    indicator.position.set(side * 0.269, 0.030, -0.072);
    orientZ(indicator, [side, 0.04, 0]);
    details.add(indicator);
    for (let i = 0; i < 4; i += 1) {
      const fastener = bolt(`hull-${sideName}-side-bolt-${i + 1}`, 0.0036, m.black, m.rubber);
      fastener.position.set(side * 0.258, -0.042, -0.21 + i * 0.135);
      orientZ(fastener, [side, -0.1, 0]);
      details.add(fastener);
    }
  }
  const belly = plate('hull-belly-service-cover', 0.215, 0.360, 0.007, 0.032, m.black);
  belly.rotation.z = Math.PI;
  belly.position.set(0, -0.178, -0.026);
  details.add(belly);
  for (const x of [-0.115, 0.115]) {
    const foot = cylinder(`hull-belly-foot-${x < 0 ? 'left' : 'right'}`, 0.013, 0.035, m.black, 20);
    foot.rotation.x = 0;
    foot.position.set(x, -0.177, 0.282);
    details.add(foot);
  }
  hull.add(details);
  return hull;
}

function createFrame(id, side, p, m) {
  const root = assembly(id, side < 0 ? '左侧防护框架' : '右侧防护框架');
  const f = p.frame, x = side * f.sideX;
  const outer = assembly(`${id}-perimeter`, '连续圆管防护框');
  outer.add(part(`${id}-continuous-tube`, new THREE.TubeGeometry(framePath(x, f.frontZ, f.rearZ, f.topY, f.bottomY, f.cornerRadius), 160, f.tubeRadius, 12, true), m.frame, '闭环圆管'));
  for (const [i, z] of [f.frontZ, f.rearZ].entries()) {
    const sleeve = part(`${id}-upright-sleeve-${i + 1}`, new THREE.CylinderGeometry(f.tubeRadius * 1.37, f.tubeRadius * 1.37, 0.054, 16), m.rubber, '立柱保护套');
    sleeve.position.set(x, -0.020, z);
    outer.add(sleeve);
  }
  for (const [i, z] of [-0.28, 0.28].entries()) {
    const clamp = assembly(`${id}-rail-clamp-${i + 1}`, '横杆固定夹');
    const collar = cylinder(`${id}-rail-clamp-collar-${i + 1}`, 0.011, 0.024, m.black, 16);
    collar.position.set(x, f.topY, z);
    clamp.add(collar);
    const fastener = bolt(`${id}-rail-clamp-bolt-${i + 1}`, 0.0046, m.darkMetal, m.rubber);
    fastener.position.set(x, f.topY + 0.011, z);
    orientZ(fastener, [0, 1, 0]);
    clamp.add(fastener);
    outer.add(clamp);
  }
  root.add(outer);
  const mounts = assembly(`${id}-hull-mounts`, '壳体连接板与横撑');
  for (const [i, z] of [0.260, -0.275].entries()) {
    mounts.add(strap(`${id}-curved-upper-strap-${i + 1}`, [[side * 0.228, 0.079, z], [side * 0.274, 0.094, z], [side * 0.331, f.topY - 0.013, z], [x, f.topY, z]], 0.034, 0.0045, m.duct));
    mounts.add(strut(`${id}-lower-cross-brace-${i + 1}`, [side * 0.224, -0.109, z], [x, f.bottomY + 0.009, z], 0.0055, m.frame, 12));
    const deckFoot = plate(`${id}-strap-deck-foot-${i + 1}`, 0.052, 0.053, 0.005, 0.008, m.black);
    deckFoot.position.set(side * 0.221, 0.082, z);
    mounts.add(deckFoot);
    for (const dz of [-0.017, 0.017]) {
      const fastener = bolt(`${id}-strap-deck-bolt-${i + 1}-${dz < 0 ? 'a' : 'b'}`, 0.0041, m.darkMetal, m.rubber);
      fastener.position.set(side * 0.220, 0.089, z + dz);
      orientZ(fastener, [0, 1, 0]);
      mounts.add(fastener);
    }
  }
  for (const [i, z] of [p.thruster.frontZ, p.thruster.rearZ].entries()) {
    const y = i === 0 ? p.thruster.frontY : p.thruster.rearY;
    const saddle = plate(`${id}-thruster-mount-${i + 1}`, 0.116, 0.052, 0.006, 0.008, m.black);
    saddle.position.set(side * 0.319, y - p.thruster.outerRadius - 0.007, z);
    mounts.add(saddle);
    mounts.add(strut(`${id}-thruster-outrigger-${i + 1}`, [side * 0.248, y, z - 0.015], [x, y, z - 0.015], 0.006, m.black, 12));
  }
  root.add(mounts);
  return root;
}

function createOptics(p, m) {
  const root = assembly('optics', '摄像头与前照明');
  const z = p.hull.frontPanelZ + 0.006;
  const camera = assembly('optics-main-camera', '主摄像头');
  camera.position.set(0, p.optics.cameraY, z);
  camera.scale.setScalar(p.optics.cameraRadius / 0.046);
  camera.add(ring('optics-camera-outer-bezel', 0.0355, 0.052, 0.013, m.black, 56));
  const metalRim = ring('optics-camera-metal-ring', 0.0335, 0.0382, 0.005, m.darkMetal, 48);
  metalRim.position.z = 0.008;
  camera.add(metalRim);
  const innerBarrel = cylinder('optics-camera-inner-barrel', 0.0335, 0.006, m.rubber, 48);
  innerBarrel.position.z = 0.003;
  camera.add(innerBarrel);
  const innerLens = cylinder('optics-camera-inner-lens', 0.022, 0.0025, m.innerGlass, 40);
  innerLens.position.z = 0.009;
  camera.add(innerLens);
  const lensGeometry = new THREE.SphereGeometry(0.032, 40, 18, 0, Math.PI * 2, 0, Math.PI / 2);
  lensGeometry.rotateX(Math.PI / 2);
  lensGeometry.scale(1, 1, 0.32);
  const lens = part('optics-camera-dome', lensGeometry, m.glass, '光学玻璃镜片');
  lens.position.z = 0.010;
  camera.add(lens);
  for (let i = 0; i < 6; i += 1) {
    const a = i * Math.PI / 3;
    const fastener = bolt(`optics-camera-retainer-bolt-${i + 1}`, 0.0029, m.darkMetal, m.rubber);
    fastener.position.set(Math.cos(a) * 0.044, Math.sin(a) * 0.044, 0.009);
    camera.add(fastener);
  }
  root.add(camera);
  for (const side of [-1, 1]) {
    const sideName = side < 0 ? 'left' : 'right';
    const upper = assembly(`optics-upper-${sideName}`, side < 0 ? '左上格栅接口' : '右上辅助光学窗');
    upper.position.set(side * p.optics.upperSpacing, p.optics.upperY, z);
    upper.add(ring(`optics-upper-${sideName}-bezel`, 0.0178, 0.0265, 0.008, m.black, 36));
    upper.add(ring(`optics-upper-${sideName}-rim`, 0.0183, 0.020, 0.009, m.darkMetal, 32));
    const recess = cylinder(`optics-upper-${sideName}-recess`, 0.0179, 0.002, side < 0 ? m.rubber : m.innerGlass, 32);
    recess.position.z = 0.0015;
    upper.add(recess);
    if (side < 0) {
      const grille = assembly('optics-upper-left-grille', '倾斜格栅');
      grille.rotation.z = -0.35;
      for (let i = -2; i <= 2; i += 1) {
        const x = i * 0.0055, extent = Math.sqrt(0.0165 ** 2 - x ** 2);
        grille.add(strut(`optics-upper-left-grille-bar-${i + 3}`, [x, -extent, 0.0045], [x, extent, 0.0045], 0.0013, m.darkMetal, 8));
      }
      upper.add(grille);
    } else {
      const window = part('optics-upper-right-glass', new THREE.SphereGeometry(0.0156, 28, 12), m.glass);
      window.scale.z = 0.34;
      window.position.z = 0.004;
      upper.add(window);
      const aperture = cylinder('optics-upper-right-aperture', 0.0065, 0.001, m.highlight, 24);
      aperture.position.set(-0.003, 0.003, 0.0065);
      upper.add(aperture);
    }
    root.add(upper);
    const lower = assembly(`optics-lower-${sideName}-light`, side < 0 ? '左下补光灯' : '右下补光灯');
    lower.position.set(side * p.optics.lowerSpacing, p.optics.lowerY, z);
    lower.add(ring(`optics-lower-${sideName}-bezel`, 0.0115, 0.0173, 0.008, m.black, 32));
    const diffuser = cylinder(`optics-lower-${sideName}-diffuser`, 0.0117, 0.004, m.light, 32);
    diffuser.position.z = 0.0035;
    lower.add(diffuser);
    root.add(lower);
  }
  return root;
}

function createTopEquipment(p, m) {
  const root = assembly('top-equipment', '顶部组件与接口');
  const inclined = assembly('top-inclined-cylinders', '斜置圆柱组件');
  for (const side of [-1, 1]) {
    const sideName = side < 0 ? 'left' : 'right';
    const unit = assembly(`top-${sideName}-inclined-unit`, side < 0 ? '左侧斜置组件' : '右侧斜置组件');
    const start = new THREE.Vector3(side * 0.232, 0.071, 0.229);
    const end = new THREE.Vector3(side * 0.127, 0.154, 0.263);
    const length = start.distanceTo(end);
    unit.position.copy(start);
    orientZ(unit, end.clone().sub(start).toArray());
    unit.add(revolved(`top-${sideName}-inclined-housing`, [[0, -0.008], [0.026, -0.005], [0.034, 0.013], [0.034, length - 0.013], [0.031, length - 0.003], [0.027, length], [0, length]], m.black, 36));
    const endCap = cylinder(`top-${sideName}-inclined-cap`, 0.0273, 0.002, m.duct, 32);
    endCap.position.z = length + 0.0007;
    unit.add(endCap);
    const flange = ring(`top-${sideName}-inclined-base-flange`, 0.025, 0.040, 0.004, m.duct, 32);
    flange.position.z = 0.011;
    unit.add(flange);
    inclined.add(unit);
  }
  root.add(inclined);
  const service = assembly('top-service-fittings', '检修盖与接头');
  const hatch = plate('top-service-hatch', 0.165, 0.151, 0.009, 0.018, m.duct);
  hatch.position.set(0, 0.104, -0.026);
  service.add(hatch);
  for (const x of [-0.061, 0.061]) {
    for (const z of [-0.078, 0.026]) {
      const fastener = bolt(`top-hatch-bolt-${x < 0 ? 'l' : 'r'}-${z < 0 ? 'rear' : 'front'}`, 0.0042, m.darkMetal, m.rubber);
      fastener.position.set(x, 0.117, z);
      orientZ(fastener, [0, 1, 0]);
      service.add(fastener);
    }
  }
  const connector = assembly('top-wet-mate-connector', '顶部圆柱接头');
  connector.position.set(0.027, 0.118, -0.078);
  orientZ(connector, [0, 1, 0]);
  connector.add(cylinder('top-connector-base', 0.021, 0.009, m.black, 24));
  const connectorBody = cylinder('top-connector-body', 0.0144, 0.049, m.darkMetal, 28);
  connectorBody.position.z = 0.026;
  connector.add(connectorBody);
  const collar = ring('top-connector-retaining-collar', 0.014, 0.0185, 0.009, m.metal, 28);
  collar.position.z = 0.047;
  connector.add(collar);
  const cap = cylinder('top-connector-top-cap', 0.0137, 0.004, m.black, 24);
  cap.position.z = 0.054;
  connector.add(cap);
  service.add(connector);
  const capGroup = assembly('top-front-cap', '前部小型封盖');
  capGroup.position.set(-0.034, 0.113, 0.162);
  orientZ(capGroup, [0, 1, 0]);
  capGroup.add(cylinder('top-front-cap-base', 0.017, 0.005, m.duct, 24));
  const capTop = cylinder('top-front-cap-knob', 0.012, 0.018, m.black, 24);
  capTop.position.z = 0.010;
  capGroup.add(capTop);
  service.add(capGroup);
  root.add(service);
  const lift = assembly('top-lifting-brackets', '顶部弧形支架');
  for (const [i, z] of [-0.145, 0.115].entries()) {
    const arch = strap(`top-lifting-arch-${i + 1}`, [[-0.070, 0.110, z], [-0.062, 0.149, z], [0, 0.173, z], [0.062, 0.149, z], [0.070, 0.110, z]], 0.026, 0.0045, m.duct);
    lift.add(arch);
  }
  for (const x of [-0.125, 0.125]) {
    for (const [i, z] of [0.300, -0.280].entries()) {
      const latch = plate(`top-latch-${x < 0 ? 'left' : 'right'}-${i + 1}`, 0.027, 0.013, 0.004, 0.003, m.darkMetal);
      latch.position.set(x, 0.096, z);
      lift.add(latch);
    }
  }
  root.add(lift);
  return root;
}

function createCabling(p, m) {
  const root = assembly('cabling', '线缆与密封接线');
  const tether = assembly('cabling-tether', '顶部系缆与应力保护');
  tether.add(tube('cabling-tether-loop', [[0.026, 0.168, -0.078], [0.027, 0.228, -0.100], [0.010, 0.258, -0.176], [-0.014, 0.225, -0.251], [-0.012, 0.135, -0.282]], 0.0038, m.rubber, 64, 10));
  tether.add(tube('cabling-tether-tail', [[-0.012, 0.135, -0.282], [0.004, 0.169, -0.317], [0.044, 0.222, -0.375], [0.059, 0.251, -0.405]], 0.0037, m.rubber, 40, 10));
  const strainDirection = new THREE.Vector3(0.015, 0.029, -0.030).normalize();
  for (let i = 0; i < 7; i += 1) {
    const rib = ring(`cabling-tether-strain-rib-${i + 1}`, 0.0031, 0.0053, 0.0027, m.black, 16);
    rib.position.set(0.043 + i * 0.002, 0.219 + i * 0.0038, -0.373 - i * 0.004);
    orientZ(rib, strainDirection.toArray());
    tether.add(rib);
  }
  root.add(tether);
  const motors = assembly('cabling-motor-looms', '推进器电缆');
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'left' : 'right';
    motors.add(tube(`cabling-${label}-front-motor`, [[side * p.thruster.sideX, p.thruster.frontY, p.thruster.frontZ - 0.023], [side * 0.296, -0.092, 0.219], [side * 0.277, -0.005, 0.182], [side * 0.223, 0.075, 0.120]], p.cableRadius, m.rubber, 44, 8));
    motors.add(tube(`cabling-${label}-rear-motor`, [[side * p.thruster.sideX, p.thruster.rearY, p.thruster.rearZ - 0.023], [side * 0.294, 0.090, -0.358], [side * 0.280, 0.099, -0.279], [side * 0.205, 0.100, -0.192]], p.cableRadius, m.rubber, 40, 8));
    const gland = assembly(`cabling-${label}-cable-gland`, '壳体电缆密封座');
    gland.position.set(side * 0.223, 0.080, 0.120);
    orientZ(gland, [side * 0.2, 1, 0]);
    gland.add(cylinder(`cabling-${label}-gland-base`, 0.0095, 0.005, m.black, 16));
    const neck = cylinder(`cabling-${label}-gland-neck`, 0.006, 0.011, m.rubber, 16);
    neck.position.z = 0.006;
    gland.add(neck);
    motors.add(gland);
  }
  root.add(motors);
  return root;
}

/**
 * New semantic geometry built from editable parameters, never from a GLB clone.
 * Returns top-level components for visibility, picking and exploded inspection.
 */
export function createROV() {
  const parameters = JSON.parse(JSON.stringify(ROV_PARAMETERS));
  const materials = createMaterials();
  const root = assembly('ROV_Rebuilt', 'ROV 独立零件重建');
  root.userData.coordinateSystem = '+Z front; +Y up; +X right';
  root.userData.dimensionNote = parameters.note;
  root.userData.source = 'Procedural independent geometry reconstructed from the reference image';
  const components = [];
  function add(id, label, group, description, explode) {
    group.name = id;
    group.userData.componentId = id;
    group.userData.label = label;
    group.userData.description = description;
    root.add(group);
    components.push({ id, label, group, description, explode: new THREE.Vector3(...explode) });
  }
  add('hull', '主壳体', createHull(parameters, materials), '多截面曲面上下壳、碳纤维前板、侧面接口及底部检修盖。', [0, 0, 0]);
  add('frame-left', '左侧防护框', createFrame('frame-left', -1, parameters, materials), '连续圆管闭环、曲面安装带、横撑和机械紧固件。', [-0.14, 0, 0]);
  add('frame-right', '右侧防护框', createFrame('frame-right', 1, parameters, materials), '连续圆管闭环、曲面安装带、横撑和机械紧固件。', [0.14, 0, 0]);
  for (const side of [-1, 1]) {
    for (const front of [true, false]) {
      const id = `thruster-${front ? 'front' : 'rear'}-${side < 0 ? 'left' : 'right'}`;
      const label = `${front ? '前下' : '后上'}${side < 0 ? '左' : '右'}推进器`;
      const group = createThruster(id, parameters.thruster, materials, side);
      group.position.set(side * parameters.thruster.sideX, front ? parameters.thruster.frontY : parameters.thruster.rearY, front ? parameters.thruster.frontZ : parameters.thruster.rearZ);
      add(id, label, group, '真实中空导流罩、带扭角曲面桨叶、转子、电机壳、支撑和安装座。', [side * 0.095, front ? -0.055 : 0.055, front ? 0.065 : -0.065]);
    }
  }
  add('optics', '摄像头与前照明', createOptics(parameters, materials), '独立玻璃透镜、镜头压圈、左上格栅、右上光学窗和下部两颗照明灯。', [0, 0, 0.14]);
  add('top-equipment', '顶部组件与接口', createTopEquipment(parameters, materials), '斜置圆柱、检修盖、弧形支架和顶部接头；内部功能仅作外观推定。', [0, 0.12, 0]);
  add('cabling', '线缆与密封接线', createCabling(parameters, materials), '独立曲线管线、推进器线束、系缆和应力保护。', [0, 0.09, -0.055]);

  root.updateMatrixWorld(true);
  const rawBounds = new THREE.Box3().setFromObject(root);
  const size = rawBounds.getSize(new THREE.Vector3());
  const center = rawBounds.getCenter(new THREE.Vector3());
  for (const component of components) component.group.position.sub(center);
  parameters.actualEnvelope = { width: size.x, height: size.y, length: size.z };
  root.userData.envelope = { ...parameters.actualEnvelope };
  root.userData.normalization = { sourceBounds: { min: rawBounds.min.toArray(), max: rawBounds.max.toArray() }, offset: center.toArray(), scale: [1, 1, 1] };
  root.updateMatrixWorld(true);
  return { root, components, parameters };
}

export default createROV;
