// Camera behaviour behind the public methods: focusToy / clearFocus glides, orbitBy steps, idle sway,
// sliding target, and entering / leaving the photo view. Owned state: the current glide and the
// focused anchor. The coordinator calls step(time) once per frame. Author mode adds flyTo.
// The page's scrolling preview adds setPreviewTurn: an azimuth offset that follows scroll, applied as relative
// steps so it composes with sway and with wherever an earlier explore left the camera.
import * as THREE from "three";
import { VIEWER_EVENT } from "../contracts.js";
import { CAMERA, PHOTO, FLY, PREVIEW } from "./constants.js";
import { readOrbitState, orbitPosition, clampOrbitState, createGlide } from "./camera_rig.js";

// Author mode has no limits; keep polar off the poles so lookAt stays well defined.
const AUTHOR_POLAR_RANGE_DEG = [1, 179];
// An anchor this close to the target horizontally gives no useful azimuth to turn to.
const MIN_HORIZONTAL_OFFSET_M = 0.05;

/** Create the camera action set; see viewer_core.js for the arguments. */
export function createCameraActions({ camera, controls, limits, cameraSpec, photo, overlays, sway, reducedMotion, isAuthor, hub, photoViews, baseTargetAt, getAnchors, requestRender, getBaseFovDeg }) {
  let glide = null;
  let focusedAnchor = null;
  let afterPhotoExit = null;
  let previewTurnDeg = 0;
  const glideMs = reducedMotion ? 0 : CAMERA.GLIDE_MS;

  const clampState = (orbitState) => {
    const clamped = clampOrbitState(orbitState, limits);
    if (!limits) clamped.polarDeg = THREE.MathUtils.clamp(clamped.polarDeg, ...AUTHOR_POLAR_RANGE_DEG);
    return clamped;
  };

  function startGlide(toPosition, toTarget, durationMs = glideMs) {
    controls.enabled = false;
    glide = createGlide({ camera, target: controls.target, toPosition, toTarget, durationMs, now: performance.now() });
    requestRender();
  }

  function syncControls() {
    camera.lookAt(controls.target);
    controls.update();
  }

  function isAtNearLimit() {
    if (!limits || !photoViews.length) return false;
    return readOrbitState(camera, controls.target).distance <= limits.distance[0] * (1 + PHOTO.NEAR_LIMIT_TOLERANCE);
  }

  /** Photo view whose pose direction (seen from the target) is closest to the camera's. */
  function nearestPhotoView() {
    const cameraDirection = camera.position.clone().sub(controls.target).normalize();
    let best = null;
    for (const photoView of photoViews) {
      const poseDirection = new THREE.Vector3().fromArray(photoView.pose.position).sub(controls.target).normalize();
      const alignment = poseDirection.dot(cameraDirection);
      if (!best || alignment > best.alignment) best = { photoView, alignment };
    }
    return best?.photoView ?? null;
  }

  async function enterPhotoView(id) {
    const photoView = photoViews.find((candidate) => candidate.id === id);
    if (!photoView || photo.isActive() || isAuthor) return false;
    glide = null;
    controls.enabled = false;
    const entered = await photo.enter(photoView, { position: camera.position.clone() }, controls.target);
    if (!entered) {
      controls.enabled = true;
      return false;
    }
    hub.emit(VIEWER_EVENT.PHOTO_VIEW, { id: photoView.id });
    return true;
  }

  function exitPhotoView(then) {
    const started = photo.exit(controls.target, getBaseFovDeg(), () => {
      controls.enabled = true;
      syncControls();
      hub.emit(VIEWER_EVENT.PHOTO_VIEW, { id: null });
      const next = afterPhotoExit;
      afterPhotoExit = null;
      next?.();
    });
    if (started && typeof then === "function") afterPhotoExit = then;
    return started;
  }

  function focusToy(toyId) {
    const toyAnchors = getAnchors().filter((anchor) => anchor.toyId === toyId);
    if (!toyAnchors.length) return false;
    if (photo.isActive()) {
      exitPhotoView(() => focusToy(toyId));
      return true;
    }
    const anchor = toyAnchors.reduce((best, candidate) =>
      new THREE.Vector3().fromArray(candidate.position).distanceTo(camera.position) <
      new THREE.Vector3().fromArray(best.position).distanceTo(camera.position) ? candidate : best);
    const current = readOrbitState(camera, controls.target);
    const baseTarget = baseTargetAt(current.azimuthDeg);
    const anchorPosition = new THREE.Vector3().fromArray(anchor.position);
    const shift = anchorPosition.clone().sub(baseTarget).multiplyScalar(CAMERA.FOCUS_TARGET_BLEND).clampLength(0, CAMERA.FOCUS_TARGET_MAX_SHIFT_M);
    const focusTarget = baseTarget.clone().add(shift);
    const horizontal = new THREE.Vector2(anchorPosition.x - baseTarget.x, anchorPosition.z - baseTarget.z);
    const azimuthDeg = horizontal.length() > MIN_HORIZONTAL_OFFSET_M ? THREE.MathUtils.radToDeg(Math.atan2(horizontal.x, horizontal.y)) : current.azimuthDeg;
    const distance = limits ? THREE.MathUtils.lerp(limits.distance[1], limits.distance[0], CAMERA.FOCUS_DISTANCE_FRACTION) : current.distance;
    const goal = clampState({ azimuthDeg, polarDeg: current.polarDeg, distance });
    focusedAnchor = anchor;
    overlays.highlight(anchor);
    sway.noteInput();
    startGlide(orbitPosition(focusTarget, goal), focusTarget);
    return true;
  }

  function clearFocus() {
    if (!focusedAnchor) {
      overlays.highlight(null);
      return;
    }
    focusedAnchor = null;
    overlays.highlight(null);
    if (photo.isActive()) return;
    const current = readOrbitState(camera, controls.target);
    const baseTarget = baseTargetAt(current.azimuthDeg);
    startGlide(orbitPosition(baseTarget, clampState(current)), baseTarget);
  }

  function orbitBy({ azimuthDeg = 0, polarDeg = 0, zoom = 0 }) {
    sway.noteInput();
    if (photo.isActive()) {
      if (zoom && photo.zoomBy(1 / CAMERA.ZOOM_STEP_RATIO ** zoom) === "exit") exitPhotoView();
      else photo.settleZoom();
      return;
    }
    if (zoom > 0 && isAtNearLimit()) {
      const nearest = nearestPhotoView();
      if (nearest) {
        enterPhotoView(nearest.id);
        return;
      }
    }
    glide = null;
    controls.enabled = true;
    const current = readOrbitState(camera, controls.target);
    const goal = clampState({
      azimuthDeg: current.azimuthDeg + azimuthDeg,
      polarDeg: current.polarDeg + polarDeg,
      distance: current.distance * CAMERA.ZOOM_STEP_RATIO ** zoom,
    });
    camera.position.copy(orbitPosition(controls.target, goal));
    syncControls();
    requestRender();
  }

  /** Author mode: glide the free camera to look at `target` from `distance`, keeping the view direction. */
  function flyTo({ target, distance } = {}) {
    if (!isAuthor || !Array.isArray(target) || target.length !== 3 || !target.every(Number.isFinite)) return false;
    const toTarget = new THREE.Vector3().fromArray(target);
    const direction = camera.position.clone().sub(controls.target).normalize();
    const toDistance = Number.isFinite(distance) && distance > 0 ? distance : camera.position.distanceTo(controls.target);
    startGlide(toTarget.clone().addScaledVector(direction, toDistance), toTarget, reducedMotion ? 0 : FLY.DURATION_MS);
    return true;
  }

  /**
   * Preview turn: `amount` in [-1, 1] maps to an azimuth offset of amount x PREVIEW.TURN_DEG from where the camera
   * rests; each call turns by the change since the last. Ignored (returns false) in author mode and under reduced
   * motion; while a glide, the photo view or a focused toy holds the camera, the offset is noted but not applied.
   */
  function setPreviewTurn(amount) {
    if (isAuthor || reducedMotion || !limits || !Number.isFinite(amount)) return false;
    const goalDeg = THREE.MathUtils.clamp(amount, -1, 1) * PREVIEW.TURN_DEG;
    const deltaDeg = goalDeg - previewTurnDeg;
    previewTurnDeg = goalDeg;
    if (!deltaDeg || glide || focusedAnchor || photo.isActive()) return true;
    sway.noteInput();
    const current = readOrbitState(camera, controls.target);
    const goal = clampState({ ...current, azimuthDeg: current.azimuthDeg + deltaDeg });
    controls.target.copy(baseTargetAt(goal.azimuthDeg));
    camera.position.copy(orbitPosition(controls.target, goal));
    syncControls();
    requestRender();
    return true;
  }

  /** Drop the focused anchor without moving the camera (its anchor set was replaced). */
  function forgetFocus() {
    focusedAnchor = null;
    overlays.highlight(null);
  }

  /** Advance one frame; returns true while anything is moving. */
  function step(time) {
    if (photo.isActive()) return photo.step(time);
    if (glide) {
      if (glide.step(time)) {
        glide = null;
        controls.enabled = true;
        syncControls();
      }
      return true;
    }
    if (!focusedAnchor && controls.enabled) {
      const current = readOrbitState(camera, controls.target);
      const swayAzimuth = sway.azimuthAt(time, current.azimuthDeg);
      if (swayAzimuth !== null) {
        controls.target.copy(baseTargetAt(swayAzimuth));
        camera.position.copy(orbitPosition(controls.target, { ...current, azimuthDeg: swayAzimuth }));
        syncControls();
        return true;
      }
      if (cameraSpec && !isAuthor) controls.target.copy(baseTargetAt(current.azimuthDeg));
    }
    return controls.update();
  }

  return {
    step,
    focusToy,
    clearFocus,
    orbitBy,
    isAtNearLimit,
    enterPhotoView,
    exitPhotoView: () => exitPhotoView(),
    enterNearestPhotoView() {
      const nearest = nearestPhotoView();
      if (nearest) enterPhotoView(nearest.id);
    },
    flyTo,
    forgetFocus,
    setPreviewTurn,
    setSwayIdleMs: (ms) => sway.setIdleMs(ms),
    isSwaying: () => sway.isSwaying(),
    noteInput: () => sway.noteInput(),
    msUntilSway: (time) => (focusedAnchor || photo.isActive() || glide ? Infinity : sway.msUntilDue(time)),
    focusedAnchor: () => focusedAnchor,
  };
}
