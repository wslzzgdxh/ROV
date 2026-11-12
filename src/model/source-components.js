import * as THREE from 'three';
import { createComponentMaterial } from './component-materials.js';
import { organizeMotorAssemblies, THRUSTER_AXES } from './motor-assemblies.js';
import { classifyFrameRegion } from './frame-partition.js';
import { classifyDeckRegion } from './deck-partition.js';

/**
 * Semantic surface partition of the user's original, connected Tripo mesh.
 * No generated replacement geometry, welding, smoothing, capping or decimation.
 * Boundaries are classification boundaries, not inferred CAD mating surfaces.
 */

const COMPONENTS = [
  ['hull', '主壳表面', '原网格的主壳、前面板和底部表面区域。', [0, 0, 0]],
  ['frame-left', '左侧框架区域', '原网格的左侧防护框及连接带；与相邻零件的分界为语义切分。', [-0.12, 0, 0]],
  ['frame-right', '右侧框架区域', '原网格的右侧防护框及连接带；与相邻零件的分界为语义切分。', [0.12, 0, 0]],
  ['thruster-front-left', '前下左推进器区域', '原网格的导流罩、电机和桨叶支撑表面分区。', [-0.08, -0.045, 0.075]],
  ['thruster-front-right', '前下右推进器区域', '原网格的导流罩、电机和桨叶支撑表面分区。', [0.08, -0.045, 0.075]],
  ['thruster-rear-left', '后上左推进器区域', '原网格的导流罩、电机和桨叶支撑表面分区。', [-0.08, 0.045, -0.075]],
  ['thruster-rear-right', '后上右推进器区域', '原网格的导流罩、电机和桨叶支撑表面分区。', [0.08, 0.045, -0.075]],
  ['motor-hull-front-left', '壳体前左斜置电机', '外壳上的前左斜置电机；保留原有外壳表面。', [-0.055, 0.10, 0.055]],
  ['motor-hull-front-right', '壳体前右斜置电机', '外壳上的前右斜置电机；保留原有外壳表面。', [0.055, 0.10, 0.055]],
  ['motor-hull-rear-left', '壳体后左斜置电机', '外壳上的后左斜置电机；保留原有外壳表面。', [-0.055, 0.10, -0.055]],
  ['motor-hull-rear-right', '壳体后右斜置电机', '外壳上的后右斜置电机；保留原有外壳表面。', [0.055, 0.10, -0.055]],
  ['optics', '前面板与镜头灯窗', '原网格前部碳纤维面板、镜头、上侧光学窗和下侧灯窗表面。', [0, 0, 0.13]],
  ['top-equipment', '顶部接头与附属结构', '原网格中的接头和甲板附属突起；四个斜置电机已独立分组。', [0, 0.11, 0]],
  ['cabling', '顶部线缆区域', '原网格中能按空间位置识别的顶部系缆表面。', [0, 0.08, -0.05]],
];

const SUB_LABELS = {
  'main-shell': '主壳曲面', 'upper-deck': '上甲板表面', 'belly': '下腹表面',
  'front-panel': '前面板表面', 'rear-shell': '后端表面',
  'perimeter-tube': '防护管表面', 'attachment-straps': '安装连接带表面',
  'duct': '导流罩表面', 'motor': '电机外壳表面', 'rotor-supports': '桨叶与支撑（待精分）',
  'hub-candidate': '中央桨毂候选表面',
  'main-camera': '主镜头表面', 'upper-left-window': '左上光学窗表面',
  'front-face': '前部碳纤维面板表面',
  'upper-right-window': '右上光学窗表面', 'lower-left-light': '左下灯窗表面', 'lower-right-light': '右下灯窗表面',
  'front-left-cylinder': '前左斜置电机外壳', 'front-right-cylinder': '前右斜置电机外壳',
  'rear-left-cylinder': '后左斜置电机外壳', 'rear-right-cylinder': '后右斜置电机外壳',
  'top-fixtures': '顶部接头与附属表面', 'tether': '系缆表面',
};

/** Each face returns exactly one [componentId, subregionId]. */
function classify(x, y, z, nx, ny, nz) {
  const side = x < 0 ? 'left' : 'right', ax = Math.abs(x);
  let result = ['hull', 'main-shell'];
  for (const front of [true, false]) {
    const centerX = front ? 0.322 : 0.337, centerY = front ? -0.148 : 0.087;
    const radial = Math.hypot(ax - centerX, y - centerY);
    const id = `thruster-${front ? 'front' : 'rear'}-${side}`;
    const ringMin = front ? 0.175 : -0.475, ringMax = front ? 0.300 : -0.335;
    const motorMin = front ? 0.260 : -0.400, motorMax = front ? 0.480 : -0.140;
    if (radial < (front ? 0.114 : 0.113) && z > ringMin && z < ringMax) {
      const radialNormal = radial > 0 ? (nx * Math.sign(x || 1) * (ax - centerX) + ny * (y - centerY)) / radial : 0;
      const ductSurface = radial > 0.079 || (radial > 0.071 && (Math.abs(radialNormal) > 0.78 || Math.abs(nz) > 0.78));
      result = [id, ductSurface ? 'duct' : 'rotor-supports'];
    }
    if (radial < (front ? 0.039 : 0.037) && z > motorMin && z < motorMax) result = [id, 'motor'];
  }

  // The frame includes a broad band and a round rod: classify their full
  // measured sections rather than cutting both with a narrow circular mask.
  const frameRegion = classifyFrameRegion(x, y, z, result[0]);
  if (frameRegion) result = [`frame-${side}`, frameRegion];

  if (z > 0.445 && ax < 0.25 && y > -0.105 && y < 0.053) {
    result = ['optics', 'front-face'];
    if (x * x + (y + 0.035) ** 2 < 0.058 ** 2) result = ['optics', 'main-camera'];
    else if ((ax - 0.173) ** 2 + y * y < 0.029 ** 2) result = ['optics', `upper-${side}-window`];
    else if ((ax - 0.140) ** 2 + (y + 0.067) ** 2 < 0.0205 ** 2) result = ['optics', `lower-${side}-light`];
  }

  if (result[0] === 'hull') {
    result = classifyDeckRegion(x, y, z, nx, ny, nz) ?? result;
  }
  if ((y > 0.190 && ax < 0.200 && z < -0.120) || (y > 0.130 && ax < 0.170 && z < -0.350)) result = ['cabling', 'tether'];
  if (result[0] === 'hull') {
    if (z > 0.445) result[1] = 'front-panel';
    else if (z < -0.430) result[1] = 'rear-shell';
    else if (y < -0.108) result[1] = 'belly';
    else if (y > 0.035) result[1] = 'upper-deck';
  }
  if (result[1] === 'rotor-supports') {
    const { pivot } = THRUSTER_AXES[result[0]];
    const front = result[0].startsWith('thruster-front-');
    // Only the central cap can be isolated conservatively. The generated
    // blade/support surfaces overlap in depth and remain explicitly unresolved.
    if (Math.hypot(x - pivot[0], y - pivot[1]) < 0.035 && z < (front ? 0.205 : -0.425)) {
      result[1] = 'hub-candidate';
    }
  }
  return result;
}

function group(name, label) {
  const object = new THREE.Group();
  object.name = name;
  object.userData.label = label;
  return object;
}

function readAttributeRaw(attribute, vertex, component) {
  if (attribute.isInterleavedBufferAttribute) return attribute.data.array[vertex * attribute.data.stride + attribute.offset + component];
  return attribute.array[vertex * attribute.itemSize + component];
}

function compactAttribute(attribute, sourceVertexIds) {
  const sourceArray = attribute.isInterleavedBufferAttribute ? attribute.data.array : attribute.array;
  const result = new sourceArray.constructor(sourceVertexIds.length * attribute.itemSize);
  const stride = attribute.isInterleavedBufferAttribute ? attribute.data.stride : attribute.itemSize;
  const offset = attribute.isInterleavedBufferAttribute ? attribute.offset : 0;
  for (let i = 0; i < sourceVertexIds.length; i += 1) {
    const start = sourceVertexIds[i] * stride + offset;
    // TypedArray.set between like-typed views preserves the source bit pattern.
    result.set(sourceArray.subarray(start, start + attribute.itemSize), i * attribute.itemSize);
  }
  const target = attribute.isFloat16BufferAttribute
    ? new THREE.Float16BufferAttribute(result, attribute.itemSize, attribute.normalized)
    : new THREE.BufferAttribute(result, attribute.itemSize, attribute.normalized);
  target.name = attribute.name;
  target.setUsage(attribute.usage ?? attribute.data?.usage ?? THREE.StaticDrawUsage);
  if (attribute.gpuType !== undefined) target.gpuType = attribute.gpuType;
  return target;
}

function localMatrix(object) {
  return object.matrixAutoUpdate
    ? new THREE.Matrix4().compose(object.position, object.quaternion, object.scale)
    : object.matrix.clone();
}

function collectSourceMeshes(scene) {
  const meshes = [];
  function visit(object, parentMatrix) {
    const matrix = parentMatrix.clone().multiply(localMatrix(object));
    if (object.isMesh) {
      if (object.isSkinnedMesh || object.isInstancedMesh) throw new Error('Source partition requires static non-instanced meshes.');
      if (object.morphTargetInfluences?.some((value) => value !== 0)) throw new Error('Source partition requires the original, unmorphed mesh.');
      if (!object.geometry?.getAttribute('position')) throw new Error('Source mesh has no position attribute.');
      meshes.push({ object, matrix, sourceMeshIndex: meshes.length });
    }
    for (const child of object.children) visit(child, matrix);
  }
  visit(scene, new THREE.Matrix4());
  return meshes;
}

function triangleMaterial(geometry, elementOffset) {
  for (const range of geometry.groups) {
    if (elementOffset >= range.start && elementOffset < range.start + range.count) return range.materialIndex ?? 0;
  }
  return 0;
}

/**
 * Partition every original triangle exactly once. Attributes remain in original
 * mesh coordinates; only each output Mesh.matrix contains rotation/centering.
 * The source scene, attributes, indices and materials are never modified.
 */
export function createSourceROV(sourceScene) {
  if (!sourceScene?.isObject3D) throw new TypeError('createSourceROV expects an untransformed GLTF scene.');
  const sources = collectSourceMeshes(sourceScene);
  if (!sources.length) throw new Error('The source scene contains no meshes.');
  const rotation = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
  const bounds = new THREE.Box3();
  const temporary = new THREE.Vector3();
  for (const source of sources) {
    const attribute = source.object.geometry.getAttribute('position');
    const transform = rotation.clone().multiply(source.matrix);
    source.canonicalPositions = new Float64Array(attribute.count * 3);
    for (let vertex = 0; vertex < attribute.count; vertex += 1) {
      temporary.fromBufferAttribute(attribute, vertex).applyMatrix4(transform);
      source.canonicalPositions.set(temporary.toArray(), vertex * 3);
      bounds.expandByPoint(temporary);
    }
  }
  if (bounds.isEmpty()) throw new Error('The source scene has no finite geometry bounds.');
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const measureScale = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(measureScale) || measureScale <= 0) throw new Error('The source dimensions are invalid.');
  const canonical = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z).multiply(rotation);
  const root = group('ROV_SourceComponents', '原模型语义分组');
  root.userData.method = 'source-triangle-partition';
  root.userData.surfacePolicy = 'Original geometry, normals and UVs preserved; partition boundaries are not capped.';
  root.userData.materialPolicy = 'One independent, untextured solid-color material per top-level component.';
  root.userData.note = '原始连通表面的语义区域切分；没有修正原表面，没有封口，不等同于机械 CAD 独立零件。';
  root.userData.coordinateSystem = '+Z front; +Y up; +X right';
  root.userData.canonicalTransform = canonical.toArray();
  root.userData.envelope = { width: size.x, height: size.y, length: size.z };
  const components = COMPONENTS.map(([id, label, description, explode]) => {
    const object = group(id, label);
    const material = createComponentMaterial(id);
    const color = `#${material.color.getHexString()}`;
    const isMotor = id.startsWith('thruster-') || id.startsWith('motor-hull-');
    object.userData.componentId = id;
    object.userData.color = color;
    object.userData.motorCount = isMotor ? 1 : 0;
    object.userData.description = description;
    object.userData.explodeVector = [...explode];
    root.add(object);
    return { id, label, description, group: object, explode: new THREE.Vector3(...explode), material, color, isMotor };
  });
  root.userData.motorCount = components.filter((component) => component.isMotor).length;
  const componentMap = new Map(components.map((component) => [component.id, component]));
  const subgroups = new Map();
  const audit = {
    method: 'source-triangle-partition',
    sourceMeshCount: sources.length, outputMeshCount: 0,
    sourceTriangleCount: 0, outputTriangleCount: 0,
    sourceVertexCount: 0, outputVertexCount: 0,
    componentCount: components.length, partitionCount: 0,
    missingTriangleCount: 0, duplicateTriangleCount: 0,
    maxPositionDelta: 0, maxNormalDelta: 0, maxUvDelta: 0,
    attributeMaxDelta: {}, verified: false,
    sourceBounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
    sourceCenter: center.toArray(), canonicalEnvelope: size.toArray(),
    limitations: ['Semantic spatial regions of one connected mesh, not CAD parts.', 'No surface correction, closure, welding or simplification.'],
    components: {},
  };

  for (const source of sources) {
    const geometry = source.object.geometry;
    const position = geometry.getAttribute('position');
    const sourceIndices = geometry.index;
    const elementCount = sourceIndices ? sourceIndices.count : position.count;
    if (elementCount % 3 !== 0) throw new Error(`Source mesh ${source.sourceMeshIndex} is not a triangle list.`);
    const triangleCount = elementCount / 3;
    audit.sourceTriangleCount += triangleCount;
    audit.sourceVertexCount += position.count;
    const assignments = new Uint8Array(triangleCount);
    const partitions = new Map();
    const p = source.canonicalPositions;
    const indexAt = (element) => sourceIndices ? sourceIndices.getX(element) : element;
    for (let triangle = 0; triangle < triangleCount; triangle += 1) {
      const ia = indexAt(triangle * 3) * 3, ib = indexAt(triangle * 3 + 1) * 3, ic = indexAt(triangle * 3 + 2) * 3;
      const x = ((p[ia] + p[ib] + p[ic]) / 3 - center.x) / measureScale;
      const y = ((p[ia + 1] + p[ib + 1] + p[ic + 1]) / 3 - center.y) / measureScale;
      const z = ((p[ia + 2] + p[ib + 2] + p[ic + 2]) / 3 - center.z) / measureScale;
      const abx = p[ib] - p[ia], aby = p[ib + 1] - p[ia + 1], abz = p[ib + 2] - p[ia + 2];
      const acx = p[ic] - p[ia], acy = p[ic + 1] - p[ia + 1], acz = p[ic + 2] - p[ia + 2];
      let nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length; ny /= length; nz /= length;
      const [componentId, region] = classify(x, y, z, nx, ny, nz);
      const materialIndex = triangleMaterial(geometry, triangle * 3);
      const key = `${componentId}/${region}/${materialIndex}`;
      if (!partitions.has(key)) partitions.set(key, { componentId, region, materialIndex, triangleIds: [] });
      partitions.get(key).triangleIds.push(triangle);
      assignments[triangle] += 1;
    }
    for (const count of assignments) {
      if (!count) audit.missingTriangleCount += 1;
      else if (count > 1) audit.duplicateTriangleCount += count - 1;
    }

    for (const partition of partitions.values()) {
      const remap = new Int32Array(position.count).fill(-1);
      const sourceVertexIds = [], targetIndices = [];
      for (const triangle of partition.triangleIds) {
        for (let corner = 0; corner < 3; corner += 1) {
          const sourceVertex = indexAt(triangle * 3 + corner);
          if (remap[sourceVertex] < 0) {
            remap[sourceVertex] = sourceVertexIds.length;
            sourceVertexIds.push(sourceVertex);
          }
          targetIndices.push(remap[sourceVertex]);
        }
      }
      const targetGeometry = new THREE.BufferGeometry();
      targetGeometry.name = `source-${source.sourceMeshIndex}-${partition.componentId}-${partition.region}-geometry`;
      for (const [name, attribute] of Object.entries(geometry.attributes)) {
        const targetAttribute = compactAttribute(attribute, sourceVertexIds);
        targetGeometry.setAttribute(name, targetAttribute);
        let maxDelta = 0;
        for (let vertex = 0; vertex < sourceVertexIds.length; vertex += 1) {
          for (let component = 0; component < attribute.itemSize; component += 1) {
            const original = readAttributeRaw(attribute, sourceVertexIds[vertex], component);
            const copied = targetAttribute.array[vertex * attribute.itemSize + component];
            const delta = Math.abs(original - copied);
            if (!Number.isFinite(delta)) throw new Error(`Non-finite source attribute: ${name}.`);
            maxDelta = Math.max(maxDelta, delta);
          }
        }
        audit.attributeMaxDelta[name] = Math.max(audit.attributeMaxDelta[name] ?? 0, maxDelta);
      }
      for (const [name, attributes] of Object.entries(geometry.morphAttributes)) {
        targetGeometry.morphAttributes[name] = attributes.map((attribute) => compactAttribute(attribute, sourceVertexIds));
      }
      targetGeometry.morphTargetsRelative = geometry.morphTargetsRelative;
      targetGeometry.setIndex(new THREE.BufferAttribute(sourceVertexIds.length > 65535 ? new Uint32Array(targetIndices) : new Uint16Array(targetIndices), 1));
      targetGeometry.computeBoundingBox();
      targetGeometry.computeBoundingSphere();
      const sourceMaterial = Array.isArray(source.object.material) ? source.object.material[partition.materialIndex] : source.object.material;
      if (!sourceMaterial) throw new Error(`Source mesh ${source.sourceMeshIndex} references an absent material.`);
      const material = componentMap.get(partition.componentId).material;
      const mesh = new THREE.Mesh(targetGeometry, material);
      mesh.name = `${partition.componentId}-${partition.region}-source-${source.sourceMeshIndex}-material-${partition.materialIndex}`;
      mesh.userData.label = SUB_LABELS[partition.region] ?? partition.region;
      mesh.userData.sourceMeshIndex = source.sourceMeshIndex;
      mesh.userData.sourceMeshName = source.object.name;
      mesh.userData.sourceTriangleIds = partition.triangleIds;
      mesh.userData.sourceVertexIds = sourceVertexIds;
      mesh.userData.sourceMaterialIndex = partition.materialIndex;
      mesh.userData.partitionMethod = 'source-triangle-partition';
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(canonical).multiply(source.matrix);
      mesh.visible = source.object.visible;
      mesh.castShadow = source.object.castShadow;
      mesh.receiveShadow = source.object.receiveShadow;
      mesh.renderOrder = source.object.renderOrder;
      const subgroupKey = `${partition.componentId}/${partition.region}`;
      if (!subgroups.has(subgroupKey)) {
        const subgroup = group(`${partition.componentId}-${partition.region}`, SUB_LABELS[partition.region] ?? partition.region);
        subgroup.userData.region = partition.region;
        componentMap.get(partition.componentId).group.add(subgroup);
        subgroups.set(subgroupKey, subgroup);
      }
      subgroups.get(subgroupKey).add(mesh);
      audit.outputMeshCount += 1;
      audit.partitionCount += 1;
      audit.outputTriangleCount += partition.triangleIds.length;
      audit.outputVertexCount += sourceVertexIds.length;
      audit.components[partition.componentId] = (audit.components[partition.componentId] ?? 0) + partition.triangleIds.length;
    }
  }
  audit.maxPositionDelta = audit.attributeMaxDelta.position ?? 0;
  audit.maxNormalDelta = audit.attributeMaxDelta.normal ?? 0;
  audit.maxUvDelta = Math.max(audit.attributeMaxDelta.uv ?? 0, audit.attributeMaxDelta.uv1 ?? 0, audit.attributeMaxDelta.uv2 ?? 0);
  audit.verified = audit.sourceTriangleCount === audit.outputTriangleCount
    && audit.missingTriangleCount === 0 && audit.duplicateTriangleCount === 0
    && Object.values(audit.attributeMaxDelta).every((delta) => delta === 0);
  root.userData.auditSummary = {
    sourceTriangleCount: audit.sourceTriangleCount, outputTriangleCount: audit.outputTriangleCount,
    maxPositionDelta: audit.maxPositionDelta, maxNormalDelta: audit.maxNormalDelta, maxUvDelta: audit.maxUvDelta,
    missingTriangleCount: audit.missingTriangleCount, duplicateTriangleCount: audit.duplicateTriangleCount, verified: audit.verified,
  };
  audit.motorAssemblies = organizeMotorAssemblies(components, measureScale);
  root.userData.movingAssemblyCount = audit.motorAssemblies.filter((entry) => entry.geometryAvailable).length;
  root.userData.motionReadyMotorCount = audit.motorAssemblies.filter((entry) => entry.motionAvailable).length;
  root.userData.motionPolicy = 'Partial hub candidates isolated; fused blade/support surfaces unresolved; no animation or invented internal geometry.';
  root.updateMatrixWorld(true);
  return { root, components, audit };
}

export default createSourceROV;
