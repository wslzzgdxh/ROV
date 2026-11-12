import * as THREE from 'three';

export function assembly(name, label) {
  const group = new THREE.Group();
  group.name = name;
  if (label) group.userData.label = label;
  return group;
}

export function part(name, geometry, material, label) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  if (label) mesh.userData.label = label;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function cylinder(name, radius, length, material, segments = 24, topRadius = radius) {
  const mesh = part(name, new THREE.CylinderGeometry(topRadius, radius, length, segments, 1), material);
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}

export function strut(name, a, b, radius, material, segments = 12) {
  const start = new THREE.Vector3(...a);
  const end = new THREE.Vector3(...b);
  const delta = end.clone().sub(start);
  const mesh = part(name, new THREE.CylinderGeometry(radius, radius, delta.length(), segments), material);
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  return mesh;
}

export function tube(name, points, radius, material, segments = 48, radialSegments = 8, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed, 'centripetal');
  return part(name, new THREE.TubeGeometry(curve, segments, radius, radialSegments, closed), material);
}

/** Closed, physically hollow annulus. Profile entries are [radius, axial Z]. */
export function revolved(name, profile, material, segments = 48) {
  const geometry = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), segments);
  geometry.rotateX(Math.PI / 2);
  return part(name, geometry, material);
}

export function ring(name, inner, outer, thickness, material, segments = 40) {
  return revolved(name, [
    [inner, -thickness / 2], [outer, -thickness / 2],
    [outer, thickness / 2], [inner, thickness / 2], [inner, -thickness / 2],
  ], material, segments);
}

export function roundedShape(width, height, radius) {
  const w = width / 2, h = height / 2;
  const r = Math.min(radius, w, h);
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.quadraticCurveTo(w, -h, w, -h + r);
  shape.lineTo(w, h - r);
  shape.quadraticCurveTo(w, h, w - r, h);
  shape.lineTo(-w + r, h);
  shape.quadraticCurveTo(-w, h, -w, h - r);
  shape.lineTo(-w, -h + r);
  shape.quadraticCurveTo(-w, -h, -w + r, -h);
  return shape;
}

export function plate(name, width, length, thickness, radius, material) {
  const geometry = new THREE.ExtrudeGeometry(roundedShape(width, length, radius), {
    depth: thickness, bevelEnabled: true, bevelSize: Math.min(thickness / 4, 0.0013),
    bevelThickness: Math.min(thickness / 4, 0.0013), bevelSegments: 2, curveSegments: 5, steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  return part(name, geometry, material);
}

export function roundedPolygon(points, inset = 0.012) {
  const shape = new THREE.Shape();
  const corners = points.map((p) => new THREE.Vector2(...p));
  const before = [], after = [];
  corners.forEach((corner, i) => {
    const prev = corners[(i + corners.length - 1) % corners.length];
    const next = corners[(i + 1) % corners.length];
    before.push(corner.clone().lerp(prev, Math.min(0.35, inset / corner.distanceTo(prev))));
    after.push(corner.clone().lerp(next, Math.min(0.35, inset / corner.distanceTo(next))));
  });
  shape.moveTo(after[0].x, after[0].y);
  for (let step = 1; step <= corners.length; step += 1) {
    const i = step % corners.length;
    shape.lineTo(before[i].x, before[i].y);
    shape.quadraticCurveTo(corners[i].x, corners[i].y, after[i].x, after[i].y);
  }
  shape.closePath();
  return shape;
}

export function orientZ(object, direction) {
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...direction).normalize());
  return object;
}

/** Rounded rectangle in one YZ plane, with exact circular quarter bends. */
export function framePath(x, front, rear, top, bottom, radius) {
  const k = 0.5522847498;
  const path = new THREE.CurvePath();
  const v = (z, y) => new THREE.Vector3(x, y, z);
  const line = (a, b) => path.add(new THREE.LineCurve3(v(...a), v(...b)));
  const arc = (a, b, c, d) => path.add(new THREE.CubicBezierCurve3(v(...a), v(...b), v(...c), v(...d)));
  const f = front, r = rear, t = top, b = bottom, s = radius;
  line([f - s, t], [r + s, t]);
  arc([r + s, t], [r + s - k * s, t], [r, t - s + k * s], [r, t - s]);
  line([r, t - s], [r, b + s]);
  arc([r, b + s], [r, b + s - k * s], [r + s - k * s, b], [r + s, b]);
  line([r + s, b], [f - s, b]);
  arc([f - s, b], [f - s + k * s, b], [f, b + s - k * s], [f, b + s]);
  line([f, b + s], [f, t - s]);
  arc([f, t - s], [f, t - s + k * s], [f - s + k * s, t], [f - s, t]);
  path.autoClose = true;
  return path;
}

/** Curved solid strap: path bends in XY, strap width runs along Z. */
export function strap(name, points, width, thickness, material) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const count = 20, position = [], indices = [];
  for (let i = 0; i <= count; i += 1) {
    const p = curve.getPoint(i / count);
    const tangent = curve.getTangent(i / count);
    const normal = new THREE.Vector3(-tangent.y, tangent.x, 0).normalize();
    for (const [sw, st] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const q = p.clone().addScaledVector(normal, st * thickness / 2);
      q.z += sw * width / 2;
      position.push(q.x, q.y, q.z);
    }
    if (i < count) {
      for (let j = 0; j < 4; j += 1) {
        const a = i * 4 + j, b = i * 4 + (j + 1) % 4, c = b + 4, d = a + 4;
        indices.push(a, b, d, b, c, d);
      }
    }
  }
  indices.push(0, 2, 1, 0, 3, 2, count * 4, count * 4 + 1, count * 4 + 2, count * 4, count * 4 + 2, count * 4 + 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return part(name, geometry, material);
}

export function bolt(name, radius, material, recessMaterial) {
  const group = assembly(name);
  group.add(cylinder(`${name}-head`, radius, radius * 0.7, material, 12));
  const recess = cylinder(`${name}-hex-socket`, radius * 0.45, radius * 0.07, recessMaterial, 6);
  recess.position.z = radius * 0.36;
  group.add(recess);
  return group;
}
