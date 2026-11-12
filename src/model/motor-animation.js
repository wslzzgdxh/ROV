import * as THREE from 'three';

/**
 * GLTFExporter enables TRS globally whenever animations are present. Source
 * meshes store their canonical placement only in an explicit matrix, so sync
 * the decomposed properties on the export clone before writing animation.
 */
export function prepareAnimatedExport(root) {
  root.traverse((object) => {
    // Three r187 treats extras.pivot as its own pivot-container extension on
    // load. Keep our descriptive shaft origin under a non-reserved name.
    if (object.userData.assemblyRole === 'moving' && Array.isArray(object.userData.pivot)) {
      object.userData.shaftPivot = [...object.userData.pivot];
      delete object.userData.pivot;
    }
    if (object.matrixAutoUpdate) return;
    object.matrix.decompose(object.position, object.quaternion, object.scale);
    object.matrixAutoUpdate = true;
    object.updateMatrix();
  });
  root.updateMatrixWorld(true);
  return root;
}

/**
 * One complete, loopable rotor revolution. Animation targets only the moving
 * assemblies; positions, motor housings and support struts are never keyed.
 * The authored rest pose is independent of the viewer's current playback pose.
 */
export function createMotorAnimationClip(root, { rpm = 120 } = {}) {
  if (!Number.isFinite(rpm) || rpm === 0) throw new RangeError('Rotor animation requires a finite, nonzero RPM.');
  const duration = 60 / Math.abs(rpm);
  const tracks = [];
  const ids = new Set();
  root.traverse((object) => {
    const data = object.userData;
    if (data.assemblyRole !== 'moving' || !data.motionAvailable) return;
    if (!data.axis?.length || !data.restQuaternion?.length) throw new Error(`Missing rotor axis or rest pose: ${object.name}`);
    if (ids.has(data.ownerComponentId)) throw new Error(`Duplicate moving assembly: ${data.ownerComponentId}`);
    ids.add(data.ownerComponentId);
    const axis = new THREE.Vector3().fromArray(data.axis);
    if (!Number.isFinite(axis.lengthSq()) || axis.lengthSq() < 1e-12) throw new Error(`Invalid rotor axis: ${object.name}`);
    axis.normalize();
    const rest = new THREE.Quaternion().fromArray(data.restQuaternion).normalize();
    const direction = Math.sign(rpm) * (data.rotationDirection === -1 ? -1 : 1);
    const times = [], values = [];
    // Quarter turns avoid the equivalent 0 / 360-degree quaternion collapsing
    // to a stationary interpolation. Consecutive samples follow a short arc.
    for (let sample = 0; sample <= 4; sample++) {
      times.push(duration * sample / 4);
      const spin = new THREE.Quaternion().setFromAxisAngle(axis, direction * sample * Math.PI / 2);
      values.push(...spin.multiply(rest).toArray());
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${object.name}.quaternion`, times, values));
  });
  if (!tracks.length) throw new Error('No operable motor assemblies to animate.');
  return new THREE.AnimationClip('ROV_All_Propellers', duration, tracks);
}
