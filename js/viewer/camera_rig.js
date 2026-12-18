// Camera and limits: OrbitControls configured only from scene.json, glides, idle sway, insets.
//
// Angle conventions. The contract (docs/SPEC.md 0.3) and OrbitControls agree once camera.up is +y:
// - contract azimuth = angle of the camera's horizontal offset from +z, positive toward +x
//   = OrbitControls theta = atan2(offset.x, offset.z);
// - contract polar = angle from +y (0 = straight down from above) = OrbitControls phi.
// So limits map 1:1 after degrees -> radians. tests/viewer/camera_limits.spec.js checks known poses.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CAMERA, SWAY } from "./constants.js";

const { degToRad, radToDeg, clamp } = THREE.MathUtils;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Spherical state of `camera` about `target`, in contract units (degrees, metres). */
export function readOrbitState(camera, target) {
  const offset = new THREE.Vector3().subVectors(camera.position, target);
  const distance = offset.length();
  return {
    azimuthDeg: radToDeg(Math.atan2(offset.x, offset.z)),
    polarDeg: radToDeg(Math.acos(clamp(offset.y / Math.max(distance, 1e-9), -1, 1))),
    distance,
  };
}

/** Camera position for a contract orbit state about `target`. */
export function orbitPosition(target, { azimuthDeg, polarDeg, distance }) {
  return new THREE.Vector3().setFromSphericalCoords(distance, degToRad(polarDeg), degToRad(azimuthDeg)).add(target);
}

/** Clamp a contract orbit state to the scene limits (author mode passes null limits). */
export function clampOrbitState(state, limits) {
  if (!limits) return { ...state };
  return {
    azimuthDeg: clamp(state.azimuthDeg, limits.azimuthDeg[0], limits.azimuthDeg[1]),
    polarDeg: clamp(state.polarDeg, limits.polarDeg[0], limits.polarDeg[1]),
    distance: clamp(state.distance, limits.distance[0], limits.distance[1]),
  };
}

/** Build OrbitControls with the scene's limits (or none in author mode). */
export function createOrbitControls(camera, canvas, limits, { allowPan }) {
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = CAMERA.DAMPING_FACTOR;
  controls.rotateSpeed = CAMERA.ROTATE_SPEED;
  controls.zoomSpeed = CAMERA.ZOOM_SPEED;
  controls.enablePan = allowPan;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: allowPan ? THREE.TOUCH.DOLLY_PAN : THREE.TOUCH.DOLLY_ROTATE };
  if (limits) {
    controls.minAzimuthAngle = degToRad(limits.azimuthDeg[0]);
    controls.maxAzimuthAngle = degToRad(limits.azimuthDeg[1]);
    controls.minPolarAngle = degToRad(limits.polarDeg[0]);
    controls.maxPolarAngle = degToRad(limits.polarDeg[1]);
    controls.minDistance = limits.distance[0];
    controls.maxDistance = limits.distance[1];
    tolerateDistanceNoise(controls);
  }
  return controls;
}

/**
 * A camera clamped to exactly a distance limit measures a hair past it on the next update (2.4000000000000004), and
 * OrbitControls (r180, vendored) then re-clamps, reports a change, and the on-demand loop never stops. Distances within
 * CAMERA.DISTANCE_LIMIT_SLACK of a limit are left as they are; anything further out is clamped as before.
 */
function tolerateDistanceNoise(controls) {
  if (typeof controls._clampDistance !== "function") return;
  const clampExactly = controls._clampDistance.bind(controls);
  controls._clampDistance = (distance) => {
    const slack = CAMERA.DISTANCE_LIMIT_SLACK;
    const withinNoise = distance >= controls.minDistance * (1 - slack) && distance <= controls.maxDistance * (1 + slack);
    return withinNoise ? distance : clampExactly(distance);
  };
}

/** Orbit target for an azimuth, honouring scene.targetSlide ({ axis, perDegree }) when present. */
export function slidTarget(baseTarget, targetSlide, azimuthDeg) {
  const target = new THREE.Vector3().fromArray(baseTarget);
  if (targetSlide) target.addScaledVector(new THREE.Vector3().fromArray(targetSlide.axis).normalize(), targetSlide.perDegree * azimuthDeg);
  return target;
}

/**
 * Lens shift so the orbit target lands in the centre of the canvas area not covered by page UI.
 * The on-axis point projects to NDC (-P[8], -P[9]), so setting those two entries moves it.
 */
export function applyLensShift(camera, insets, cssWidth, cssHeight) {
  camera.updateProjectionMatrix();
  if (!insets || cssWidth <= 0 || cssHeight <= 0) return;
  const centreX = (insets.left + (cssWidth - insets.right)) / 2;
  const centreY = (insets.top + (cssHeight - insets.bottom)) / 2;
  const ndcX = (centreX / cssWidth) * 2 - 1;
  const ndcY = -((centreY / cssHeight) * 2 - 1);
  camera.projectionMatrix.elements[8] = -ndcX;
  camera.projectionMatrix.elements[9] = -ndcY;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

/** A time-based glide of camera position, orientation, fov and orbit target. Call step(now) each frame. */
export function createGlide({ camera, target, toPosition, toQuaternion, toFovDeg, toTarget, durationMs, now }) {
  const fromPosition = camera.position.clone();
  const fromQuaternion = camera.quaternion.clone();
  const fromFov = camera.fov;
  const fromTarget = target.clone();
  return {
    step(time) {
      const progress = durationMs > 0 ? clamp((time - now) / durationMs, 0, 1) : 1;
      const eased = easeInOut(progress);
      camera.position.lerpVectors(fromPosition, toPosition, eased);
      if (toTarget) target.lerpVectors(fromTarget, toTarget, eased);
      if (toQuaternion) camera.quaternion.slerpQuaternions(fromQuaternion, toQuaternion, eased);
      else camera.lookAt(target);
      if (toFovDeg !== undefined) camera.fov = THREE.MathUtils.lerp(fromFov, toFovDeg, eased);
      return progress >= 1;
    },
  };
}

/**
 * Idle sway: after SWAY.IDLE_MS without input, swing azimuth gently around where the visitor left it,
 * kept inside the limits. Returns the azimuth to use at `time`, or null while not swaying.
 */
export function createIdleSway(limits, reducedMotion) {
  let lastInputAt = performance.now();
  let swayStartedAt = null;
  let swayCentreDeg = 0;
  let idleMs = SWAY.IDLE_MS;
  const enabled = !reducedMotion && Boolean(limits);

  return {
    noteInput(time = performance.now()) {
      lastInputAt = time;
      swayStartedAt = null;
    },
    /** How long input must pause before swaying (shorter in the page's scrolling preview). A running sway restarts its ease-in from wherever the camera is. */
    setIdleMs(ms) {
      idleMs = ms;
      swayStartedAt = null;
    },
    isIdleDue(time) {
      return enabled && time - lastInputAt >= idleMs;
    },
    isSwaying: () => swayStartedAt !== null,
    msUntilDue(time) {
      return enabled ? Math.max(0, idleMs - (time - lastInputAt)) : Infinity;
    },
    azimuthAt(time, currentAzimuthDeg) {
      if (!this.isIdleDue(time)) return null;
      const [minAz, maxAz] = limits.azimuthDeg;
      const amplitude = Math.min(SWAY.AMPLITUDE_DEG, (maxAz - minAz) / 2);
      if (swayStartedAt === null) {
        swayStartedAt = time;
        swayCentreDeg = clamp(currentAzimuthDeg, minAz + amplitude, maxAz - amplitude);
        this.startAzimuthDeg = currentAzimuthDeg;
      }
      const elapsedS = (time - swayStartedAt) / 1000;
      const easeIn = clamp((time - swayStartedAt) / SWAY.EASE_IN_MS, 0, 1);
      const swing = amplitude * Math.sin(elapsedS * SWAY.ANGULAR_SPEED_RAD_PER_S);
      // Blend from where the camera was to the sway path so nothing jumps.
      const pathAzimuth = swayCentreDeg + swing;
      return clamp(THREE.MathUtils.lerp(this.startAzimuthDeg, pathAzimuth, easeInOut(easeIn)), minAz, maxAz);
    },
  };
}
