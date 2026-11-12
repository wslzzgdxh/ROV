import * as THREE from 'three';

// Axis locations are estimated from the generated source surface, not CAD data.
// Coordinates use the component frame (+Z front, +Y up), in source model units.
export const THRUSTER_AXES = {
  'thruster-front-left': { pivot: [-0.31603, -0.14463, 0.240], axis: [0, 0, 1] },
  'thruster-front-right': { pivot: [0.31634, -0.14467, 0.240], axis: [0, 0, 1] },
  'thruster-rear-left': { pivot: [-0.32744, 0.08717, -0.382], axis: [0, 0, 1] },
  'thruster-rear-right': { pivot: [0.32840, 0.08697, -0.382], axis: [0, 0, 1] },
};

const MOVING_REGIONS = new Set(['hub-candidate']);

/** Add mechanical roles without changing source attributes or rest placement. */
export function organizeMotorAssemblies(components, measureScale) {
  const report = [];
  for (const component of components.filter((entry) => entry.isMotor)) {
    const fixed = new THREE.Group();
    fixed.name = `${component.id}-fixed`;
    fixed.userData = {
      label: '固定件', assemblyRole: 'fixed', ownerComponentId: component.id,
      note: '已识别的电机外壳和导流罩；融合的桨叶与支架另列为待确认零件。',
    };
    const unresolved = new THREE.Group();
    unresolved.name = `${component.id}-unresolved`;
    unresolved.userData = {
      label: '待确认零件', assemblyRole: 'unresolved', ownerComponentId: component.id,
      note: '桨叶与支撑在原网格中融合，尚不能可靠区分活动部分与固定部分。',
    };
    const moving = new THREE.Group();
    moving.name = `${component.id}-moving`;
    const known = THRUSTER_AXES[component.id];
    const side = component.id.endsWith('-left') ? -1 : 1;
    const front = component.id.includes('-front-');
    // Rear hull cylinders sit below the deck, rather than mirroring the front
    // cylinders across Z. These estimated axes do not enable rotor motion.
    const hullPivot = front ? [side * 0.19, 0.07, 0.295] : [side * 0.275, -0.0725, -0.355];
    const hullAxis = front ? [-side * 0.17, 0.09, 0.04] : [-side * 0.030, 0.055, 0.100];
    const pivot = new THREE.Vector3(...(known?.pivot ?? hullPivot)).multiplyScalar(measureScale);
    const axis = new THREE.Vector3(...(known?.axis ?? hullAxis)).normalize();
    moving.position.copy(pivot);
    moving.userData = {
      label: '活动件', assemblyRole: 'moving', ownerComponentId: component.id,
      axis: axis.toArray(), pivot: pivot.toArray(), restQuaternion: moving.quaternion.toArray(),
      coordinateSpace: 'parent component local', axisEstimated: true,
    };
    for (const region of [...component.group.children]) {
      if (MOVING_REGIONS.has(region.userData.region)) {
        // Mesh attributes/matrix remain untouched; the two group translations
        // cancel exactly at rest, and only the moving parent rotates later.
        region.position.sub(pivot);
        moving.add(region);
      } else if (region.userData.region === 'rotor-supports') unresolved.add(region);
      else fixed.add(region);
    }
    moving.userData.geometryAvailable = moving.children.length > 0;
    moving.userData.motionAvailable = false;
    moving.userData.separationStatus = moving.userData.geometryAvailable ? 'partial' : 'unobserved';
    moving.userData.note = moving.userData.geometryAvailable
      ? '目前仅含中央桨毂候选表面；转轴不可辨，桨叶与支撑待精分。轴线为外观估计，未启用旋转。'
      : '原网格仅有电机外壳，无法识别内部转轴、桨毂与桨叶；活动件组暂留空。';
    component.group.add(fixed, moving);
    if (unresolved.children.length) component.group.add(unresolved);
    component.fixedAssembly = fixed;
    component.movingAssembly = moving;
    report.push({ componentId: component.id, ...moving.userData });
  }
  return report;
}
