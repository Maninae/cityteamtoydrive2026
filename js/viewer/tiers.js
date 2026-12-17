// Device rules (docs/SPEC.md 0.3.4): tier choice and pixel ratio from signals Safari provides
// (viewport size, pointer type). navigator.connection is an optional extra. The frame-cost half of
// the upgrade decision lives in frame_cost_probe.js.
import { RENDER, TIERS } from "./constants.js";

/** True when the primary input is touch (phones, tablets). */
export function isTouchDevice() {
  return matchMedia("(pointer: coarse)").matches || (navigator.maxTouchPoints > 0 && !matchMedia("(pointer: fine)").matches);
}

/** Device pixel ratio to render at: capped harder on touch devices, where fill rate is the limit. */
export function chooseRenderPixelRatio() {
  const cap = isTouchDevice() ? RENDER.TOUCH_MAX_PIXEL_RATIO : RENDER.DESKTOP_MAX_PIXEL_RATIO;
  return Math.min(window.devicePixelRatio || 1, cap);
}

/** True when this device may try the second tier: no touch, a large viewport, data saver off. */
export function deviceMayUpgrade() {
  const [minWidth, minHeight] = TIERS.UPGRADE_MIN_VIEWPORT_CSS_PX;
  const largeViewport = window.innerWidth >= minWidth && window.innerHeight >= minHeight;
  const anyCoarsePointer = matchMedia("(any-pointer: coarse)").matches;
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  return !isTouchDevice() && !anyCoarsePointer && largeViewport && !saveData;
}
