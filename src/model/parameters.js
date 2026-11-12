/**
 * Visual reconstruction dimensions in a relative coordinate system.
 * These are NOT calibrated measurements or fabrication dimensions.
 * +Z is the camera/front face, +Y is up, and +X is the vehicle's right side.
 * Edit these values, then call createROV() again to rebuild the geometry.
 */
export const ROV_PARAMETERS = {
  note: '参考图与 Tripo 模型的外观比例估测；未标定实物尺寸，不用于加工或水密设计。',
  targetEnvelope: { width: 0.864, height: 0.536, length: 1.0 },
  hull: {
    length: 0.90,
    width: 0.550,
    height: 0.290,
    centerY: -0.040,
    frontPanelZ: 0.458,
    sectionSegments: 44,
    longitudinalSegments: 48,
  },
  frame: {
    sideX: 0.360,
    frontZ: 0.412,
    rearZ: -0.460,
    topY: 0.194,
    bottomY: -0.246,
    cornerRadius: 0.074,
    tubeRadius: 0.0077,
  },
  thruster: {
    sideX: 0.327,
    frontZ: 0.248,
    frontY: -0.146,
    rearZ: -0.370,
    rearY: 0.094,
    outerRadius: 0.100,
    innerRadius: 0.083,
    ductLength: 0.074,
    motorRadius: 0.0235,
    motorFrontZ: 0.190,
    bladeCount: 5,
  },
  optics: {
    cameraRadius: 0.054,
    cameraY: -0.022,
    upperSpacing: 0.174,
    upperY: 0.017,
    lowerSpacing: 0.145,
    lowerY: -0.072,
  },
  cableRadius: 0.0032,
};

export default ROV_PARAMETERS;
