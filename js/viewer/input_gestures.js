// Pointer and wheel handling that OrbitControls does not do: tap detection (TAP thresholds, CSS px from
// getBoundingClientRect), the "zoom in past the near limit" intent that opens the photo view, and
// pan / pinch / wheel inside the photo view. OrbitControls keeps orbiting and dollying in orbit mode.
import { PHOTO, TAP } from "./constants.js";

const WHEEL_INTENT_RESET_MS = 400;
const WHEEL_DELTA_LINE_PX = 16;
const WHEEL_DELTA_PAGE_PX = 400;

const wheelDeltaPx = (event) =>
  event.deltaY * (event.deltaMode === 1 ? WHEEL_DELTA_LINE_PX : event.deltaMode === 2 ? WHEEL_DELTA_PAGE_PX : 1);

/**
 * Attach gesture listeners to `canvas`. `handlers`:
 *   onInput(), onTap(clientX, clientY), isPhotoMode(), isAtNearLimit(), onZoomPastNear(),
 *   onPhotoPan(dxCss, dyCss), onPhotoZoom(factor), onPhotoGestureEnd().
 * Returns a detach function.
 */
export function attachGestures(canvas, handlers) {
  const activePointers = new Map();  // pointerId -> { startX, startY, x, y, startedAt }
  let tapCandidateId = null;
  let pinchBaseline = null;  // finger distance when the pinch became relevant
  let wheelIntent = 0;
  let lastWheelAt = 0;

  const fingerDistance = () => {
    const [first, second] = [...activePointers.values()];
    return Math.hypot(first.x - second.x, first.y - second.y);
  };

  function onPointerDown(event) {
    handlers.onInput();
    activePointers.set(event.pointerId, { startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, startedAt: event.timeStamp });
    tapCandidateId = activePointers.size === 1 ? event.pointerId : null;
    pinchBaseline = activePointers.size === 2 && (handlers.isPhotoMode() || handlers.isAtNearLimit()) ? fingerDistance() : null;
  }

  function onPointerMove(event) {
    const pointer = activePointers.get(event.pointerId);
    if (!pointer) return;
    handlers.onInput();
    const previous = { x: pointer.x, y: pointer.y };
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) > TAP.MAX_MOVE_CSS_PX) tapCandidateId = null;

    if (activePointers.size === 1 && handlers.isPhotoMode()) {
      handlers.onPhotoPan(pointer.x - previous.x, pointer.y - previous.y);
      return;
    }
    if (activePointers.size !== 2) return;
    if (handlers.isPhotoMode()) {
      const before = pinchBaseline ?? fingerDistance();
      const now = fingerDistance();
      if (before > 0) handlers.onPhotoZoom(now / before);
      pinchBaseline = now;
      return;
    }
    // Orbit mode: OrbitControls dollies; we only watch for "keep pinching outward at the near limit".
    if (!handlers.isAtNearLimit()) {
      pinchBaseline = null;
      return;
    }
    if (pinchBaseline === null) pinchBaseline = fingerDistance();
    if (pinchBaseline > 0 && fingerDistance() / pinchBaseline >= PHOTO.ENTER_PINCH_SCALE) {
      pinchBaseline = null;
      handlers.onZoomPastNear();
    }
  }

  function onPointerEnd(event) {
    const pointer = activePointers.get(event.pointerId);
    if (!pointer) return;
    activePointers.delete(event.pointerId);
    const isTap = event.type === "pointerup" && tapCandidateId === event.pointerId &&
      event.timeStamp - pointer.startedAt <= TAP.MAX_DURATION_MS &&
      Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) <= TAP.MAX_MOVE_CSS_PX;
    tapCandidateId = null;
    if (activePointers.size < 2) pinchBaseline = null;
    if (activePointers.size === 0 && handlers.isPhotoMode()) handlers.onPhotoGestureEnd();
    if (isTap) handlers.onTap(event.clientX, event.clientY);
  }

  function onWheel(event) {
    handlers.onInput();
    const delta = wheelDeltaPx(event);
    if (handlers.isPhotoMode()) {
      event.preventDefault();
      handlers.onPhotoZoom(Math.exp(-delta * PHOTO.WHEEL_ZOOM_PER_DELTA));
      return;
    }
    if (event.timeStamp - lastWheelAt > WHEEL_INTENT_RESET_MS) wheelIntent = 0;
    lastWheelAt = event.timeStamp;
    if (delta >= 0 || !handlers.isAtNearLimit()) {
      wheelIntent = 0;
      return;
    }
    wheelIntent += -delta;
    if (wheelIntent >= PHOTO.ENTER_WHEEL_DELTA) {
      wheelIntent = 0;
      handlers.onZoomPastNear();
    }
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerEnd);
  canvas.addEventListener("pointercancel", onPointerEnd);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerEnd);
    canvas.removeEventListener("pointercancel", onPointerEnd);
    canvas.removeEventListener("wheel", onWheel);
  };
}
