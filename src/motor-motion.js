import * as THREE from 'three';

const TAU = Math.PI * 2;

/** Animate only the explicitly operable moving assemblies, in parent coordinates. */
export function createMotorMotion(components, { rpm = 120, playing = true, reverse = false } = {}) {
  const motors = components.filter((component) => component.isMotor
    && component.movingAssembly?.userData.motionAvailable).map((component) => {
    const group = component.movingAssembly;
    return {
      id: component.id, label: component.label, group,
      axis: new THREE.Vector3().fromArray(group.userData.axis).normalize(),
      restQuaternion: new THREE.Quaternion().fromArray(group.userData.restQuaternion).normalize(),
      direction: group.userData.rotationDirection === -1 ? -1 : 1,
      angle: 0, playing: Boolean(playing),
    };
  });
  let speed = Math.min(600, Math.max(0, Number.isFinite(rpm) ? rpm : 120));
  let reversed = Boolean(reverse);
  const rotation = new THREE.Quaternion();

  function apply(motor) {
    rotation.setFromAxisAngle(motor.axis, motor.angle);
    motor.group.quaternion.copy(rotation).multiply(motor.restQuaternion);
  }
  motors.forEach(apply);

  return {
    motors,
    get rpm() { return speed; },
    get reverse() { return reversed; },
    setRpm(value) {
      if (Number.isFinite(value)) speed = Math.min(600, Math.max(0, value));
    },
    setReverse(value) { reversed = Boolean(value); },
    setAllPlaying(value) { motors.forEach((motor) => { motor.playing = Boolean(value); }); },
    setMotorPlaying(id, value) {
      const motor = motors.find((entry) => entry.id === id);
      if (motor) motor.playing = Boolean(value);
    },
    reset() {
      for (const motor of motors) {
        motor.playing = false;
        motor.angle = 0;
        apply(motor);
      }
    },
    step(deltaSeconds) {
      if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0 || speed === 0) return false;
      const change = TAU * speed / 60 * deltaSeconds * (reversed ? -1 : 1);
      let changed = false;
      for (const motor of motors) {
        if (!motor.playing) continue;
        motor.angle = (motor.angle + change * motor.direction) % TAU;
        apply(motor);
        changed = true;
      }
      return changed;
    },
  };
}
