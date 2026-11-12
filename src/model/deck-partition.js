/**
 * Conservative replacement for the source mesh's deck / hull-motor classifier.
 * Coordinates are the existing canonical source units (+Z front, +Y up).
 *
 * This helper only assigns existing faces. Call it only after the frame, main
 * thrusters and optics have taken priority;
 * a null result leaves the face on the continuous hull surface.
 */

const DECK_PROFILE = [
  [-0.45, 0.063], [-0.40, 0.079], [-0.35, 0.087], [-0.30, 0.091],
  [-0.20, 0.096], [0, 0.098], [0.20, 0.095], [0.25, 0.094],
  [0.30, 0.090], [0.35, 0.085], [0.40, 0.075], [0.45, 0.055],
];

function smoothStep(low, high, value) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

function roofHeight(z) {
  for (let i = 1; i < DECK_PROFILE.length; i++) {
    const [z0, y0] = DECK_PROFILE[i - 1], [z1, y1] = DECK_PROFILE[i];
    if (z <= z1) return y0 + (y1 - y0) * Math.max(0, (z - z0) / (z1 - z0));
  }
  return DECK_PROFILE.at(-1)[1];
}

function segmentDistanceSquared(x, y, z, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const t = Math.max(0, Math.min(1,
    ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz)));
  return (x - a[0] - t * dx) ** 2 + (y - a[1] - t * dy) ** 2 + (z - a[2] - t * dz) ** 2;
}

/**
 * Classify one source face's canonical centroid. Normal arguments are accepted
 * for compatibility, but never used as a noisy per-face material threshold.
 * The returned boundaries are semantic seams, not manufactured CAD joints.
 */
export function classifyDeckRegion(x, y, z, nx, ny, nz) {
  const ax = Math.abs(x), side = x < 0 ? 'left' : 'right';

  // Measured front cross sections show an inclined cylinder rising above the
  // deck at z=.30. Its lower envelope must stay outside the hull roof; the old
  // capsule alone sliced the flat deck under the cylinder into another color.
  const frontRoof = roofHeight(z)
    - 0.031 * smoothStep(0.157, 0.195, ax)
    - 0.067 * smoothStep(0.235, 0.286, ax);
  if (z > 0.228 && z < 0.359 && ax > 0.079 && ax < 0.325
      && y > frontRoof + 0.007
      && segmentDistanceSquared(ax, y, z, [0.275, 0.025, 0.275], [0.105, 0.115, 0.315]) < 0.056 ** 2) {
    return [`motor-hull-front-${side}`, `front-${side}-cylinder`];
  }

  // Rear cross sections locate the two actual side cylinders below the deck,
  // around |x|=.28, y=-.08, z=-.37. Mirroring the front capsule in Z instead
  // selected the flat roof at y=.09. The hull side turns inward below y=-.10;
  // following that shoulder retains the cylinder's lower arc instead of cutting
  // it with a constant X plane. Its fused inner mounting surface stays on hull.
  const rearHullSide = 0.243 - 0.033 * smoothStep(0.105, 0.160, -y);
  if (ax > rearHullSide && ax < 0.334 && y < 0.005 && y > -0.166
      && z > -0.445 && z < -0.285
      && segmentDistanceSquared(ax, y, z, [0.260, -0.045, -0.305], [0.290, -0.100, -0.405]) < 0.061 ** 2) {
    return [`motor-hull-rear-${side}`, `rear-${side}-cylinder`];
  }

  // Known elevated deck fittings, with bounded footprints. There is no global
  // y>.102 rule: low roof ripples and the shallow molded cover remain hull.
  // These conservative envelopes retain the clearly raised connector bodies;
  // their fused low bases are intentionally not presented as separate CAD parts.
  if (ax < 0.039 && z > 0.143 && z < 0.310 && y > 0.116) {
    return ['top-equipment', 'top-fixtures'];
  }
  if (Math.hypot(x, z - 0.089) < 0.024 && y > 0.103) {
    return ['top-equipment', 'top-fixtures'];
  }
  if (Math.hypot(x - 0.117, z + 0.242) < 0.027 && y > 0.105) {
    return ['top-equipment', 'top-fixtures'];
  }
  if (Math.hypot(x - 0.129, z + 0.350) < 0.037 && y > 0.108) {
    return ['top-equipment', 'top-fixtures'];
  }
  // The raised transverse rear fitting is continuous above the falling roof.
  if (ax < 0.178 && z > -0.430 && z < -0.365 && y > roofHeight(z) + 0.024) {
    return ['top-equipment', 'top-fixtures'];
  }
  return null;
}
