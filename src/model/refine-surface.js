import * as THREE from 'three';

/** Refine the source surface, never replace components with guessed primitives.
 * Weld only coincident positions for the solve (UV/index seams remain intact).
 * Alternating Laplacian passes suppress small ripples without uniform shrinkage.
 */
export function refineGeometry(geometry, { iterations = 20, maxDisplacementRatio = 0.004 } = {}) {
  const result = geometry.clone();
  const position = geometry.getAttribute('position');
  result.computeBoundingBox();
  const scale = result.boundingBox.getSize(new THREE.Vector3()).length();
  const tolerance = Math.max(scale * 1e-7, 1e-12);
  const cap = scale * maxDisplacementRatio;
  const lookup = new Map(), mapping = [], points = [], neighbors = [], edges = new Map();
  for (let i = 0; i < position.count; i++) {
    const p = [position.getX(i), position.getY(i), position.getZ(i)];
    const key = p.map(v => Math.round(v / tolerance)).join(',');
    let id = lookup.get(key);
    if (id === undefined) { id = points.length; lookup.set(key, id); points.push(p); neighbors.push(new Set()); }
    mapping.push(id);
  }
  const index = geometry.index;
  const count = index?.count ?? position.count;
  const face = (i) => mapping[index ? index.getX(i) : i];
  const locked = new Uint8Array(points.length);
  for (let i = 0; i < count; i += 3) {
    const ids = [face(i), face(i + 1), face(i + 2)];
    const a = new THREE.Vector3(...points[ids[0]]), b = new THREE.Vector3(...points[ids[1]]), c = new THREE.Vector3(...points[ids[2]]);
    const normal = b.sub(a).cross(c.sub(a)).normalize();
    for (let e = 0; e < 3; e++) {
      const u = ids[e], v = ids[(e + 1) % 3];
      if (u === v) continue;
      neighbors[u].add(v); neighbors[v].add(u);
      const key = u < v ? `${u}/${v}` : `${v}/${u}`;
      const edge = edges.get(key);
      if (!edge) edges.set(key, { u, v, normal, count: 1, sharp: false });
      else { edge.count++; edge.sharp ||= edge.normal.dot(normal) < Math.cos(Math.PI / 3); }
    }
  }
  for (const e of edges.values()) if (e.count !== 2 || e.sharp) { locked[e.u] = 1; locked[e.v] = 1; }
  const adjacency = neighbors.map(n => [...n]);
  let current = points.map(p => [...p]);
  for (let step = 0; step < iterations; step++) {
    for (const factor of [0.5, -0.53]) {
      const next = current.map((p, i) => {
        if (locked[i] || !adjacency[i].length) return p;
        const mean = [0, 0, 0];
        for (const j of adjacency[i]) for (let k = 0; k < 3; k++) mean[k] += current[j][k] / adjacency[i].length;
        const q = p.map((v, k) => v + factor * (mean[k] - v));
        const distance = Math.hypot(...q.map((v, k) => v - points[i][k]));
        if (distance > cap) return q.map((v, k) => points[i][k] + (v - points[i][k]) * cap / distance);
        return q;
      });
      current = next;
    }
  }
  const output = result.getAttribute('position');
  let maxDisplacement = 0, squared = 0, changed = 0;
  for (let i = 0; i < position.count; i++) {
    const id = mapping[i], p = current[id];
    output.setXYZ(i, ...p);
    const d = Math.hypot(...p.map((v, k) => v - points[id][k]));
    maxDisplacement = Math.max(maxDisplacement, d); squared += d * d;
    if (d > tolerance) changed++;
  }
  // Accumulate surface normals across UV seams, but keep original sharp-edge normals.
  result.computeVertexNormals();
  const normals = result.getAttribute('normal'), originalNormals = geometry.getAttribute('normal');
  const sums = points.map(() => new THREE.Vector3());
  for (let i = 0; i < normals.count; i++) sums[mapping[i]].add(new THREE.Vector3().fromBufferAttribute(normals, i));
  sums.forEach(n => n.normalize());
  for (let i = 0; i < normals.count; i++) {
    const id = mapping[i];
    const n = locked[id] && originalNormals ? new THREE.Vector3().fromBufferAttribute(originalNormals, i) : sums[id];
    normals.setXYZ(i, n.x, n.y, n.z);
  }
  result.computeBoundingBox(); result.computeBoundingSphere();
  return { geometry: result, audit: { iterations, maxDisplacement, rmsDisplacement: Math.sqrt(squared / position.count), displacementLimit: cap, changedVertices: changed, totalVertices: position.count, lockedVertices: locked.reduce((a, b) => a + b, 0) } };
}

export function refineSourceScene(sourceScene) {
  const scene = sourceScene.clone(true), audits = [];
  scene.traverse(object => {
    if (!object.isMesh) return;
    const refined = refineGeometry(object.geometry);
    object.geometry = refined.geometry;
    audits.push(refined.audit);
  });
  return { scene, audits };
}
