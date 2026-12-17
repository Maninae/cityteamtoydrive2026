// Start framing for tall viewports (visitor mode). scene.json's fovDeg is a vertical field of view, so a
// portrait phone sees a narrow horizontal slice and the start view shows only the middle of the pile.
// We fit the scene `bounds` across the uncovered canvas width at the start view:
// 1. first move the start distance out, never past the far distance limit;
// 2. if that is not enough, widen the vertical field of view (capped at FRAMING.MAX_FOV_DEG).
// Wide viewports are left exactly as scene.json says (distance and fov only ever grow).
//
// "Horizontal extent" here is the bounds box's half-width across the view direction (its corners
// projected onto the camera's right axis), measured at the orbit target's depth. A true perspective
// projection of the box corners is unusable: the box's near top corners sit almost beside the camera.
import * as THREE from "three";
import { FRAMING } from "./constants.js";
import { orbitPosition, slidTarget } from "./camera_rig.js";

const { degToRad, radToDeg, clamp } = THREE.MathUtils;
const BISECTION_STEPS = 24;

/** Half-width of the bounds box across the view direction from `cameraPosition` toward `target`. */
export function boundsHalfWidthAcrossView(bounds, target, cameraPosition) {
  const forward = new THREE.Vector3().subVectors(target, cameraPosition).normalize();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  let halfWidth = 0;
  for (const x of [bounds.min[0], bounds.max[0]]) {
    for (const y of [bounds.min[1], bounds.max[1]]) {
      for (const z of [bounds.min[2], bounds.max[2]]) {
        halfWidth = Math.max(halfWidth, Math.abs(right.dot(new THREE.Vector3(x - target.x, y - target.y, z - target.z))));
      }
    }
  }
  return halfWidth;
}

/** Visible fraction of the canvas width left uncovered by page insets (1 = whole width). */
export function uncoveredWidthFraction(insets, cssWidth) {
  if (!insets || cssWidth <= 0) return 1;
  return clamp((cssWidth - (insets.left || 0) - (insets.right || 0)) / cssWidth, 0.05, 1);
}

/**
 * Start distance and vertical fov that fit the bounds across the uncovered width.
 *
 * Args:
 *   target: THREE.Vector3 orbit target at the start azimuth.
 *   start: scene.json camera.start ({ azimuthDeg, polarDeg, distance }).
 *   fovDeg: scene.json camera.fovDeg (the minimum; never narrowed).
 *   maxDistance: far distance limit.
 *   aspect: canvas width / height. widthFraction: uncoveredWidthFraction().
 * Returns { distance, fovDeg }. Without `bounds` returns the scene's own values.
 */
export function computeStartFraming({ bounds, target, start, fovDeg, maxDistance, aspect, widthFraction = 1 }) {
  if (!bounds || !Array.isArray(bounds.min) || !Array.isArray(bounds.max)) return { distance: start.distance, fovDeg };
  // tan(vertical half fov) needed to fit at distance d: halfWidth(d) / d / (aspect * fill).
  const neededTan = (distance) => {
    const position = orbitPosition(target, { ...start, distance });
    return boundsHalfWidthAcrossView(bounds, target, position) / distance / (aspect * widthFraction * FRAMING.FILL_FRACTION);
  };
  const sceneTan = Math.tan(degToRad(fovDeg) / 2);
  if (neededTan(start.distance) <= sceneTan) return { distance: start.distance, fovDeg };
  const farthest = Math.max(start.distance, maxDistance);
  if (neededTan(farthest) <= sceneTan) {
    let [fits, tooClose] = [farthest, start.distance];
    for (let step = 0; step < BISECTION_STEPS; step++) {
      const middle = (fits + tooClose) / 2;
      if (neededTan(middle) <= sceneTan) fits = middle;
      else tooClose = middle;
    }
    return { distance: fits, fovDeg };
  }
  const widenedFov = Math.min(FRAMING.MAX_FOV_DEG, radToDeg(2 * Math.atan(neededTan(farthest))));
  return { distance: farthest, fovDeg: Math.max(fovDeg, widenedFov) };
}

/**
 * Start framing for a scene.json description (as loaded) on a canvas of `aspect`; the one entry point
 * the viewer uses, exported so tools that simulate the visitor camera (the pick check) match it.
 * Returns { distance, fovDeg, target } with `target` a THREE.Vector3 at the start azimuth.
 */
export function startFramingForScene(sceneDescription, aspect, widthFraction = 1) {
  const { camera: cameraSpec } = sceneDescription;
  const target = slidTarget(sceneDescription.target, sceneDescription.targetSlide, cameraSpec.start.azimuthDeg);
  const framing = computeStartFraming({
    bounds: sceneDescription.bounds, target, start: cameraSpec.start, fovDeg: cameraSpec.fovDeg,
    maxDistance: cameraSpec.distance[1], aspect, widthFraction,
  });
  return { ...framing, target };
}
