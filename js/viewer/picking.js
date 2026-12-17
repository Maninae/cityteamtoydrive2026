// Tap picking, exactly as docs/SPEC.md 0.3.4 states:
// 1. intersect the tap ray with every anchor volume (sphere, or axis-aligned box when halfExtents is set);
// 2. take the hit nearest the camera; accept it unless the splat hit on the same ray is more than
//    PICK.OCCLUDER_MARGIN_M in front of it (an occluder);
// 3. otherwise (no anchor volume hit, or the hit was occluded) fall back to the nearest projected
//    anchor within PICK.FALLBACK_RADIUS_CSS_PX of the tap whose depth along the ray is within
//    PICK.FALLBACK_DEPTH_M of the splat hit (no splat hit means no fallback);
// 4. else toyId null.
// The branch that decided is reported as `reason`: "volume", "fallback" or "none".
import * as THREE from "three";
import { PICK } from "./constants.js";

const scratchSphere = new THREE.Sphere();
const scratchBox = new THREE.Box3();
const scratchPoint = new THREE.Vector3();

/** Distance along `ray` to the entry point of one anchor's volume, or null if the ray misses it. */
export function intersectAnchorVolume(ray, anchor) {
  const centre = scratchPoint.fromArray(anchor.position);
  let hitPoint;
  if (anchor.halfExtents) {
    const half = new THREE.Vector3().fromArray(anchor.halfExtents);
    scratchBox.set(centre.clone().sub(half), centre.clone().add(half));
    hitPoint = scratchBox.containsPoint(ray.origin) ? ray.origin.clone() : ray.intersectBox(scratchBox, new THREE.Vector3());
  } else {
    scratchSphere.set(centre, anchor.radius);
    hitPoint = scratchSphere.containsPoint(ray.origin) ? ray.origin.clone() : ray.intersectSphere(scratchSphere, new THREE.Vector3());
  }
  return hitPoint ? { distance: hitPoint.distanceTo(ray.origin), point: hitPoint } : null;
}

/** Nearest anchor volume hit along the ray: { anchor, distance, point } or null. */
export function nearestAnchorHit(ray, anchors) {
  let best = null;
  for (const anchor of anchors) {
    const hit = intersectAnchorVolume(ray, anchor);
    if (hit && (!best || hit.distance < best.distance)) best = { anchor, ...hit };
  }
  return best;
}

/** Nearest projected anchor within the fallback radius whose ray depth is close to the splat hit. */
export function projectedFallbackAnchor({ ray, anchors, camera, tapCss, canvasCssSize, splatDistance }) {
  let best = null;
  const projected = new THREE.Vector3();
  for (const anchor of anchors) {
    projected.fromArray(anchor.position).project(camera);
    if (projected.z < -1 || projected.z > 1) continue;  // behind the camera or past far plane
    const anchorCssX = ((projected.x + 1) / 2) * canvasCssSize.width;
    const anchorCssY = ((1 - projected.y) / 2) * canvasCssSize.height;
    const screenDistance = Math.hypot(anchorCssX - tapCss.x, anchorCssY - tapCss.y);
    if (screenDistance > PICK.FALLBACK_RADIUS_CSS_PX) continue;
    const depthAlongRay = new THREE.Vector3().fromArray(anchor.position).sub(ray.origin).dot(ray.direction);
    if (Math.abs(depthAlongRay - splatDistance) > PICK.FALLBACK_DEPTH_M) continue;
    if (!best || screenDistance < best.screenDistance) best = { anchor, screenDistance };
  }
  return best ? best.anchor : null;
}

/** Which branch of the rule decided a pick (the `reason` of a `toy-tap`). */
export const PICK_REASON = Object.freeze({ VOLUME: "volume", FALLBACK: "fallback", NONE: "none" });

/**
 * Pick at a tap. `splatHit` is { distance, point } from the splat raycast, or null.
 * Returns { anchor (or null), point (THREE.Vector3 or null), reason (PICK_REASON) }.
 */
export function pickAnchor({ ray, anchors, splatHit, camera, tapCss, canvasCssSize }) {
  const anchorHit = nearestAnchorHit(ray, anchors);
  if (anchorHit) {
    const occluded = splatHit && splatHit.distance < anchorHit.distance - PICK.OCCLUDER_MARGIN_M;
    if (!occluded) return { anchor: anchorHit.anchor, point: splatHit ? splatHit.point : anchorHit.point, reason: PICK_REASON.VOLUME };
  }
  if (splatHit) {
    const fallback = projectedFallbackAnchor({ ray, anchors, camera, tapCss, canvasCssSize, splatDistance: splatHit.distance });
    return { anchor: fallback, point: splatHit.point, reason: fallback ? PICK_REASON.FALLBACK : PICK_REASON.NONE };
  }
  return { anchor: null, point: null, reason: PICK_REASON.NONE };
}
