// WebGL context loss for one viewer: stop drawing and tell the page when the context is lost, rebuild Spark's GPU
// state when it comes back, hold `tier` events while it is gone, and swallow the one stray rejection a loss causes.
// - The tier upgrade hears of a loss before anything else (tier_upgrade.js noteContextLost), so a second tier still
//   under verification is dropped before a restore could rebuild it.
// - Every `tier` goes through the announcer: emitted at once on a live context, otherwise held (getState() already
//   names the tier the layer holds) and emitted right after `context-restored`. `tier` never fires while lost.
// - `context-restored` only after the rebuild succeeded on a context that is still alive; a rebuild superseded by
//   a newer restore announces nothing.
import { VIEWER_EVENT, FAIL_REASON } from "../contracts.js";

/**
 * Swallow an unhandled rejection with no reason while `gl` is lost: three.js r180's probeAsync (Spark's sort
 * readback) rejects with no reason on WAIT_FAILED (site/vendor/three.core.js), uncaught inside Spark. Any other
 * rejection, or one while the context is live, still surfaces. Returns the function that removes the guard.
 */
export function guardLostContextRejections(gl) {
  const onUnhandledRejection = (event) => {
    if (event.reason === undefined && gl.isContextLost()) event.preventDefault();
  };
  window.addEventListener("unhandledrejection", onUnhandledRejection);
  return () => window.removeEventListener("unhandledrejection", onUnhandledRejection);
}

/**
 * The one way the viewer emits `tier`. Returns { announce(tierName), releaseHeld() }.
 * - announce: `state.tierName` changes at once; the event fires now on a live context, else is held and the hub
 *   stops replaying the stale sticky payload to late listeners.
 * - releaseHeld: after a restore, emit the held tier (if any, and if the context is still alive).
 * A context counts as lost from the moment gl reports it, before the lost event arrives.
 */
export function createTierAnnouncer({ gl, state, hub }) {
  let heldTierName = null;
  const contextIsLost = () => state.contextLost || gl.isContextLost();
  return {
    announce(tierName) {
      state.tierName = tierName;
      if (contextIsLost()) {
        heldTierName = tierName;
        hub.forgetSticky(VIEWER_EVENT.TIER);
        return;
      }
      heldTierName = null;
      hub.emit(VIEWER_EVENT.TIER, { name: tierName });
    },
    releaseHeld() {
      if (heldTierName === null || contextIsLost()) return;
      const tierName = heldTierName;
      heldTierName = null;
      hub.emit(VIEWER_EVENT.TIER, { name: tierName });
    },
  };
}

/**
 * Wire the canvas's context events. Returns the function that unwires them (the coordinator calls it on destroy).
 *
 * Args (one object): canvas, gl, state, splats, hub, requestRender: the coordinator's; tierUpgrade: the viewer's
 * tier upgrade ({ noteContextLost }); tierAnnouncer: from createTierAnnouncer.
 */
export function attachContextLossHandling({ canvas, gl, state, splats, hub, tierUpgrade, tierAnnouncer, requestRender }) {
  const onContextLost = (event) => {
    event.preventDefault();
    state.contextLost = true;
    cancelAnimationFrame(state.rafId);
    state.frameRequested = false;
    tierUpgrade.noteContextLost();
    hub.emit(VIEWER_EVENT.CONTEXT_LOST, {});
  };

  const announceRestore = () => {
    if (state.destroyed || state.contextLost || gl.isContextLost()) return;
    hub.emit(VIEWER_EVENT.CONTEXT_RESTORED, {});
    tierAnnouncer.releaseHeld();
  };

  const onContextRestored = async () => {
    let rebuilt;
    try {
      rebuilt = await splats.rebuildAfterContextRestore();
    } catch (rebuildError) {
      if (!state.destroyed) hub.emit(VIEWER_EVENT.FAIL, { reason: FAIL_REASON.LOAD_ERROR, detail: `rebuild after context restore: ${rebuildError.detail || rebuildError.message}`, fatal: true });
      return;
    }
    // Superseded by a newer restore, destroyed, or lost again while decoding: the next restore takes over.
    if (!rebuilt || state.destroyed || gl.isContextLost()) return;
    state.contextLost = false;
    requestRender();
    requestAnimationFrame(announceRestore);
  };

  const removeRejectionGuard = guardLostContextRejections(gl);
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);
  return () => {
    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas.removeEventListener("webglcontextrestored", onContextRestored);
    removeRejectionGuard();
  };
}
