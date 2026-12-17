// The 3D view (#pile, holding #stage). It stays hidden, with its nav item, unless assets/scene.json
// exists and parses; then both are shown, and the viewer is created (per docs/SPEC.md 0.3.4) only the
// first time the view is opened, so visitors who never open it never download the splat. Nothing else
// on the page mentions it, so a site without a scene shows no trace of it.
// - The viewer module loads through the import map's "toy-viewer" entry; any failure ends in the
//   poster with a short note, never an exception.
import { VIEWER_EVENT, VIEWER_MODE, FAIL_REASON, SCENE_URL, ANCHORS_URL } from "../contracts.js";
import { createStageUi, STAGE_VIEW } from "./stage-ui.js";

const VIEWER_SPECIFIER = "toy-viewer";
const HINT_DURATION_MS = 4000;
const KEY_ORBIT_STEP_DEG = 6;
const KEY_POLAR_STEP_DEG = 4;
const KEY_ZOOM_STEP = 1;           // orbitBy zoom: +1 one step closer, -1 one step back
const BYTES_PER_MB = 1_000_000;

const TEXT = Object.freeze({
  unavailable: "The 3D view isn't available on this device. Every toy is on the Every toy page.",
  noAnchors: "Tapping a toy in 3D isn't working right now. Every toy is on the Every toy page.",
  unknownTap: "Not sure which toy that is. Every toy is on the Every toy page.",
  contextLost: "The 3D view stopped. Reload it, or use the Every toy page.",
});

const byId = (id) => document.getElementById(id);

/** Read scene.json; null when there is no usable scene (the section then stays hidden). */
async function readScene() {
  try {
    const response = await fetch(SCENE_URL);
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Reveal the 3D view and its nav item if a scene exists; the viewer starts on controller.activate(). openToyById(toyId, opener) opens a card; it returns
 * false when the id is unknown. Returns the controller, whose focusToy/clearFocus are safe no-ops
 * without a viewer.
 */
export async function setUpViewerSection({ openToyById }) {
  let viewer = null;
  let started = false;
  const controller = {
    available: false,
    focusToy: (toyId) => viewer?.focusToy(toyId),
    clearFocus: () => viewer?.clearFocus(),
    activate() {},
  };
  const scene = await readScene();
  if (!scene) return controller;

  const sectionElement = byId("stage");
  sectionElement.hidden = false;
  byId("pile").hidden = false;
  byId("nav-pile").hidden = false;
  controller.available = true;
  let canvasElement = byId("scene");
  let failed = false;
  // The current viewer's canvas is dead: no progress bar, and nothing turns the stage live until a restore.
  let contextLost = false;
  const stageUi = createStageUi({
    stageElement: sectionElement,
    loadbarElement: byId("loadbar"),
    noteElement: byId("stage-note"),
    reloadButton: byId("reload-3d"),
    loadButton: byId("load-3d"),
    backButton: byId("back-to-3d"),
  });

  function handleFail({ reason, fatal }) {
    // Non-fatal (for example anchors-frame-mismatch): the 3D view keeps working, only taps are off.
    if (fatal === false) { stageUi.setNote(reason === FAIL_REASON.ANCHORS_FRAME_MISMATCH ? TEXT.noAnchors : ""); return; }
    failed = true;
    stageUi.setLoading(null);
    stageUi.setView(STAGE_VIEW.POSTER);
    stageUi.setNote(TEXT.unavailable);
  }

  /** Listener map passed to createViewer, so progress and early failures are never missed. */
  function buildListeners() {
    return {
      [VIEWER_EVENT.PROGRESS]: ({ loaded, total }) => {
        if (!failed && !contextLost) stageUi.setLoading(total > 0 ? loaded / total : "indeterminate");
      },
      [VIEWER_EVENT.TIER]: () => { if (!failed) { stageUi.setLoading(null); stageUi.setView(STAGE_VIEW.LIVE); } },
      [VIEWER_EVENT.TOY_TAP]: ({ toyId }) => {
        if (!toyId || !openToyById(toyId, canvasElement)) stageUi.flashHint(TEXT.unknownTap, HINT_DURATION_MS);
      },
      [VIEWER_EVENT.PHOTO_VIEW]: ({ id }) => stageUi.showBack(Boolean(id)),
      [VIEWER_EVENT.FAIL]: handleFail,
      [VIEWER_EVENT.CONTEXT_LOST]: () => {
        contextLost = true;
        stageUi.setLoading(null);
        stageUi.setView(STAGE_VIEW.POSTER);
        stageUi.setNote(TEXT.contextLost);
        stageUi.showReload(true);
      },
      [VIEWER_EVENT.CONTEXT_RESTORED]: () => {
        contextLost = false;
        stageUi.setLoading(null);
        stageUi.showReload(false);
        stageUi.setNote("");
        stageUi.setView(STAGE_VIEW.LIVE);
      },
    };
  }

  async function startViewer() {
    failed = false;
    contextLost = false;
    stageUi.showLoad(null);
    stageUi.setNote("");
    stageUi.setView(STAGE_VIEW.LOADING);
    stageUi.setLoading("indeterminate");
    try {
      const { createViewer } = await import(VIEWER_SPECIFIER);
      viewer = await createViewer(canvasElement, {
        sceneUrl: new URL(SCENE_URL, document.baseURI).href,
        anchorsUrl: new URL(ANCHORS_URL, document.baseURI).href,
        mode: VIEWER_MODE.VISITOR,
        listeners: buildListeners(),
      });
      viewer.setInsets({ top: 0, right: 0, bottom: 0, left: 0 });
      // Resolution means the first tier is drawn; a viewer without a tier has already failed.
      if (!failed && !viewer.getState().tier) handleFail({ reason: FAIL_REASON.UNSUPPORTED, fatal: true });
      else if (!failed && !contextLost) { stageUi.setLoading(null); stageUi.setView(STAGE_VIEW.LIVE); }
    } catch (error) {
      console.warn("3D viewer unavailable:", error);
      handleFail({ reason: FAIL_REASON.LOAD_ERROR, fatal: true });
    }
  }

  function reloadViewer() {
    stageUi.showReload(false);
    viewer?.destroy();
    viewer = null;
    const freshCanvas = canvasElement.cloneNode(false);
    canvasElement.replaceWith(freshCanvas);
    canvasElement = freshCanvas;
    wireCanvasKeys(canvasElement);
    startViewer();
  }

  function wireCanvasKeys(canvas) {
    const steps = {
      ArrowLeft: { azimuthDeg: -KEY_ORBIT_STEP_DEG },
      ArrowRight: { azimuthDeg: KEY_ORBIT_STEP_DEG },
      ArrowUp: { polarDeg: -KEY_POLAR_STEP_DEG },
      ArrowDown: { polarDeg: KEY_POLAR_STEP_DEG },
      "+": { zoom: KEY_ZOOM_STEP },
      "=": { zoom: KEY_ZOOM_STEP },
      "-": { zoom: -KEY_ZOOM_STEP },
      "_": { zoom: -KEY_ZOOM_STEP },
    };
    canvas.addEventListener("keydown", (event) => {
      const step = steps[event.key];
      if (!step || !viewer || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      viewer.orbitBy({ azimuthDeg: 0, polarDeg: 0, zoom: 0, ...step });
    });
  }

  wireCanvasKeys(canvasElement);
  byId("reload-3d").addEventListener("click", reloadViewer);
  byId("load-3d").addEventListener("click", startViewer);
  byId("back-to-3d").addEventListener("click", () => viewer?.exitPhotoView());

  controller.activate = () => {
    if (started) return;
    started = true;
    if (navigator.connection?.saveData) {
      const megabytes = Math.max(1, Math.round((scene.tiers?.[0]?.bytes || 0) / BYTES_PER_MB));
      stageUi.setView(STAGE_VIEW.POSTER);
      stageUi.showLoad(`Load 3D view (about ${megabytes} MB)`);
    } else {
      startViewer();
    }
  };
  return controller;
}
