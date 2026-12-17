// Shared constants for the page (WS-D), the viewer (WS-E) and the authoring tool (WS-F).
// Orchestrator-owned: builders import from here and never edit it. Contract text: docs/SPEC.md section 0.3.

/** Viewer event names. Payload shapes are in docs/SPEC.md section 0.3.4. */
export const VIEWER_EVENT = Object.freeze({
  PROGRESS: "progress",
  TIER: "tier",
  TOY_TAP: "toy-tap",
  PHOTO_VIEW: "photo-view",
  FAIL: "fail",
  CONTEXT_LOST: "context-lost",
  CONTEXT_RESTORED: "context-restored",
});

/** Reasons carried by the FAIL event. */
export const FAIL_REASON = Object.freeze({
  NO_WEBGL2: "no-webgl2",
  LOAD_ERROR: "load-error",
  ANCHORS_FRAME_MISMATCH: "anchors-frame-mismatch",
  UNSUPPORTED: "unsupported",
});

/** Viewer modes. */
export const VIEWER_MODE = Object.freeze({ VISITOR: "visitor", AUTHOR: "author" });

/** Default data locations, relative to site/index.html. */
export const SCENE_URL = "assets/scene.json";
export const ANCHORS_URL = "assets/anchors.json";
export const TOYS_URL = "data/toys.json";

/** DOM hooks written by data/build_site.py (docs/SPEC.md section 0.3.2). */
export const DOM = Object.freeze({
  STATS_SECTION_ID: "stats",
  TOYS_SECTION_ID: "toys",
  TOY_ELEMENT_ID_PREFIX: "toy-",
  TOY_ID_ATTRIBUTE: "data-toy-id",
  IN_PILE_ATTRIBUTE: "data-in-pile",
});
