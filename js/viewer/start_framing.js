// Start framing (visitor mode). Two fits share this file:
// - Before the first tier is decoded (and for tools that only have scene.json): the bounds fit below.
// - Once the first tier is decoded: computePileFraming, which fits the pile's own splats in both directions
//   and centres them (see "Fitting the pile itself" further down). This is what visitors see.
//
// Bounds fit, for tall viewports. scene.json's fovDeg is a vertical field of view, so a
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
const PILE_BISECTION_STEPS = 14;   // (far - near) / 2^14 is well under a millimetre
const SAMPLE_STRIDE = 4;   // samplePileCentres: x, y, z, radius per splat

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
 * With `pilePoints` (samplePileCentres, known once the first tier is decoded) the view is fitted to the
 * pile itself (computePileFraming); without them, to the scene bounds across the width as before.
 * Returns { distance, fovDeg, target } with `target` a THREE.Vector3 at the start azimuth.
 */
export function startFramingForScene(sceneDescription, aspect, widthFraction = 1, pilePoints = null) {
  const { camera: cameraSpec } = sceneDescription;
  const target = slidTarget(sceneDescription.target, sceneDescription.targetSlide, cameraSpec.start.azimuthDeg);
  if (pilePoints) {
    return computePileFraming({
      points: pilePoints, target, start: cameraSpec.start, fovDeg: cameraSpec.fovDeg,
      distanceRange: cameraSpec.distance, aspect, widthFraction,
    });
  }
  const framing = computeStartFraming({
    bounds: sceneDescription.bounds, target, start: cameraSpec.start, fovDeg: cameraSpec.fovDeg,
    maxDistance: cameraSpec.distance[1], aspect, widthFraction,
  });
  return { ...framing, target };
}

// ---------- Fitting the pile itself ----------
// The bounds box is a loose crop (it reaches below the floor and past the start camera), so once the first
// tier is decoded we fit the start view to a strided sample of the splat centres instead: the robust
// (percentile) screen extent of the visible splats, centred by sliding the orbit target in the view plane,
// then the nearest distance (never closer than scene.json's start) at which it fits, then a wider fov.

/**
 * Up to FRAMING.SAMPLE_COUNT splat centres, strided over the mesh, skipping faint splats.
 * `mesh` is a decoded Spark SplatMesh (anything with packedSplats/extSplats.getSplat(i) and numSplats).
 * Returns a Float32Array of x,y,z,radius quadruples (radius: FRAMING.SAMPLE_RADIUS_SIGMAS of the splat's largest scale,
 * capped at FRAMING.SAMPLE_MAX_RADIUS_M, because a splat is drawn wider than its centre), or null when the mesh cannot
 * be read (framing then keeps the bounds fit).
 */
export function samplePileCentres(mesh) {
  const source = mesh?.packedSplats || mesh?.extSplats || mesh?.splats;
  const count = source?.numSplats || mesh?.numSplats || 0;
  if (typeof source?.getSplat !== "function" || !count) return null;
  const stride = Math.max(1, Math.floor(count / FRAMING.SAMPLE_COUNT));
  const coordinates = [];
  try {
    for (let index = 0; index < count; index += stride) {
      const { center, scales, opacity } = source.getSplat(index);
      if (opacity < FRAMING.SAMPLE_MIN_OPACITY) continue;
      const radius = Math.min(FRAMING.SAMPLE_MAX_RADIUS_M, FRAMING.SAMPLE_RADIUS_SIGMAS * Math.max(scales.x, scales.y, scales.z));
      coordinates.push(center.x, center.y, center.z, radius);
    }
  } catch (readError) {
    console.warn("viewer: could not sample the splat for framing; using the scene bounds", readError);
    return null;
  }
  return coordinates.length >= SAMPLE_STRIDE * FRAMING.SAMPLE_MIN_POINTS ? new Float32Array(coordinates) : null;
}

/** The value at `fraction` of a sorted copy of `values`. */
function percentile(sortedValues, fraction) {
  return sortedValues[Math.min(sortedValues.length - 1, Math.max(0, Math.round(fraction * (sortedValues.length - 1))))];
}

/**
 * Screen extent of `points` (samplePileCentres) seen from `position` looking at `target`, in tangent units
 * (x right, y up), each splat counted with its radius: { left, right, bottom, top, basis: { right, up } }.
 * Points behind the near plane are left out.
 */
export function pileViewExtent(points, target, position) {
  const forward = new THREE.Vector3().subVectors(target, position).normalize();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward);
  const [lefts, rights, bottoms, tops] = [[], [], [], []];
  const offset = new THREE.Vector3();
  for (let index = 0; index < points.length; index += SAMPLE_STRIDE) {
    offset.set(points[index] - position.x, points[index + 1] - position.y, points[index + 2] - position.z);
    const depth = offset.dot(forward);
    if (depth < FRAMING.SAMPLE_MIN_DEPTH_M) continue;
    const [x, y, spread] = [offset.dot(right) / depth, offset.dot(up) / depth, points[index + 3] / depth];
    lefts.push(x - spread);
    rights.push(x + spread);
    bottoms.push(y - spread);
    tops.push(y + spread);
  }
  if (!lefts.length) return null;
  for (const values of [lefts, rights, bottoms, tops]) values.sort((a, b) => a - b);
  const [low, high] = [FRAMING.SAMPLE_PERCENTILE, 1 - FRAMING.SAMPLE_PERCENTILE];
  return { left: percentile(lefts, low), right: percentile(rights, high), bottom: percentile(bottoms, low), top: percentile(tops, high), basis: { right, up } };
}

/**
 * Start target, distance and vertical fov that show the whole sampled pile, centred.
 *
 * Args:
 *   points: samplePileCentres() output. target: THREE.Vector3 scene target at the start azimuth.
 *   start: scene.json camera.start. fovDeg: scene.json camera.fovDeg (the minimum; never narrowed).
 *   distanceRange: scene.json camera.distance [near, far]. aspect: canvas width / height.
 *   widthFraction: uncoveredWidthFraction().
 * Returns { distance, fovDeg, target } (target slid at most FRAMING.MAX_TARGET_SHIFT_M from the scene's).
 */
export function computePileFraming({ points, target, start, fovDeg, distanceRange, aspect, widthFraction = 1 }) {
  const fitAt = (distance) => {
    const centre = target.clone();
    let extent = null;
    for (let pass = 0; pass <= FRAMING.CENTRE_PASSES; pass++) {
      extent = pileViewExtent(points, centre, orbitPosition(centre, { ...start, distance }));
      if (!extent || pass === FRAMING.CENTRE_PASSES) break;
      // Slide target and camera together in the view plane by the extent's off-centre amount at the target's depth.
      centre.addScaledVector(extent.basis.right, ((extent.left + extent.right) / 2) * distance);
      centre.addScaledVector(extent.basis.up, ((extent.bottom + extent.top) / 2) * distance);
      const shift = centre.clone().sub(target);
      if (shift.length() > FRAMING.MAX_TARGET_SHIFT_M) centre.copy(target).add(shift.setLength(FRAMING.MAX_TARGET_SHIFT_M));
    }
    if (!extent) return { centre, neededTan: Infinity };
    // Off-centre leftovers count on the wider side, so nothing is cut.
    const halfX = Math.max(-extent.left, extent.right);
    const halfY = Math.max(-extent.bottom, extent.top);
    return { centre, neededTan: Math.max(halfY, halfX / (aspect * widthFraction)) / FRAMING.PILE_FILL_FRACTION };
  };
  const sceneTan = Math.tan(degToRad(fovDeg) / 2);
  const nearest = Math.max(start.distance, distanceRange[0]);
  const farthest = Math.max(nearest, distanceRange[1]);
  const atNearest = fitAt(nearest);
  if (atNearest.neededTan <= sceneTan) return { distance: nearest, fovDeg, target: atNearest.centre };
  const atFarthest = fitAt(farthest);
  if (atFarthest.neededTan <= sceneTan) {
    let [fits, tooClose] = [farthest, nearest];
    for (let step = 0; step < PILE_BISECTION_STEPS; step++) {
      const middle = (fits + tooClose) / 2;
      if (fitAt(middle).neededTan <= sceneTan) fits = middle;
      else tooClose = middle;
    }
    return { distance: fits, fovDeg, target: fitAt(fits).centre };
  }
  if (!Number.isFinite(atFarthest.neededTan)) return { distance: start.distance, fovDeg, target };
  const widenedFov = Math.min(FRAMING.MAX_FOV_DEG, radToDeg(2 * Math.atan(atFarthest.neededTan)));
  return { distance: farthest, fovDeg: Math.max(fovDeg, widenedFov), target: atFarthest.centre };
}
