import * as THREE from 'three';
import { THRUSTER_AXES } from './motor-assemblies.js';

const Z = new THREE.Vector3(0, 0, 1);
const ORIGIN = 'reconstructed-operable-rotor';
// User-directed outlets: the front pair exits the lower end of the slanted
// cylinders; the rear pair points straight aft. The generated cap normals are
// not reliable mechanical axes. Short sleeves bridge the deformed source ends.
const FRONT_AXIS = new THREE.Vector3(0.885, -0.452, -0.128).normalize();
function frontPort(side) {
  const axis = FRONT_AXIS.clone(); axis.x *= side;
  const pivot = new THREE.Vector3(side * 0.0937, 0.1289, 0.3132).addScaledVector(axis, 0.297);
  return { pivot: pivot.toArray(), axis: axis.toArray(), cutDepth: [-0.040, 0.010], rimLength: 0.036, rimZ: -0.016, layoutBasis: 'front lower cylinder end, outward and downward along its longitudinal axis' };
}
const HULL_PORTS = {
  'motor-hull-front-left': frontPort(-1),
  'motor-hull-front-right': frontPort(1),
  'motor-hull-rear-left': { pivot: [-0.259, -0.114, -0.433], axis: [0, 0, -1], cutDepth: [-0.018, 0.010], rimLength: 0.012, rimZ: -0.004, layoutBasis: 'rear outlet facing straight aft along -Z' },
  'motor-hull-rear-right': { pivot: [0.259, -0.114, -0.433], axis: [0, 0, -1], cutDepth: [-0.018, 0.010], rimLength: 0.012, rimZ: -0.004, layoutBasis: 'rear outlet facing straight aft along -Z' },
};

function group(name, label, role) {
  const result = new THREE.Group();
  result.name = name;
  result.userData = { label, partRole: role, geometryOrigin: ORIGIN };
  return result;
}

function mesh(name, geometry, material, role) {
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const result = new THREE.Mesh(geometry, material);
  result.name = name;
  result.userData = { label: name, partRole: role, geometryOrigin: ORIGIN };
  result.castShadow = true;
  result.receiveShadow = true;
  return result;
}

function cylinderGeometry(radius, length) {
  return new THREE.CylinderGeometry(radius, radius, length, 40, 1).rotateX(Math.PI / 2);
}

function ringGeometry(inner, outer, length) {
  const h = length / 2;
  return new THREE.LatheGeometry([
    new THREE.Vector2(inner, -h), new THREE.Vector2(outer, -h),
    new THREE.Vector2(outer, h), new THREE.Vector2(inner, h), new THREE.Vector2(inner, -h),
  ], 64).rotateX(Math.PI / 2);
}

/** Closed, twisted blade. Chord follows a circle: every point stays <= outer. */
function bladeGeometry(inner, outer, handedness, small) {
  const positions = [], indices = [], span = 12, chord = 6;
  const layerSize = (span + 1) * (chord + 1);
  const thickness = small ? 0.00065 : 0.0012;
  for (const layer of [-1, 1]) {
    for (let i = 0; i <= span; i++) {
      const t = i / span;
      const width = outer * (0.20 + 0.25 * Math.sin(Math.PI * t));
      for (let j = 0; j <= chord; j++) {
        const s = j / chord - 0.5;
        const r = inner + (outer - inner) * t - outer * 0.025 * t ** 5 * (2 * s) ** 2;
        const angle = handedness * (0.08 + 0.35 * t) + s * width / Math.max(r, inner);
        const pitch = handedness * s * width * (0.55 - 0.20 * t);
        positions.push(r * Math.cos(angle), r * Math.sin(angle), pitch + layer * thickness / 2);
      }
    }
  }
  for (let layer = 0; layer < 2; layer++) {
    const offset = layer * layerSize;
    for (let i = 0; i < span; i++) for (let j = 0; j < chord; j++) {
      const a = offset + i * (chord + 1) + j, b = a + 1, d = a + chord + 1, c = d + 1;
      if (layer === 1) indices.push(a, b, d, b, c, d);
      else indices.push(a, d, b, b, d, c);
    }
  }
  const edge = [];
  for (let j = 0; j <= chord; j++) edge.push(j);
  for (let i = 1; i <= span; i++) edge.push(i * (chord + 1) + chord);
  for (let j = chord - 1; j >= 0; j--) edge.push(span * (chord + 1) + j);
  for (let i = span - 1; i > 0; i--) edge.push(i * (chord + 1));
  for (let i = 0; i < edge.length; i++) {
    const a = edge[i], b = edge[(i + 1) % edge.length];
    indices.push(a, b, a + layerSize, b, b + layerSize, a + layerSize);
  }
  // The parameter grid follows radial then angular directions; reverse its
  // closed winding so the exterior faces (and their normals) point outward.
  for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function recordRemoved(sourceMesh, faceOffsets, reason, entry) {
  if (!faceOffsets.length) return;
  const ids = sourceMesh.userData.sourceTriangleIds;
  entry.removedSourceTriangles.push({
    sourceMeshIndex: sourceMesh.userData.sourceMeshIndex,
    regionName: sourceMesh.name, reason,
    sourceTriangleIds: faceOffsets.map((face) => ids[face]),
  });
  entry.removedSourceTriangleCount += faceOffsets.length;
}

function detachRegion(region, entry) {
  region.traverse((object) => {
    if (!object.isMesh || !object.userData.sourceTriangleIds) return;
    recordRemoved(object, object.userData.sourceTriangleIds.map((_, i) => i), 'replace fused rotor / hub candidate', entry);
  });
  region.removeFromParent();
}

/** Keep each retained source triangle and attribute unchanged; remove faces only. */
function trimSourceMesh(sourceMesh, transform, predicate, reason, entry) {
  const geometry = sourceMesh.geometry;
  const index = geometry.index;
  const position = geometry.getAttribute('position');
  const sourceIds = sourceMesh.userData.sourceTriangleIds;
  if (!sourceIds) return;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const removed = [], keptFaces = [], keptIndices = [];
  for (let face = 0; face < sourceIds.length; face++) {
    const ia = index.getX(face * 3), ib = index.getX(face * 3 + 1), ic = index.getX(face * 3 + 2);
    a.fromBufferAttribute(position, ia).applyMatrix4(transform);
    b.fromBufferAttribute(position, ib).applyMatrix4(transform);
    c.fromBufferAttribute(position, ic).applyMatrix4(transform);
    if (predicate(a, b, c)) removed.push(face);
    else { keptFaces.push(face); keptIndices.push(ia, ib, ic); }
  }
  if (!removed.length) return;
  recordRemoved(sourceMesh, removed, reason, entry);
  // Compact retained vertices so removed cap positions cannot affect exported
  // part bounds. Source provenance is maintained for every surviving vertex.
  const remap = new Map(), vertices = [];
  const targetIndices = keptIndices.map((vertex) => {
    if (!remap.has(vertex)) { remap.set(vertex, vertices.length); vertices.push(vertex); }
    return remap.get(vertex);
  });
  const next = new THREE.BufferGeometry();
  next.name = `${geometry.name}-opened-for-rotor`;
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const array = new attribute.array.constructor(vertices.length * attribute.itemSize);
    for (let i = 0; i < vertices.length; i++) {
      array.set(attribute.array.subarray(vertices[i] * attribute.itemSize, (vertices[i] + 1) * attribute.itemSize), i * attribute.itemSize);
    }
    next.setAttribute(name, new THREE.BufferAttribute(array, attribute.itemSize, attribute.normalized));
  }
  next.setIndex(new THREE.BufferAttribute(vertices.length > 65535 ? new Uint32Array(targetIndices) : new Uint16Array(targetIndices), 1));
  next.computeBoundingBox(); next.computeBoundingSphere();
  sourceMesh.geometry = next;
  sourceMesh.userData.sourceTriangleIds = keptFaces.map((face) => sourceIds[face]);
  const oldVertexIds = sourceMesh.userData.sourceVertexIds;
  sourceMesh.userData.sourceVertexIds = vertices.map((vertex) => oldVertexIds[vertex]);
  sourceMesh.userData.surfaceModification = reason;
}

function sourceTransform(component, sourceMesh, scale) {
  return new THREE.Matrix4().makeScale(1 / scale, 1 / scale, 1 / scale)
    .multiply(component.group.matrixWorld.clone().invert()).multiply(sourceMesh.matrixWorld);
}

function addRotor(component, layout, scale) {
  const { id, material, movingAssembly: moving, fixedAssembly: fixed } = component;
  const small = layout.small;
  const radius = small ? 0.0225 : layout.rotorRadius;
  const hubRadius = small ? 0.0067 : 0.031;
  const direction = id.endsWith('-left') ? 1 : -1;
  const axis = new THREE.Vector3(...layout.axis).normalize();
  const pivot = new THREE.Vector3(...layout.pivot).multiplyScalar(scale);
  moving.position.copy(pivot);
  moving.quaternion.identity();
  moving.scale.set(1, 1, 1);
  const orientation = group(`${id}-rotor-orientation`, '转轴方向', 'rotor-orientation');
  orientation.quaternion.setFromUnitVectors(Z, axis);
  orientation.scale.setScalar(scale);
  const shaft = group(`${id}-shaft`, '转轴', 'shaft');
  const shaftPart = mesh(`${id}-shaft-surface`, cylinderGeometry(small ? 0.0024 : 0.008, small ? 0.021 : 0.068), material, 'shaft');
  shaftPart.position.z = small ? -0.005 : 0.015;
  shaft.add(shaftPart);
  const hub = group(`${id}-hub`, '桨毂', 'hub');
  const profile = small
    ? [[0, -0.004], [hubRadius, -0.004], [hubRadius, 0.002], [hubRadius * 0.75, 0.005], [0, 0.006]]
    : [[0, -0.055], [0.014, -0.052], [0.026, -0.041], [hubRadius, -0.024], [hubRadius, 0.014], [0.027, 0.021], [0, 0.021]];
  const noseFactor = small ? 1 : (layout.hubNose ?? 0.055) / 0.055;
  hub.add(mesh(`${id}-hub-surface`, new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z < 0 ? z * noseFactor : z)), 48).rotateX(Math.PI / 2), material, 'hub'));
  const blades = group(`${id}-blades`, '四叶螺旋桨', 'blades');
  for (let i = 0; i < 4; i++) {
    const blade = mesh(`${id}-blade-${i + 1}`, bladeGeometry(hubRadius * 0.83, radius, direction, small), material, 'blade');
    blade.rotation.z = i * Math.PI / 2;
    blades.add(blade);
  }
  orientation.add(shaft, hub, blades);
  moving.add(orientation);

  const stator = group(`${id}-reconstructed-stator`, '固定支架与轴承', 'stator');
  stator.position.copy(pivot);
  stator.quaternion.setFromUnitVectors(Z, axis);
  stator.scale.setScalar(scale);
  const supportZ = small ? -0.009 : 0.036;
  const inner = small ? 0.007 : 0.031;
  const outer = small ? 0.025 : layout.statorRadius;
  for (let i = 0; i < 4; i++) {
    const angle = Math.PI / 4 + i * Math.PI / 2;
    const arm = mesh(`${id}-fixed-support-${i + 1}`, new THREE.BoxGeometry(outer - inner, small ? 0.0018 : 0.0035, small ? 0.0022 : 0.005), material, 'stator-arm');
    arm.position.set(Math.cos(angle) * (inner + outer) / 2, Math.sin(angle) * (inner + outer) / 2, supportZ);
    arm.rotation.z = angle;
    stator.add(arm);
  }
  const bearing = mesh(`${id}-fixed-bearing`, ringGeometry(small ? 0.0026 : 0.0085, inner, small ? 0.0035 : 0.007), material, 'bearing');
  bearing.position.z = supportZ;
  stator.add(bearing);
  if (small) {
    // This short, open sleeve connects the corrected outlet to the irregular
    // source end. It has no end disk that could cover the propeller aperture.
    const rim = mesh(`${id}-open-port-rim`, ringGeometry(0.025, 0.029, layout.rimLength), material, 'open-port-rim');
    rim.position.z = layout.rimZ;
    stator.add(rim);
  }
  fixed.add(stator);
  Object.assign(moving.userData, {
    axis: axis.toArray(), pivot: pivot.toArray(), restQuaternion: [0, 0, 0, 1],
    rotationDirection: direction, coordinateSpace: 'parent component local',
    motionAvailable: true, geometryAvailable: true, separationStatus: 'reconstructed',
    geometryOrigin: ORIGIN, bladeCount: 4, rotorRadius: radius * scale,
    clearanceRadius: (small ? 0.025 : layout.clearanceRadius) * scale,
    axisEstimated: true,
    note: '已重建独立转轴、桨毂和四片桨叶；原融合转子表面已移除，固定壳体及支架不随转。轴线依据源模型外观拟合。',
  });
  if (small) {
    moving.userData.axisSource = 'user-directed-layout';
    moving.userData.layoutBasis = layout.layoutBasis;
    moving.userData.note = '按用户指定位置重建：前两组在斜筒较低端向外下方，后两组朝正后方；短连接筒衔接源外壳，原错误端口不再开孔。转轴、桨毂和桨叶共同旋转。';
  }
  fixed.userData.note = '原外壳与导流罩，配重建的固定支撑和轴承；不随转子旋转。';
  return { radius, supportZ, axis: axis.toArray(), pivot: pivot.toArray() };
}

/** Replace missing/fused rotor surfaces while retaining the source-built body. */
export function installOperableMotors(rebuilt) {
  if (!rebuilt?.root || !Array.isArray(rebuilt.components)) throw new TypeError('installOperableMotors expects createSourceROV output.');
  if (rebuilt.operableMotorReport) return rebuilt.operableMotorReport;
  const { root, components } = rebuilt;
  const envelope = root.userData.envelope;
  const scale = Math.max(envelope.width, envelope.height, envelope.length);
  root.updateMatrixWorld(true);
  const beforeTriangleCount = countTriangles(root);
  const report = { method: 'retained-source-body-with-reconstructed-operable-motors', motorCount: 0, beforeTriangleCount, afterTriangleCount: 0, removedSourceTriangleCount: 0, addedMeshCount: 0, addedTriangleCount: 0, motors: [] };
  for (const component of components.filter((entry) => entry.isMotor)) {
    const { id, movingAssembly: moving } = component;
    if (!moving || !component.fixedAssembly) throw new Error(`Missing motor assemblies: ${id}`);
    const entry = { componentId: id, removedSourceTriangles: [], removedSourceTriangleCount: 0, addedMeshCount: 0, addedTriangleCount: 0 };
    // Remove from the graph rather than just hiding, so Show All / export cannot
    // bring the stationary fused propeller back underneath the rotating one.
    const remove = [];
    component.group.traverse((object) => {
      if (object.userData.region === 'rotor-supports' || object.userData.region === 'hub-candidate') remove.push(object);
    });
    for (const object of remove) detachRegion(object, entry);
    for (const child of [...component.group.children]) {
      if (child.userData.assemblyRole === 'unresolved' && !child.children.length) child.removeFromParent();
    }
    moving.clear();
    const small = id.startsWith('motor-hull-');
    let layout;
    if (small) {
      const port = HULL_PORTS[id];
      const axis = new THREE.Vector3(...port.axis).normalize();
      const center = new THREE.Vector3(...port.pivot);
      // Start from the untouched partition each time: the former upper/oblique
      // cap openings are therefore restored automatically. Only the intended
      // motor and adjacent hull may be cut; the four large thrusters stay exact.
      const cutRoots = [component.fixedAssembly, components.find((candidate) => candidate.id === 'hull').group];
      for (const cutRoot of cutRoots) cutRoot.traverse((object) => {
        if (!object.isMesh || !object.userData.sourceTriangleIds) return;
        trimSourceMesh(object, sourceTransform(component, object, scale), (a, b, c) => {
          return [a, b, c, a.clone().add(b).add(c).multiplyScalar(1 / 3)].some((point) => {
            const p = point.clone().sub(center);
            const h = p.dot(axis);
            const radial = p.addScaledVector(axis, -h).length();
            return radial < 0.0265 && h > port.cutDepth[0] && h < port.cutDepth[1];
          });
        }, 'open user-directed lower/aft outlet and sleeve clearance', entry);
      });
      layout = { small, ...port, axis: axis.toArray(), pivot: center.toArray() };
      entry.axisSource = 'user-directed-layout';
      entry.layoutBasis = port.layoutBasis;
      entry.aperture = { pivot: center.toArray(), axis: axis.toArray(), radius: 0.0265, depth: [...port.cutDepth], coordinateSpace: 'canonical normalized source units' };
      entry.connector = { innerRadius: 0.025, outerRadius: 0.029, length: port.rimLength, axialCenter: port.rimZ };
    } else {
      const measured = THRUSTER_AXES[id];
      const pivot = [...measured.pivot];
      // The source rear motor body already occupies z>=-.400. Put its rotor
      // just behind that end, inside the existing rear duct, not through it.
      const rear = id.startsWith('thruster-rear-');
      if (rear) pivot[2] = -0.418;
      const center = new THREE.Vector3(...pivot);
      // Remove only residual source blade tips that the old normal-based duct
      // partition left inside the new rotor swept volume. The outer duct stays.
      component.fixedAssembly.traverse((object) => {
        if (!object.isMesh || !object.userData.sourceTriangleIds || !object.name.includes('-duct-')) return;
        trimSourceMesh(object, sourceTransform(component, object, scale), (a, b, c) => {
          return [a, b, c, a.clone().add(b).add(c).multiplyScalar(1 / 3)].some((point) => {
            const p = point.clone().sub(center);
            return Math.hypot(p.x, p.y) < 0.074 && Math.abs(p.z) < 0.016;
          });
        }, 'clear residual fused blade tips from rotor swept volume', entry);
      });
      layout = { small, axis: measured.axis, pivot, rotorRadius: 0.070, clearanceRadius: 0.074, statorRadius: 0.079, hubNose: rear ? 0.035 : 0.055 };
    }
    const dimensions = addRotor(component, layout, scale);
    component.group.traverse((object) => {
      if (object.isMesh && object.userData.geometryOrigin === ORIGIN) {
        entry.addedMeshCount++;
        entry.addedTriangleCount += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
      }
    });
    Object.assign(entry, { ...dimensions, reconstructionType: small ? 'opened-source-cap-and-reconstructed-rotor' : 'replaced-fused-rotor-and-supports', bladeCount: 4, motionAvailable: true });
    report.motors.push(entry);
    report.removedSourceTriangleCount += entry.removedSourceTriangleCount;
    report.addedMeshCount += entry.addedMeshCount;
    report.addedTriangleCount += entry.addedTriangleCount;
  }
  report.motorCount = report.motors.length;
  report.afterTriangleCount = countTriangles(root);
  report.triangleAccountingVerified = report.afterTriangleCount === report.beforeTriangleCount - report.removedSourceTriangleCount + report.addedTriangleCount;
  root.userData.sourcePartitionAudit = { ...root.userData.auditSummary, stage: 'before operable rotor reconstruction' };
  root.userData.method = report.method;
  root.userData.motionReadyMotorCount = report.motorCount;
  root.userData.movingAssemblyCount = report.motorCount;
  root.userData.motionPolicy = 'All eight reconstructed shaft / hub / blade assemblies rotate independently; large thruster axes retain their source fit, while four small outlets follow the user-directed lower/aft layout. Housings and stators remain fixed.';
  root.userData.note = '保留源模型主体、框架和外壳；四个大电机保持原有可转结构。四个小电机按用户要求改至前斜筒低端及正后方，以短连接筒衔接并局部开孔。小电机方向来自用户指定布局，不再依据变形端盖法线；不代表厂家机械尺寸。';
  root.userData.operableMotors = { motorCount: report.motorCount, bladeCountPerMotor: 4, removedSourceTriangleCount: report.removedSourceTriangleCount, addedTriangleCount: report.addedTriangleCount, addedMeshCount: report.addedMeshCount, note: '活动部件为重建几何，最终模型不再保留全部源三角面。' };
  root.userData.auditSummary = { stage: 'after operable rotor reconstruction', beforeTriangleCount, outputTriangleCount: report.afterTriangleCount, removedSourceTriangleCount: report.removedSourceTriangleCount, addedTriangleCount: report.addedTriangleCount, geometryPreserved: false, verificationScope: 'triangle accounting after partial source replacement', verified: report.triangleAccountingVerified };
  root.userData.surfacePolicy = 'Source body retained; fused large rotors replaced, and four user-directed lower/aft outlets locally opened with short connecting sleeves. Former small-motor cap openings are not reused.';
  root.updateMatrixWorld(true);
  rebuilt.operableMotorReport = report;
  return report;
}

function countTriangles(root) {
  let total = 0;
  root.traverse((object) => {
    if (object.isMesh) total += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
  });
  return total;
}

export default installOperableMotors;
