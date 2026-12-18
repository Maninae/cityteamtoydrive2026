// The page's controls over a running viewer (INTERFACE.md): setPaused (stage out of sight) and setInteractive
// (scrolling preview vs explore), plus the "is the viewer seen" test the tier upgrade waits for. Owns no state:
// everything lives on the coordinator's `state`.
import { SWAY, PREVIEW, TIERS } from "./constants.js";

/** True while the viewer is unpaused and its canvas has a real size (a display:none stage measures 0). */
export function isViewerSeen(canvas, state) {
  const rect = canvas.getBoundingClientRect();
  return !state.paused && Math.min(rect.width, rect.height) >= TIERS.UPGRADE_MIN_CANVAS_CSS_PX;
}

/** Create setPaused and setInteractive over the coordinator's canvas, controls, state, camera actions and tier upgrade. */
export function createPageControls({ canvas, controls, state, actions, tierUpgrade, requestRender }) {
  /** No frames, no sway timer and no tier upgrade (a running check waits) while the stage is out of sight. */
  function setPaused(paused) {
    state.paused = Boolean(paused);
    if (!state.paused) {
      tierUpgrade.startWhenSeen();
      return requestRender();
    }
    cancelAnimationFrame(state.rafId);
    state.frameRequested = false;
    clearTimeout(state.swayTimer);
  }

  /** false is the page's scrolling preview (no input reaches the canvas, quicker idle sway); true is explore. */
  function setInteractive(interactive) {
    const changed = state.interactive !== Boolean(interactive);
    state.interactive = Boolean(interactive);
    // A mode change counts as input: the camera stays exactly where it is and the next sway eases in from there.
    if (changed) actions.noteInput();
    // Belt and braces with the page's CSS: a preview canvas takes no pointer, touch or wheel, so the page scrolls through it.
    canvas.style.pointerEvents = state.interactive ? "" : "none";
    canvas.style.touchAction = state.interactive ? "none" : "auto";
    controls.enableRotate = controls.enableZoom = state.interactive;
    actions.setSwayIdleMs(state.interactive ? SWAY.IDLE_MS : PREVIEW.SWAY_IDLE_MS);
    requestRender();
  }

  return { setPaused, setInteractive };
}
