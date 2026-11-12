#!/usr/bin/env node
// Independent audit: no source-components import and no exported provenance arrays.
// node scripts/verify-preserved-export.mjs [--solid | --refined] [export.glb] [source.glb] [report.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { loadSourceScene } from '../tests/helpers/load-source-scene.js';
import { refineSourceScene } from '../src/model/refine-surface.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const refinedProfile = process.argv.slice(2).includes('--refined');
const solidProfile = refinedProfile || process.argv.slice(2).includes('--solid');
const positionalArgs = process.argv.slice(2).filter((argument) => !['--solid', '--refined'].includes(argument));
const defaultOutput = refinedProfile ? 'refined' : solidProfile ? 'solid' : 'preserved';
const defaultModel = refinedProfile ? 'rov-refined-components.glb' : solidProfile ? 'rov-solid-components.glb' : 'rov-preserved-components.glb';
const exportedPath = resolve(positionalArgs[0] || `${project}/output/${defaultOutput}/${defaultModel}`);
const sourcePath = resolve(positionalArgs[1] || `${project}/rov3d模型.glb`);
const reportPath = resolve(positionalArgs[2] || `${project}/output/${defaultOutput}/export-audit.json`);
const attributeNames = ['position', 'normal', 'uv'];
const baseComponents = ['hull', 'frame-left', 'frame-right', 'thruster-front-left', 'thruster-front-right',
  'thruster-rear-left', 'thruster-rear-right', 'optics', 'top-equipment', 'cabling'];
const hullMotorRegions = {
  'motor-hull-front-left': 'front-left-cylinder',
  'motor-hull-front-right': 'front-right-cylinder',
  'motor-hull-rear-left': 'rear-left-cylinder',
  'motor-hull-rear-right': 'rear-right-cylinder',
};
const requiredComponents = solidProfile ? [...baseComponents, ...Object.keys(hullMotorRegions)] : baseComponents;
// Independently inspected source faces: fixed fixture identities, not a replay
// of classification thresholds. Only the new refined export must pass these.
const semanticFaceFixtures = [
  [251780, 'frame-left'], [252056, 'frame-left'], [460056, 'frame-left'],
  [114104, 'frame-right'], [121087, 'frame-right'], [325042, 'frame-right'],
  [171609, 'frame-left'], [16421, 'frame-right'],
  [122260, 'hull'], [337499, 'hull'],
  [7951, 'motor-hull-rear-right'], [390632, 'motor-hull-front-right'],
  [447355, 'motor-hull-front-left'], [343455, 'top-equipment'],
];
const failures = [];
const check = (condition, message) => { if (!condition) failures.push(message); };

function glbJson(bytes) {
  for (let offset = 12; offset < bytes.length;) {
    const size = bytes.readUInt32LE(offset);
    if (bytes.readUInt32LE(offset + 4) === 0x4e4f534a) {
      return JSON.parse(bytes.toString('utf8', offset + 8, offset + 8 + size).trim());
    }
    offset += size + 8;
  }
  throw new Error('GLB JSON chunk is missing');
}

function meshes(scene) {
  const result = [];
  scene.traverse((object) => { if (object.isMesh) result.push(object); });
  return result;
}

function attributeBytesEqual(a, b) {
  if (!a || !b) return a === b;
  return a.itemSize === b.itemSize && a.normalized === b.normalized && a.array.constructor === b.array.constructor
    && Buffer.from(a.array.buffer, a.array.byteOffset, a.array.byteLength)
      .equals(Buffer.from(b.array.buffer, b.array.byteOffset, b.array.byteLength));
}

function describeSourceRefinement(original, expected, audits) {
  const originalMeshes = meshes(original), expectedMeshes = meshes(expected);
  check(originalMeshes.length === expectedMeshes.length, 'Surface refinement changed the mesh count');
  const measurements = expectedMeshes.map((mesh, meshIndex) => {
    const before = originalMeshes[meshIndex]?.geometry, after = mesh.geometry;
    if (!before) throw new Error('Surface refinement introduced an unexpected mesh');
    const a = before.getAttribute('position'), b = after.getAttribute('position');
    check(a.count === b.count, `Surface refinement changed mesh ${meshIndex} vertex count`);
    let changedPositionVertices = 0, maxPositionDisplacement = 0, squaredDisplacement = 0;
    for (let vertex = 0; vertex < Math.min(a.count, b.count); vertex++) {
      const delta = Math.hypot(a.getX(vertex) - b.getX(vertex), a.getY(vertex) - b.getY(vertex), a.getZ(vertex) - b.getZ(vertex));
      if (delta !== 0) changedPositionVertices++;
      maxPositionDisplacement = Math.max(maxPositionDisplacement, delta);
      squaredDisplacement += delta * delta;
    }
    const uvBytesPreserved = attributeBytesEqual(before.getAttribute('uv'), after.getAttribute('uv'));
    const triangleIndicesPreserved = attributeBytesEqual(before.index, after.index);
    check(uvBytesPreserved && triangleIndicesPreserved, `Surface refinement modified mesh ${meshIndex} UVs or triangle indices`);
    return {
      meshIndex, vertexCount: a.count, changedPositionVertices, maxPositionDisplacement,
      rmsPositionDisplacement: Math.sqrt(squaredDisplacement / a.count),
      positionsBitExactToOriginal: attributeBytesEqual(a, b),
      normalsBitExactToOriginal: attributeBytesEqual(before.getAttribute('normal'), after.getAttribute('normal')),
      uvBytesPreserved, triangleIndicesPreserved,
    };
  });
  const implementationPath = resolve(project, 'src/model/refine-surface.js');
  return {
    applied: true, method: 'refineSourceScene', implementationPath,
    implementationSha256: createHash('sha256').update(readFileSync(implementationPath)).digest('hex'),
    audits, measurements,
    note: 'Positions and normals are intentionally refined before partitioning. Bit-exact export checks below compare against this refined expected scene, not the untouched original GLB.',
  };
}

function vertexReader(geometry) {
  const attributes = attributeNames.map((name) => {
    const attribute = geometry.getAttribute(name);
    if (!attribute) throw new Error(`Geometry lacks required ${name} attribute`);
    return attribute;
  });
  const signature = attributes.map((attribute) => `${attribute.array.constructor.name}/${attribute.itemSize}/${attribute.normalized}`).join('|');
  const sizes = attributes.map((attribute) => attribute.itemSize * attribute.array.BYTES_PER_ELEMENT);
  const buffers = attributes.map((attribute) => Buffer.from(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength));
  const scratch = Buffer.allocUnsafe(sizes.reduce((sum, size) => sum + size, 0));
  return {
    signature,
    count: attributes[0].count,
    key(vertex) {
      let offset = 0;
      buffers.forEach((buffer, index) => {
        buffer.copy(scratch, offset, vertex * sizes[index], (vertex + 1) * sizes[index]);
        offset += sizes[index];
      });
      return scratch.toString('hex');
    },
  };
}

// Cyclic rotations retain triangle orientation; reversing the winding does not.
function orientedKey(a, b, c) {
  if (a <= b && a <= c) return `${a},${b},${c}`;
  if (b <= a && b <= c) return `${b},${c},${a}`;
  return `${c},${a},${b}`;
}

function triangleKeys(geometry, ids, visit) {
  const index = geometry.index;
  const count = index?.count ?? geometry.getAttribute('position').count;
  if (count % 3) throw new Error('Geometry contains incomplete triangles');
  for (let start = 0; start < count; start += 3) {
    const a = ids[index ? index.getX(start) : start];
    const b = ids[index ? index.getX(start + 1) : start + 1];
    const c = ids[index ? index.getX(start + 2) : start + 2];
    visit(a < 0 || b < 0 || c < 0 ? null : orientedKey(a, b, c), start / 3);
  }
  return count / 3;
}

function materialSummary(document) {
  return {
    count: (document.materials || []).length,
    textures: (document.textures || []).length,
    images: (document.images || []).length,
    imageMimeTypes: (document.images || []).map((image) => image.mimeType || 'external'),
    materials: (document.materials || []).map((material) => {
      const pbr = material.pbrMetallicRoughness || {};
      return {
        name: material.name || '',
        baseColorFactor: pbr.baseColorFactor || [1, 1, 1, 1],
        metallicFactor: pbr.metallicFactor ?? 1,
        roughnessFactor: pbr.roughnessFactor ?? 1,
        hasBaseColorTexture: Boolean(pbr.baseColorTexture),
        alphaMode: material.alphaMode || 'OPAQUE', doubleSided: Boolean(material.doubleSided),
      };
    }),
  };
}

// Include extension texture slots (clearcoat, sheen, transmission, etc.), not
// just the standard PBR base-color/normal slots.
function materialTextureReferences(document) {
  const references = [];
  function visit(value, path) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (/texture/i.test(key) && child !== null && child !== undefined) references.push(childPath);
      visit(child, childPath);
    }
  }
  (document.materials || []).forEach((material, index) => visit(material, `materials[${index}]`));
  return references;
}

function inspectSolidMaterials(document) {
  const nodes = document.nodes || [], materials = document.materials || [];
  const root = nodes.find((node) => node.name === 'ROV_SourceComponents');
  const textureReferences = materialTextureReferences(document);
  const textureFree = (document.images || []).length === 0
    && (document.textures || []).length === 0 && textureReferences.length === 0;
  check((document.images || []).length === 0, 'Solid export contains image resources');
  check((document.textures || []).length === 0, 'Solid export contains texture resources');
  check(textureReferences.length === 0, `Solid export material texture references remain: ${textureReferences.join(', ')}`);
  check(materials.length === requiredComponents.length,
    `Solid export requires ${requiredComponents.length} independent materials; found ${materials.length}`);
  materials.forEach((material) => {
    const color = material.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1, 1];
    check(color.length >= 3 && color.slice(0, 3).every(Number.isFinite), 'Solid export has an invalid base color');
  });
  let vertexColorPrimitiveCount = 0;
  for (const mesh of document.meshes || []) {
    for (const primitive of mesh.primitives || []) {
      if (Object.hasOwn(primitive.attributes || {}, 'COLOR_0')) vertexColorPrimitiveCount++;
    }
  }
  check(vertexColorPrimitiveCount === 0, `Solid export contains COLOR_0 on ${vertexColorPrimitiveCount} primitives`);

  const componentMaterialAssignments = (root?.children || []).map((componentIndex) => {
    const component = nodes[componentIndex];
    const componentId = component.extras?.componentId || component.name;
    const materialIndices = new Set();
    let meshCount = 0, primitiveCount = 0;
    function visitNode(index) {
      const node = nodes[index];
      if (node.mesh !== undefined) {
        meshCount++;
        for (const primitive of document.meshes[node.mesh].primitives || []) {
          primitiveCount++;
          const materialIndex = primitive.material;
          check(Number.isInteger(materialIndex) && materialIndex >= 0 && materialIndex < materials.length,
            `${componentId}: primitive has no valid explicit material`);
          materialIndices.add(materialIndex);
        }
      }
      for (const child of node.children || []) visitNode(child);
    }
    visitNode(componentIndex);
    check(primitiveCount > 0 && materialIndices.size === 1,
      `${componentId}: every descendant primitive must use the same single material`);
    const materialIndex = materialIndices.size === 1 ? [...materialIndices][0] : null;
    const material = materialIndex === null ? undefined : materials[materialIndex];
    return {
      componentId, materialIndex: materialIndex ?? null, materialIndices: [...materialIndices],
      materialName: material?.name || '',
      baseColorFactor: material?.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1, 1],
      meshCount, primitiveCount,
    };
  });
  const uniqueMaterials = new Set(componentMaterialAssignments.map((assignment) => assignment.materialIndex));
  check(componentMaterialAssignments.length === requiredComponents.length && uniqueMaterials.size === requiredComponents.length && !uniqueMaterials.has(null),
    'Solid export component materials must be exclusive; different components cannot share a material');
  return { componentMaterialAssignments, textureFree, textureReferences, vertexColorPrimitiveCount };
}

function embeddedImages(document, bytes) {
  let binary;
  for (let offset = 12; offset < bytes.length;) {
    const size = bytes.readUInt32LE(offset);
    if (bytes.readUInt32LE(offset + 4) === 0x004e4942) binary = bytes.subarray(offset + 8, offset + 8 + size);
    offset += size + 8;
  }
  if (!binary) throw new Error('GLB has no embedded image buffer');
  return (document.images || []).map((image, index) => {
    const view = document.bufferViews?.[image.bufferView];
    if (!view || view.buffer !== 0 || image.uri !== undefined) throw new Error(`Image ${index} is not embedded in the GLB buffer`);
    const start = view.byteOffset || 0;
    if (start + view.byteLength > binary.length) throw new Error(`Image ${index} exceeds its GLB buffer`);
    const data = binary.subarray(start, start + view.byteLength);
    return { index, name: image.name || '', mimeType: image.mimeType, byteLength: data.length,
      sha256: createHash('sha256').update(data).digest('hex') };
  });
}

function inspectGroups(document) {
  const nodes = document.nodes || [];
  const root = nodes.find((node) => node.name === 'ROV_SourceComponents');
  check(Boolean(root), 'Export is missing the ROV_SourceComponents assembly');
  const components = (root?.children || []).map((index) => ({ index, node: nodes[index] }));
  const ids = components.map(({ node }) => node.extras?.componentId || node.name);
  check(ids.length === requiredComponents.length && new Set(ids).size === requiredComponents.length && requiredComponents.every((id) => ids.includes(id)),
    `Expected ${requiredComponents.length} distinct semantic component groups`);
  if (solidProfile) check(root?.extras?.motorCount === 8, 'Solid assembly must declare eight motors');
  function countFaces(index) {
    const node = nodes[index];
    const local = node.mesh === undefined ? 0 : document.meshes[node.mesh].primitives.reduce((sum, primitive) =>
      sum + document.accessors[primitive.indices ?? primitive.attributes.POSITION].count / 3, 0);
    return local + (node.children || []).reduce((sum, child) => sum + countFaces(child), 0);
  }
  function regionsBelow(index, assemblyRole) {
    const node = nodes[index];
    const role = node.extras?.assemblyRole || assemblyRole;
    const regions = node.extras?.region === undefined ? [] : [{
      name: node.name, region: node.extras.region, triangles: countFaces(index),
      ...(solidProfile && role ? { assemblyRole: role } : {}),
    }];
    for (const child of node.children || []) regions.push(...regionsBelow(child, role));
    return regions;
  }
  function nodePose(node) {
    if (node.matrix) {
      const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
      new THREE.Matrix4().fromArray(node.matrix).decompose(position, quaternion, scale);
      return { position, quaternion };
    }
    return {
      position: new THREE.Vector3().fromArray(node.translation || [0, 0, 0]),
      quaternion: new THREE.Quaternion().fromArray(node.rotation || [0, 0, 0, 1]),
    };
  }
  const finiteArray = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite);
  const groups = components.map(({ index, node: component }) => {
    const id = component.extras?.componentId || component.name;
    const subgroups = regionsBelow(index);
    check(component.mesh === undefined && subgroups.length > 0 && subgroups.every((group) => group.triangles > 0),
      `${id}: empty or flattened surface-region structure`);
    check(new Set(subgroups.map((group) => group.region)).size === subgroups.length,
      `${id}: duplicated region groups`);
    check(subgroups.reduce((sum, group) => sum + group.triangles, 0) === countFaces(index),
      `${id}: geometry lies outside its leaf region groups`);
    if (!solidProfile && id.startsWith('thruster-')) {
      check(['duct', 'motor', 'rotor-supports'].every((region) => subgroups.some((group) => group.region === region)),
        `${id}: missing editable duct/motor/rotor subgroup`);
    }
    let motion = null;
    if (solidProfile) {
      const isMotor = id.startsWith('thruster-') || Object.hasOwn(hullMotorRegions, id);
      check(component.extras?.motorCount === (isMotor ? 1 : 0), `${id}: incorrect motor count metadata`);
      if (isMotor) {
        const children = (component.children || []).map((child) => ({ index: child, node: nodes[child] }));
        const fixed = children.filter(({ node }) => node.extras?.assemblyRole === 'fixed');
        const moving = children.filter(({ node }) => node.extras?.assemblyRole === 'moving');
        const unresolved = children.filter(({ node }) => node.extras?.assemblyRole === 'unresolved');
        const isFrameMotor = id.startsWith('thruster-');
        check(children.length === (isFrameMotor ? 3 : 2) && fixed.length === 1 && moving.length === 1
          && unresolved.length === (isFrameMotor ? 1 : 0),
          `${id}: incorrect fixed/moving/unresolved assembly structure`);
        if (fixed.length === 1 && moving.length === 1) {
          check(countFaces(fixed[0].index) > 0, `${id}: fixed assembly is empty`);
          const { axis, pivot, restQuaternion, motionAvailable, geometryAvailable, separationStatus } = moving[0].node.extras || {};
          check(motionAvailable === false, `${id}: incomplete surface separation must not advertise motion readiness`);
          const axisValid = finiteArray(axis, 3) && Math.abs(new THREE.Vector3().fromArray(axis).length() - 1) < 1e-12;
          const pivotValid = finiteArray(pivot, 3);
          const restValid = finiteArray(restQuaternion, 4)
            && Math.abs(new THREE.Quaternion().fromArray(restQuaternion).length() - 1) < 1e-12;
          check(axisValid, `${id}: missing or invalid normalized motor axis`);
          check(pivotValid, `${id}: missing or invalid motor pivot`);
          check(restValid, `${id}: missing or invalid rest quaternion`);
          const pose = nodePose(moving[0].node);
          if (pivotValid) check(pose.position.distanceTo(new THREE.Vector3().fromArray(pivot)) < 1e-12,
            `${id}: exported moving origin does not match its pivot`);
          if (restValid) check(Math.abs(Math.abs(pose.quaternion.dot(new THREE.Quaternion().fromArray(restQuaternion))) - 1) < 1e-12,
            `${id}: export retained an animated rotation instead of its rest pose`);
          const movingRegions = regionsBelow(moving[0].index);
          const fixedRegions = regionsBelow(fixed[0].index);
          if (id.startsWith('thruster-')) {
            check(geometryAvailable === true && separationStatus === 'partial' && countFaces(moving[0].index) > 0,
              `${id}: expected a partial candidate moving surface`);
            check(['duct', 'motor'].every((region) => fixedRegions.some((group) => group.region === region)),
              `${id}: duct and motor housing must remain fixed`);
            check(movingRegions.length === 1 && movingRegions[0].region === 'hub-candidate',
              `${id}: moving assembly must contain only its candidate hub surface`);
            const unresolvedRegions = unresolved.length === 1 ? regionsBelow(unresolved[0].index) : [];
            check(unresolvedRegions.length === 1 && unresolvedRegions[0].region === 'rotor-supports'
              && unresolvedRegions[0].triangles > 0, `${id}: fused rotor/support surfaces must remain unresolved`);
          } else {
            check(geometryAvailable === false && separationStatus === 'unobserved' && countFaces(moving[0].index) === 0
              && (moving[0].node.children || []).length === 0,
            `${id}: hidden hull internals must remain an empty pending moving assembly`);
          }
          motion = { available: motionAvailable === true, geometryAvailable: geometryAvailable === true, separationStatus, axis, pivot, restQuaternion,
            fixedTriangles: countFaces(fixed[0].index), movingTriangles: countFaces(moving[0].index) };
        }
      }
      if (Object.hasOwn(hullMotorRegions, id)) {
        check(subgroups.length === 1 && subgroups[0].region === hullMotorRegions[id] && subgroups[0].assemblyRole === 'fixed',
          `${id}: expected its original ${hullMotorRegions[id]} region to remain fixed`);
      }
      if (id === 'top-equipment') {
        check(subgroups.length === 1 && subgroups[0].region === 'top-fixtures',
          'Top equipment must not retain the four independently grouped hull-motor cylinders');
      }
    }
    return { id, ...(solidProfile ? { motorCount: component.extras?.motorCount ?? 0, ...(motion ? { motion } : {}) } : {}), subgroups };
  });
  if (solidProfile) {
    check(groups.reduce((sum, group) => sum + group.motorCount, 0) === 8, 'Component motor counts must total eight');
    check(groups.filter((group) => group.motion?.available).length === 0, 'Incomplete motor surfaces must not be declared ready to animate');
    check(groups.filter((group) => group.motion?.geometryAvailable).length === 4, 'Four frame motors must retain candidate moving surfaces');
    check(groups.filter((group) => group.motion?.separationStatus === 'partial').length === 4, 'Four frame motors must remain partially separated');
    check(groups.filter((group) => group.motion?.separationStatus === 'unobserved').length === 4, 'Four hull motors must retain unobserved moving assemblies');
    check(root?.extras?.movingAssemblyCount === 4, 'Assembly must declare four candidate moving surface groups');
    check(root?.extras?.motionReadyMotorCount === 0, 'Assembly must declare zero motors ready for complete linked animation');
  }
  return groups;
}

async function main() {
  const sourceBytes = readFileSync(sourcePath), exportedBytes = readFileSync(exportedPath);
  const sourceJson = glbJson(sourceBytes), exportedJson = glbJson(exportedBytes);
  const originalSource = loadSourceScene(sourcePath), exported = loadSourceScene(exportedPath);
  const refinement = refinedProfile ? refineSourceScene(originalSource) : null;
  const source = refinement?.scene ?? originalSource;
  source.updateMatrixWorld(true);
  const sourceRefinement = refinement
    ? describeSourceRefinement(originalSource, source, refinement.audits) : { applied: false };
  const comparisonTarget = refinedProfile ? 'refineSourceScene(original source)' : 'untouched original source';
  const sourceMeshes = meshes(source), outputMeshes = meshes(exported);
  const rotation = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
  const rotatedBounds = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const mesh of sourceMeshes) {
    const transform = rotation.clone().multiply(mesh.matrixWorld);
    const position = mesh.geometry.getAttribute('position');
    for (let vertex = 0; vertex < position.count; vertex++) {
      rotatedBounds.expandByPoint(point.fromBufferAttribute(position, vertex).applyMatrix4(transform));
    }
  }
  const center = rotatedBounds.getCenter(new THREE.Vector3());
  const canonical = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z).multiply(rotation);
  const vertexIds = new Map(), expectedPositions = [], sourceTriangles = new Map();
  const semanticChecks = (refinedProfile ? semanticFaceFixtures : []).map(([sourceFaceId, expectedComponentId]) => ({
    sourceMeshIndex: 0, sourceFaceId, expectedComponentId, triangleKey: null,
    observedComponentIds: new Set(), observedOccurrences: 0,
  }));
  const checksByFace = new Map(semanticChecks.map((sample) => [`${sample.sourceMeshIndex}/${sample.sourceFaceId}`, sample]));
  const checksByTriangle = new Map();
  let sourceVertexCount = 0, sourceTriangleCount = 0, signature;
  for (const [sourceMeshIndex, mesh] of sourceMeshes.entries()) {
    const reader = vertexReader(mesh.geometry);
    signature ??= reader.signature;
    if (signature !== reader.signature) throw new Error('Source attribute layouts differ between meshes');
    const ids = new Int32Array(reader.count);
    const transform = canonical.clone().multiply(mesh.matrixWorld);
    const positions = mesh.geometry.getAttribute('position');
    for (let vertex = 0; vertex < reader.count; vertex++) {
      const key = reader.key(vertex);
      let id = vertexIds.get(key);
      if (id === undefined) {
        id = vertexIds.size;
        vertexIds.set(key, id);
        expectedPositions.push([]);
      }
      ids[vertex] = id;
      const position = point.fromBufferAttribute(positions, vertex).applyMatrix4(transform).toArray();
      if (!expectedPositions[id].some((entry) => entry.every((value, i) => value === position[i]))) {
        expectedPositions[id].push(position);
      }
    }
    sourceVertexCount += reader.count;
    sourceTriangleCount += triangleKeys(mesh.geometry, ids, (key, sourceFaceId) => {
      sourceTriangles.set(key, (sourceTriangles.get(key) || 0) + 1);
      const sample = checksByFace.get(`${sourceMeshIndex}/${sourceFaceId}`);
      if (sample) {
        sample.triangleKey = key;
        const existing = checksByTriangle.get(key) || [];
        existing.push(sample);
        checksByTriangle.set(key, existing);
      }
    });
  }
  for (const sample of semanticChecks) {
    check(sample.triangleKey !== null && sourceTriangles.get(sample.triangleKey) === 1,
      `Semantic fixture source face ${sample.sourceFaceId} is missing or has ambiguous attribute identity`);
  }
  let outputVertexCount = 0, outputTriangleCount = 0, unknownVertexCount = 0;
  let unexpectedTriangleCount = 0, maxWorldPositionDelta = 0, layoutMatches = true;
  for (const mesh of outputMeshes) {
    let component = mesh;
    while (component && !requiredComponents.includes(component.name)) component = component.parent;
    const ownerComponentId = component?.name || '(no component ancestor)';
    const reader = vertexReader(mesh.geometry), ids = new Int32Array(reader.count).fill(-1);
    layoutMatches &&= reader.signature === signature;
    const positions = mesh.geometry.getAttribute('position');
    for (let vertex = 0; vertex < reader.count; vertex++) {
      const id = reader.signature === signature ? vertexIds.get(reader.key(vertex)) : undefined;
      if (id === undefined) { unknownVertexCount++; continue; }
      ids[vertex] = id;
      point.fromBufferAttribute(positions, vertex).applyMatrix4(mesh.matrixWorld);
      let delta = Infinity;
      for (const expected of expectedPositions[id]) delta = Math.min(delta, Math.hypot(point.x - expected[0], point.y - expected[1], point.z - expected[2]));
      maxWorldPositionDelta = Math.max(maxWorldPositionDelta, delta);
    }
    outputVertexCount += reader.count;
    outputTriangleCount += triangleKeys(mesh.geometry, ids, (key) => {
      for (const sample of checksByTriangle.get(key) || []) {
        sample.observedComponentIds.add(ownerComponentId);
        sample.observedOccurrences++;
      }
      const remaining = key === null ? 0 : (sourceTriangles.get(key) || 0);
      if (!remaining) unexpectedTriangleCount++;
      else sourceTriangles.set(key, remaining - 1);
    });
  }
  const missingTriangleCount = [...sourceTriangles.values()].reduce((sum, count) => sum + count, 0);
  for (const sample of semanticChecks) {
    check(sample.observedOccurrences === 1 && sample.observedComponentIds.size === 1
      && sample.observedComponentIds.has(sample.expectedComponentId),
    `Source face ${sample.sourceFaceId}: expected ${sample.expectedComponentId}, found ${[...sample.observedComponentIds].join(', ') || 'no face'} (${sample.observedOccurrences} occurrences)`);
  }
  check(layoutMatches && unknownVertexCount === 0, `Export position/normal/UV vertex bytes differ from ${comparisonTarget}`);
  check(sourceTriangleCount === outputTriangleCount && missingTriangleCount === 0 && unexpectedTriangleCount === 0,
    'Export does not preserve the complete oriented triangle multiset');
  check(Number.isFinite(maxWorldPositionDelta) && maxWorldPositionDelta < 1e-12,
    `Export world-space position delta is ${maxWorldPositionDelta}, expected < 1e-12`);
  const groups = inspectGroups(exportedJson);
  const sourceMaterials = materialSummary(sourceJson), exportedMaterials = materialSummary(exportedJson);
  let sourceImages = null, exportedImages = [], imagesBitExact = null, solidMaterials = null;
  if (solidProfile) {
    solidMaterials = inspectSolidMaterials(exportedJson);
  } else {
    check(sourceMaterials.count === exportedMaterials.count && sourceMaterials.textures === exportedMaterials.textures && sourceMaterials.images === exportedMaterials.images,
      'Material, texture or image count differs from the source');
    check(JSON.stringify(sourceMaterials.materials) === JSON.stringify(exportedMaterials.materials),
      'Base material properties differ from the source');
    sourceImages = embeddedImages(sourceJson, sourceBytes);
    exportedImages = embeddedImages(exportedJson, exportedBytes);
    imagesBitExact = sourceImages.length === exportedImages.length && sourceImages.every((image, index) =>
      image.mimeType === exportedImages[index].mimeType && image.byteLength === exportedImages[index].byteLength && image.sha256 === exportedImages[index].sha256);
    check(imagesBitExact, 'Embedded image bytes or MIME types differ from the original source');
  }
  const report = {
    verified: failures.length === 0, checkedAt: new Date().toISOString(),
    profile: refinedProfile ? 'refined' : solidProfile ? 'solid' : 'preserved',
    materialPolicy: solidProfile ? 'component-solid-colors' : 'preserve-source-materials',
    source: { path: sourcePath, sha256: createHash('sha256').update(sourceBytes).digest('hex') },
    exported: { path: exportedPath, sha256: createHash('sha256').update(exportedBytes).digest('hex') },
    expectedRefined: refinedProfile, comparisonTarget, sourceRefinement,
    method: `Raw attribute-byte vertex identity and oriented triangle multiset against ${comparisonTarget}; independent of partitioning code and exported provenance arrays`,
    sourceMeshCount: sourceMeshes.length, outputMeshCount: outputMeshes.length,
    sourceVertexCount, outputVertexCount, uniqueSourceAttributeTuples: vertexIds.size,
    sourceTriangleCount, outputTriangleCount, missingTriangleCount, unexpectedTriangleCount, unknownVertexCount,
    attributesBitExact: layoutMatches && unknownVertexCount === 0,
    attributesBitExactTarget: comparisonTarget,
    originalAttributesBitExact: layoutMatches && unknownVertexCount === 0 && (!refinement
      || sourceRefinement.measurements.every((measurement) => measurement.positionsBitExactToOriginal && measurement.normalsBitExactToOriginal)),
    maxWorldPositionDelta, worldPositionComparisonTarget: comparisonTarget,
    canonicalTransform: canonical.toArray(), componentCount: groups.length,
    ...(solidProfile ? { motorCount: groups.reduce((sum, group) => sum + group.motorCount, 0),
      movingAssemblyCount: groups.filter((group) => group.motion?.geometryAvailable).length,
      motionReadyMotorCount: groups.filter((group) => group.motion?.available).length,
      unobservedMotorCount: groups.filter((group) => group.motion?.separationStatus === 'unobserved').length } : {}),
    subgroupCount: groups.reduce((sum, group) => sum + group.subgroups.length, 0), groups,
    ...(refinedProfile ? { semanticFaceChecks: semanticChecks.map((sample) => ({
      sourceMeshIndex: sample.sourceMeshIndex, sourceFaceId: sample.sourceFaceId,
      expectedComponentId: sample.expectedComponentId,
      observedComponentIds: [...sample.observedComponentIds], observedOccurrences: sample.observedOccurrences,
      verified: sample.observedOccurrences === 1 && sample.observedComponentIds.size === 1
        && sample.observedComponentIds.has(sample.expectedComponentId),
    })) } : {}),
    materials: { source: sourceMaterials, exported: exportedMaterials },
    ...(solidMaterials || {}),
    imagesBitExact, images: { source: sourceImages, exported: exportedImages }, failures,
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const materialStatus = solidProfile
    ? `texture-free ${solidMaterials.textureFree}; ${exportedMaterials.count} solid materials`
    : `image bytes ${imagesBitExact ? 'identical' : 'DIFFER'}`;
  console.log(`${report.verified ? 'PASS' : 'FAIL'}: ${outputTriangleCount.toLocaleString('en-US')} triangles; ${unknownVertexCount} unknown vertices; ${missingTriangleCount} missing / ${unexpectedTriangleCount} unexpected faces; world delta ${maxWorldPositionDelta}; ${groups.length} components / ${report.subgroupCount} subgroups; ${materialStatus}.`);
  if (refinedProfile) console.log('Comparison target: locally refined source; original positions/normals were intentionally modified before partitioning.');
  if (refinedProfile) console.log(`Semantic face ownership: ${report.semanticFaceChecks.filter((sample) => sample.verified).length}/${semanticChecks.length} inspected source faces verified in the exported component hierarchy.`);
  console.log(`Audit: ${reportPath}`);
  for (const failure of failures) console.error(`- ${failure}`);
  if (!report.verified) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Export audit failed: ${error.message}`);
  process.exitCode = 1;
});
