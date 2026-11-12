/**
 * Complete-section frame classification for the source-triangle partitioner.
 * Coordinates use its canonical longest-dimension normalization. No geometry
 * or material changes. Boundaries through fused joints remain semantic.
 *
 * The source frame has a broad rounded rectangular rail AND a round rod. A
 * single radius-.023 tube mask cuts the broad rail lengthwise. Cross sections
 * through z=+/-.08 show the upper rail at |x|=.305..350, y=.182..205, the rod at
 * |x|=.358..372, y=.179..197; the corresponding lower rail is y=-.254..-.231.
 * Front/rear upright bands span z=.374..418 and z=-.462..-.414 respectively.
 */
function smoothstep01(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function framePathDistance(y, z) {
  const qy = Math.abs(y + 0.026) - 0.220 + 0.060;
  const qz = Math.abs(z + 0.025) - 0.425 + 0.060;
  return Math.abs(Math.hypot(Math.max(qy, 0), Math.max(qz, 0))
    + Math.min(Math.max(qy, qz), 0) - 0.060);
}

/**
 * Returns a semantic region or null. Generated ducts and rails are fused at
 * their contact patches. Complete recognizable rail sections take ownership
 * there, while the motor / hub / blade core remains protected.
 */
export function classifyFrameRegion(x, y, z, currentComponentId = 'hull') {
  const ax = Math.abs(x);
  const pathDistance = framePathDistance(y, z);
  const flare = smoothstep01((Math.abs(z + 0.025) - 0.32) / 0.10);
  const oldTubeX = 0.360 + 0.055 * flare;
  if (Math.hypot(pathDistance, ax - oldTubeX) < 0.023) return 'perimeter-tube';

  // Cover the whole broad rail section. Toward the upright, the source hoop
  // bows outward; narrowing the inner X limit protects the central hull.
  const railDistance = Math.min(Math.abs(y - 0.194), Math.abs(y + 0.246));
  const uprightAmount = smoothstep01((railDistance - 0.025) / 0.050);
  const innerX = 0.294 + 0.100 * uprightAmount;
  const completeSection = pathDistance < 0.038 && ax > innerX && ax < 0.438;
  if (completeSection) {
    if (currentComponentId === 'hull') return 'perimeter-tube';
    if (currentComponentId.startsWith('thruster-')) {
      const front = currentComponentId.startsWith('thruster-front-');
      const radius = Math.hypot(ax - (front ? 0.322 : 0.337), y - (front ? -0.148 : 0.087));
      // Never transfer the central shaft/hub/blade region into the frame.
      if (radius >= 0.079) {
        // The lower flat rail crosses the front duct's outer bottom, and the
        // upper rail crosses the rear duct's outer top. These narrow rail
        // sections are visible continuations of the same frame members.
        const straightRail = ax < (front ? 0.386 : 0.405) && (front ? y < -0.228 : y > 0.174);
        // The rear upright is a broad band, not just its back half. Source
        // sections at y=-.15, -.06 and +.06 put it at |x|=.414..430,
        // z=-.462..-.414; the old broad duct cylinder captured its front face.
        const rearUpright = !front && ax > 0.386 && z < -0.410;
        if (straightRail || rearUpright) return 'perimeter-tube';
      }
    }
  }

  if (currentComponentId !== 'hull') return null;

  // Keep the existing, separately named attachment bands. Their ownership at
  // fused shoulders remains semantic; no CAD seams are invented.
  if (ax > 0.245 && ax < 0.387 && y > 0.086 && y < 0.218
    && (Math.abs(z - 0.285) < 0.031 || Math.abs(z + 0.303) < 0.034)) {
    return 'attachment-straps';
  }
  return null;
}

export default classifyFrameRegion;
