// Viewer coordinator: owns all state (renderer, camera, controls, splat, overlays, photo view) and the
// on-demand render loop; helpers in sibling modules are stateless or own one concern each.
// Load order: scene.json -> anchors.json -> first tier bytes -> decode -> first frame -> resolve;
// then the optional panels and ground (panel_layer.js, ground_layer.js, not awaited) and, on a capable device, the tier upgrade and its check
// (tier_upgrade.js). Context loss: context_loss.js.
import * as THREE from "three";
import { VIEWER_EVENT, FAIL_REASON, VIEWER_MODE } from "../contracts.js";
import { RENDER, CAMERA } from "./constants.js";
import { loadSceneDescription, loadAnchors, fetchSplatBytes, checkAnchorsFile } from "./scene_loading.js";
import { createOrbitControls, orbitPosition, readOrbitState, applyLensShift, createIdleSway, slidTarget } from "./camera_rig.js";
import { createSplatLayer } from "./splat_layer.js";
import { createPanelLayer } from "./panel_layer.js";
import { createGroundLayer } from "./ground_layer.js";
import { createOverlays } from "./overlays.js";
import { createPhotoView } from "./photo_view.js";
import { attachGestures } from "./input_gestures.js";
import { chooseRenderPixelRatio } from "./tiers.js";
import { createTierUpgrade } from "./tier_upgrade.js";
import { attachContextLossHandling, createTierAnnouncer } from "./context_loss.js";
import { createCameraActions } from "./camera_actions.js";
import { createTapHandler } from "./tap_handler.js";
import { startFramingForScene, uncoveredWidthFraction, samplePileCentres } from "./start_framing.js";
import { attachPublicMethods } from "./public_handle.js";
import { createPageControls, isViewerSeen } from "./page_controls.js";

/** Start the viewer once support checks passed. Resolves with the handle (never rejects). */
export async function startViewer({ canvas, gl, sceneUrl, anchorsUrl, mode, hub, debug, makeInertHandle }) {
  const isAuthor = mode === VIEWER_MODE.AUTHOR;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const abortController = new AbortController();
  const disposers = [];
  const state = { destroyed: false, contextLost: false, tierName: null, insets: null, frameRequested: false, tierCheckOwnsLoop: false, tierUpgradeArmed: false, rafId: 0, swayTimer: 0, framesDrawn: 0, baseFovDeg: 50, startUntouched: !isAuthor, selectedAnchorIndex: null,
    paused: false, interactive: true, pilePoints: null, framingTargetShift: new THREE.Vector3() };
  const previousTouchAction = canvas.style.touchAction;
  canvas.style.touchAction = "none";

  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: false });
  renderer.setPixelRatio(chooseRenderPixelRatio());
  renderer.setClearColor(RENDER.CLEAR_COLOR, 1);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, CAMERA.NEAR_M, CAMERA.FAR_M);
  const canvasCssSize = () => {
    const rect = canvas.getBoundingClientRect();
    return { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
  };

  function requestRender() {
    if (state.destroyed || state.contextLost || state.paused || state.frameRequested || state.tierCheckOwnsLoop) return;
    state.frameRequested = true;
    state.rafId = requestAnimationFrame(drawFrame);
  }

  /** The tier check takes the loop (any queued on-demand frame is dropped, it draws every frame) or gives it back. */
  function setCheckOwnsLoop(owned) {
    state.tierCheckOwnsLoop = owned;
    if (!owned) return requestRender();
    cancelAnimationFrame(state.rafId);
    state.frameRequested = false;
  }

  // three rebuilds its background on a context restore with a black clear colour; put ours back (three's own restore
  // listener was added first, in the renderer's constructor, so this one runs after it).
  const reapplyClearColor = () => renderer.setClearColor(RENDER.CLEAR_COLOR, 1);
  canvas.addEventListener("webglcontextrestored", reapplyClearColor);
  disposers.push(() => canvas.removeEventListener("webglcontextrestored", reapplyClearColor));

  const handle = makeInertHandle(hub, destroy);
  const fail = (reason, detail, fatal) => hub.emit(VIEWER_EVENT.FAIL, { reason, detail, fatal });

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    abortController.abort();
    cancelAnimationFrame(state.rafId);
    clearTimeout(state.swayTimer);
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch (disposeError) {
        console.warn("viewer: dispose step failed", disposeError);
      }
    }
    renderer.dispose();
    canvas.style.touchAction = previousTouchAction;
    canvas.style.pointerEvents = "";
  }

  // 1. Scene description and anchors.
  let sceneDescription;
  let anchors = [];
  try {
    sceneDescription = await loadSceneDescription(sceneUrl, abortController.signal);
    const anchorResult = await loadAnchors(anchorsUrl, sceneDescription.frameVersion, abortController.signal);
    anchors = anchorResult.anchors;
    if (anchorResult.problem) fail(anchorResult.problem.reason, anchorResult.problem.detail, false);
  } catch (loadError) {
    if (!state.destroyed) {
      fail(loadError.reason || FAIL_REASON.LOAD_ERROR, loadError.detail || String(loadError), true);
      destroy();
    }
    return handle;
  }

  const cameraSpec = sceneDescription.camera;
  const limits = isAuthor ? null : { azimuthDeg: cameraSpec.azimuthDeg, polarDeg: cameraSpec.polarDeg, distance: cameraSpec.distance };
  // The pile fit may slide the orbit target to the pile's visual centre; every base target carries that shift.
  const baseTargetAt = (azimuthDeg) => slidTarget(sceneDescription.target, sceneDescription.targetSlide, azimuthDeg).add(state.framingTargetShift);
  camera.fov = cameraSpec.fovDeg;
  state.baseFovDeg = cameraSpec.fovDeg;
  const controls = createOrbitControls(camera, canvas, limits, { allowPan: isAuthor });
  controls.target.copy(baseTargetAt(cameraSpec.start.azimuthDeg));
  camera.position.copy(orbitPosition(controls.target, cameraSpec.start));
  camera.lookAt(controls.target);
  controls.update();
  disposers.push(() => controls.dispose());

  const splats = createSplatLayer({ scene, renderer, onDirty: requestRender });
  disposers.push(() => splats.dispose());
  const panels = createPanelLayer({ scene, renderer, requestRender });
  disposers.push(() => panels.dispose());
  // Ground (optional floor around the pile, ground_layer.js): loaded after the first tier is drawn, never fails the viewer.
  const ground = createGroundLayer({ scene, renderer, requestRender });
  disposers.push(() => ground.dispose());
  const overlays = createOverlays(scene, requestRender);
  overlays.setAnchors(anchors);
  overlays.setVolumesVisible(isAuthor);
  disposers.push(() => overlays.dispose());
  const photo = createPhotoView({ camera, scene, getCanvasCssSize: canvasCssSize, requestRender, reducedMotion });
  disposers.push(() => photo.dispose());
  const sway = createIdleSway(limits, reducedMotion || isAuthor);

  const actions = createCameraActions({
    camera, controls, limits, cameraSpec, photo, overlays, sway, reducedMotion, isAuthor, hub,
    photoViews: sceneDescription.photoViews, baseTargetAt, getAnchors: () => anchors, requestRender,
    getBaseFovDeg: () => state.baseFovDeg,
  });

  // Start framing (visitor mode): on tall viewports move the start distance out and, if needed, widen
  // the fov so the scene bounds fit across the uncovered width (start_framing.js). The fov follows every
  // resize; the camera itself is only re-placed while the visitor has not moved it yet.
  const markTouched = () => {
    state.startUntouched = false;
  };
  function applyStartFraming() {
    if (isAuthor) return;
    const { width, height } = canvasCssSize();
    const framing = startFramingForScene(sceneDescription, width / height, uncoveredWidthFraction(state.insets, width), state.pilePoints);
    state.baseFovDeg = framing.fovDeg;
    if (!photo.isActive()) camera.fov = framing.fovDeg;
    if (state.startUntouched && !photo.isActive()) {
      const unshifted = slidTarget(sceneDescription.target, sceneDescription.targetSlide, cameraSpec.start.azimuthDeg);
      state.framingTargetShift.subVectors(framing.target, unshifted);
      // The refit keeps the current azimuth: a preview turn or sway already applied stays applied (a resize while
      // scrolling, or the stage growing on Explore), so only distance, target and fov change.
      const azimuthDeg = readOrbitState(camera, controls.target).azimuthDeg;
      const startTarget = baseTargetAt(azimuthDeg);
      controls.target.copy(startTarget);
      camera.position.copy(orbitPosition(startTarget, { ...cameraSpec.start, azimuthDeg, distance: framing.distance }));
      camera.lookAt(startTarget);
      controls.update();
    }
    requestRender();
  }
  applyStartFraming();

  /** setAnchors: replace the anchor set live; a frame mismatch leaves the old set in place. */
  function replaceAnchors(anchorsFile) {
    const { anchors: nextAnchors, problem } = checkAnchorsFile(anchorsFile, sceneDescription.frameVersion);
    if (problem) return { ok: false, problem: problem.detail };
    anchors = nextAnchors;
    actions.forgetFocus();
    overlays.setAnchors(anchors);
    const selected = state.selectedAnchorIndex === null ? null : anchors[state.selectedAnchorIndex] ?? null;
    if (!selected) state.selectedAnchorIndex = null;
    overlays.setSelected(selected);
    return { ok: true, problem: null };
  }

  const onTap = createTapHandler({ canvas, camera, splats, panels, overlays, actions, hub, isAuthor, getAnchors: () => anchors, canvasCssSize, controls });

  // 2. The render loop: draw only when something changed or is animating.
  function updateProjection() {
    const { width, height } = canvasCssSize();
    if (photo.applyProjection()) return;
    camera.aspect = width / height;
    applyLensShift(camera, state.insets, width, height);
  }

  function drawFrame(time) {
    state.frameRequested = false;
    if (state.destroyed || state.contextLost) return;
    let animating = actions.step(time);
    animating = overlays.step(time) || animating;
    animating = splats.step(time) || animating;
    // The still's masked (black) surroundings must not sit over the floor: the floor fades out as the photo fades in.
    ground.setPresence(1 - photo.coverage());
    updateProjection();
    renderer.render(scene, camera);
    state.framesDrawn += 1;
    if (animating) requestRender();
    else scheduleSwayCheck();
  }

  function scheduleSwayCheck() {
    clearTimeout(state.swayTimer);
    if (state.paused) return;
    const wait = actions.msUntilSway(performance.now());
    if (Number.isFinite(wait)) state.swayTimer = setTimeout(requestRender, wait + 16);
  }

  function resize() {
    const { width, height } = canvasCssSize();
    renderer.setSize(width, height, false);
    applyStartFraming();
    requestRender();
    if (state.tierUpgradeArmed) tierUpgrade.startWhenSeen();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  disposers.push(() => resizeObserver.disconnect());
  resize();

  controls.addEventListener("change", requestRender);
  controls.addEventListener("start", () => {
    markTouched();
    actions.noteInput();
  });
  disposers.push(attachGestures(canvas, {
    onInput: () => {
      markTouched();
      actions.noteInput();
    },
    onTap,
    isPhotoMode: () => photo.phase() === "on",
    isAtNearLimit: () => !isAuthor && actions.isAtNearLimit(),
    onZoomPastNear: () => actions.enterNearestPhotoView(),
    onPhotoPan: (dx, dy) => photo.panBy(dx, dy),
    onPhotoZoom: (factor) => photo.zoomBy(factor) === "exit" && actions.exitPhotoView(),
    onPhotoGestureEnd: () => photo.settleZoom(),
  }));

  // 3. Tiers, and context loss (which the tier upgrade hears first, so it exists before the handlers).
  const tiers = sceneDescription.tiers;
  const fileNameOf = (tier) => new URL(tier.absoluteUrl).pathname.split("/").pop();
  function loadTierBytes(tier, signal = abortController.signal) {
    return fetchSplatBytes(tier.absoluteUrl, tier.bytes, (progress) => hub.emit(VIEWER_EVENT.PROGRESS, progress), signal);
  }
  const renderProbeFrame = () => {
    updateProjection();
    renderer.render(scene, camera);
  };
  const tierDebugInfo = { measuredFrameMs: null, measuredFrameMethod: null, tierCheck: null };
  const tierAnnouncer = createTierAnnouncer({ gl, state, hub });
  const tierUpgrade = createTierUpgrade({
    gl, tiers, splats, state, announceTier: tierAnnouncer.announce, viewerSignal: abortController.signal, debugInfo: tierDebugInfo,
    loadTierBytes, fileNameOf, renderProbeFrame, drawFrame, setCheckOwnsLoop, isSeen: () => isViewerSeen(canvas, state),
  });
  disposers.push(attachContextLossHandling({ canvas, gl, state, splats, hub, tierUpgrade, tierAnnouncer, requestRender }));
  try {
    const bytes = await loadTierBytes(tiers[0]);
    if (state.destroyed) return handle;
    await splats.showFirst(bytes, fileNameOf(tiers[0]));
    // Fit the start view to the pile itself before its first frame (start_framing.js, "Fitting the pile itself").
    if (!isAuthor) {
      state.pilePoints = samplePileCentres(scene.children.find((child) => child.userData?.tierFileName));
      applyStartFraming();
    }
  } catch (tierError) {
    if (!state.destroyed) {
      fail(tierError.reason || FAIL_REASON.LOAD_ERROR, tierError.detail || String(tierError), true);
      destroy();
    }
    return handle;
  }
  if (state.destroyed) return handle;
  await new Promise((resolve) => requestAnimationFrame(() => {
    drawFrame(performance.now());
    resolve();
  }));
  // On a lost context that frame drew nothing: the announcer holds `tier` until the restore has rebuilt it.
  tierAnnouncer.announce(tiers[0].name);
  // Panels and ground are enhancements: loaded only now, so they never compete with the first tier; load() never throws.
  panels.load(sceneDescription, sceneUrl);
  ground.load(sceneDescription, sceneUrl);

  const { setPaused, setInteractive } = createPageControls({ canvas, controls, state, actions, tierUpgrade, requestRender });

  attachPublicMethods(handle, {
    camera, controls, renderer, scene, canvas, state, actions, overlays, splats, panels, ground, photo, onTap, isAuthor, limits,
    getAnchors: () => anchors, replaceAnchors, updateProjection, requestRender, applyStartFraming, markTouched, debug, tierDebugInfo,
    setPaused, setInteractive,
  });
  // The first try waits a task, so a caller that pauses as soon as createViewer resolves (the page) is in time.
  state.tierUpgradeArmed = true;
  setTimeout(tierUpgrade.startWhenSeen, 0);
  return handle;
}
