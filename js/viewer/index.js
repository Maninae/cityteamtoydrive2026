// Viewer entry point (docs/SPEC.md 0.3.4): createViewer(canvas, { sceneUrl, anchorsUrl, mode }).
//
// This file imports nothing that needs the import map, so a browser without import maps or WebGL2
// still loads it and receives a `fail` event instead of a module error. three.js and Spark are pulled
// in by a dynamic import of viewer_core.js only after both checks pass.
//
// Additive extensions to the contract (all optional, see CLAUDE.md in this folder):
// - options.listeners: { [eventName]: fn } registered before loading starts, so `progress` events
//   that fire before the promise resolves can be observed;
// - `fail` and `tier` are sticky: a listener added later still receives the latest one;
// - the `fail` payload carries `fatal` (false for anchor problems: the 3D view keeps working);
// - options.debug: exposes handle.debug (camera, controls, pick timing) for dev pages and tests.
// The full public interface, additions included, is listed in INTERFACE.md in this folder.
import { VIEWER_EVENT, FAIL_REASON, VIEWER_MODE } from "../contracts.js";
import { createEventHub } from "./event_hub.js";

// Context attributes Spark wants: no MSAA (splats are already soft), no premultiplied-alpha surprises.
const WEBGL2_CONTEXT_ATTRIBUTES = Object.freeze({ antialias: false, alpha: false, depth: true, stencil: false, powerPreference: "high-performance", preserveDrawingBuffer: false });

/** A handle that does nothing, returned when the viewer cannot start. */
function makeInertHandle(hub, destroyHook = () => {}) {
  return {
    destroy() {
      destroyHook();
      hub.clear();
    },
    on: hub.on,
    focusToy: () => false,
    clearFocus() {},
    orbitBy() {},
    setInsets() {},
    setLabelsVisible() {},
    enterPhotoView() {},
    exitPhotoView() {},
    getState: () => ({ tier: null, azimuthDeg: 0, polarDeg: 0, distance: 0, photoView: null }),
    setAnchors: () => ({ ok: false, problem: "the viewer is not running" }),
    hitTest: () => null,
    projectToClient: () => null,
    flyTo: () => false,
    setSelectedAnchor: () => false,
    raycast: () => null,
    getCameraPose: () => null,
    addOverlay: () => null,
    setPaused() {},
    setInteractive() {},
    setPreviewTurn: () => false,
  };
}

/** Feature checks the page relies on: import maps (for three/Spark) and WebGL2 on this canvas. */
function checkSupport(canvas) {
  const supportsImportMaps = typeof HTMLScriptElement !== "undefined" && HTMLScriptElement.supports?.("importmap");
  if (!supportsImportMaps) return { problem: { reason: FAIL_REASON.UNSUPPORTED, detail: "import maps are not supported", fatal: true } };
  let gl = null;
  try {
    gl = canvas.getContext("webgl2", WEBGL2_CONTEXT_ATTRIBUTES);
  } catch (contextError) {
    gl = null;
  }
  if (!gl) return { problem: { reason: FAIL_REASON.NO_WEBGL2, detail: "WebGL2 context unavailable", fatal: true } };
  return { gl };
}

/**
 * Create a viewer on `canvas`. Resolves when the first tier is drawn, or once a failure has been
 * emitted; never rejects.
 */
export async function createViewer(canvas, { sceneUrl, anchorsUrl, mode = VIEWER_MODE.VISITOR, listeners, debug = false } = {}) {
  const hub = createEventHub(listeners);
  const failWith = (problem) => hub.emit(VIEWER_EVENT.FAIL, problem);
  if (mode !== VIEWER_MODE.VISITOR && mode !== VIEWER_MODE.AUTHOR) {
    failWith({ reason: FAIL_REASON.UNSUPPORTED, detail: `unknown mode "${mode}"`, fatal: true });
    return makeInertHandle(hub);
  }
  const { gl, problem } = checkSupport(canvas);
  if (problem) {
    failWith(problem);
    return makeInertHandle(hub);
  }
  let core;
  try {
    core = await import("./viewer_core.js");
  } catch (importError) {
    failWith({ reason: FAIL_REASON.UNSUPPORTED, detail: `viewer modules failed to load: ${importError.message}`, fatal: true });
    return makeInertHandle(hub);
  }
  return core.startViewer({ canvas, gl, sceneUrl, anchorsUrl, mode, hub, debug, makeInertHandle });
}
