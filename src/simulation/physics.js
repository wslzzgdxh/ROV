import { Vector3, Quaternion } from 'three';

export const ENVIRONMENTS = {
  tank: { label: '实验水箱', width: 12, depth: 6, length: 16 },
  ocean: { label: '有界水下世界', width: 40, depth: 18, length: 48 },
  openSea: { label: '开放海域 · 水深 10 m', width: Infinity, depth: 10, length: Infinity, seabedClearance: .16 },
};
export function makeThruster(id, position, direction, maxForce = 35) {
  const axis = new Vector3(...direction).normalize();
  const torque = new Vector3(...position).cross(axis);
  return { id, position, axis, maxForce, column: [...axis.toArray(), ...torque.toArray()] };
}
// Positive motor output ejects water along the outlet axis. The vehicle feels
// the opposite reaction force; allocation columns always describe vehicle force.
export function makeOutletThruster(id, position, outletDirection, maxForce = 35) {
  const outletAxis = new Vector3(...outletDirection).normalize();
  return { ...makeThruster(id, position, outletAxis.clone().negate().toArray(), maxForce), outletAxis };
}
export function matrixRank(motors) {
  const a = Array.from({ length: 6 }, (_, i) => motors.map(m => m.column[i]));
  let rank = 0;
  for (let col = 0; col < motors.length && rank < 6; col++) {
    let pivot = rank;
    for (let row = rank + 1; row < 6; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    if (Math.abs(a[pivot][col]) < 1e-7) continue;
    [a[pivot], a[rank]] = [a[rank], a[pivot]];
    const value = a[rank][col];
    for (let j = col; j < motors.length; j++) a[rank][j] /= value;
    for (let row = rank + 1; row < 6; row++) {
      const factor = a[row][col];
      for (let j = col; j < motors.length; j++) a[row][j] -= factor * a[rank][j];
    }
    rank++;
  }
  return rank;
}
// Bounded coordinate descent: solve force/torque together, respecting each actuator limit.
export function allocate(motors, target, enabled = motors.map(() => true)) {
  const forces = motors.map(() => 0), residual = [...target];
  for (let pass = 0; pass < 100; pass++) for (let i = 0; i < motors.length; i++) {
    if (!enabled[i]) continue;
    const m = motors[i], c = m.column;
    const delta = c.reduce((sum, v, j) => sum + v * residual[j], 0) / (c.reduce((sum, v) => sum + v * v, 0) + 0.002);
    const next = Math.max(-m.maxForce, Math.min(m.maxForce, forces[i] + delta));
    for (let j = 0; j < 6; j++) residual[j] -= c[j] * (next - forces[i]);
    forces[i] = next;
  }
  return { forces, residual };
}
export class Simulation {
  constructor(motors) {
    this.motors = motors;
    this.enabled = motors.map(() => true);
    this.environment = ENVIRONMENTS.tank;
    this.current = new Vector3();
    this.mass = 18; this.inertia = new Vector3(2, 3, 2);
    this.radius = 0.65;
    this.reset();
  }
  reset() {
    this.position = new Vector3(0, -this.environment.depth / 2, 0);
    this.orientation = new Quaternion(); this.velocity = new Vector3(); this.angular = new Vector3();
    this.forces = this.motors.map(() => 0); this.residual = Array(6).fill(0); this.contact = false;
  }
  step(dt, input = {}, { emergency = false, manual = false, obstacles = [] } = {}) {
    const inverse = this.orientation.clone().invert();
    const localVelocity = this.velocity.clone().applyQuaternion(inverse);
    const boost = input.boost ? 1.8 : 1;
    const desired = new Vector3(input.x || 0, input.y || 0, input.z || 0).clampLength(0, 1).multiplyScalar(boost);
    const force = manual ? desired.multiplyScalar(65) : desired.sub(localVelocity).multiplyScalar(45);
    const rates = new Vector3(input.pitch || 0, input.yaw || 0, input.roll || 0).multiplyScalar(0.65);
    const torque = manual ? rates.multiplyScalar(12) : rates.sub(this.angular).multiplyScalar(14);
    // Roll/pitch restoring torque from buoyancy center 2 cm above mass center; neutral buoyancy.
    const up = new Vector3(0, 1, 0).applyQuaternion(inverse);
    const restoring = new Vector3(0, 0.02, 0).cross(up.multiplyScalar(this.mass * 9.81));
    const solution = allocate(this.motors, [...force.toArray(), ...torque.toArray()], this.enabled);
    this.residual = solution.residual;
    const wrench = Array(6).fill(0);
    this.motors.forEach((m, i) => {
      const target = emergency || !this.enabled[i] ? 0 : solution.forces[i];
      this.forces[i] = emergency || !this.enabled[i] ? 0 : this.forces[i] + (target - this.forces[i]) * (1 - Math.exp(-dt / 0.16));
      m.column.forEach((v, j) => wrench[j] += v * this.forces[i]);
    });
    const relative = this.velocity.clone().sub(this.current).applyQuaternion(inverse);
    const drag = relative.clone().multiplyScalar(-12).add(new Vector3(...relative.toArray().map(v => -16 * v * Math.abs(v))));
    const acceleration = new Vector3(...wrench.slice(0, 3)).add(drag).applyQuaternion(this.orientation).divideScalar(this.mass);
    this.velocity.addScaledVector(acceleration, dt); this.position.addScaledVector(this.velocity, dt);
    const angularTorque = new Vector3(...wrench.slice(3)).add(restoring).addScaledVector(this.angular, -5);
    // Euler rigid-body equation includes omega cross I*omega.
    angularTorque.sub(this.angular.clone().cross(this.angular.clone().multiply(this.inertia)));
    this.angular.addScaledVector(angularTorque.divide(this.inertia), dt);
    const angle = this.angular.length() * dt;
    if (angle) this.orientation.multiply(new Quaternion().setFromAxisAngle(this.angular.clone().normalize(), angle)).normalize();
    this.contact = false;
    const e = this.environment, r = this.radius;
    const lower = [-e.width / 2 + r, -e.depth + r + (e.seabedClearance || 0), -e.length / 2 + r], upper = [e.width / 2 - r, -r, e.length / 2 - r];
    ['x', 'y', 'z'].forEach((key, i) => {
      const clamped = Math.max(lower[i], Math.min(upper[i], this.position[key]));
      if (clamped !== this.position[key]) { this.position[key] = clamped; this.velocity[key] = 0; this.contact = true; }
    });
    for (const obstacle of obstacles) {
      const offset = this.position.clone().sub(obstacle.center), distance = offset.length(), limit = r + obstacle.radius;
      if (distance >= limit) continue;
      const normal = distance > 1e-6 ? offset.divideScalar(distance) : new Vector3(0, 1, 0);
      this.position.copy(obstacle.center).addScaledVector(normal, limit);
      const approaching = this.velocity.dot(normal);
      if (approaching < 0) this.velocity.addScaledVector(normal, -approaching);
      this.contact = true;
    }
  }
}
