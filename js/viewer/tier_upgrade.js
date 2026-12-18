// The tier upgrade, start to verdict (docs/SPEC.md 8.3), run once per viewer and only once it is seen (unpaused,
// canvas with a real size; startWhenSeen() is retried by the coordinator on unpause and resize):
// 1. Gate: device rules (tiers.js), then the first tier's frame cost under TIERS.UPGRADE_MAX_FRAME_MS
//    (frame_cost_probe.js). Only then is the second tier downloaded.
// 2. Cross-fade to the second tier and announce it; the first tier's mesh is kept off-scene.
// 3. Verify by presented-frame gaps (tier_check.js); while it runs the check owns the render loop
//    (`setCheckOwnsLoop(true)`: requestRender is a no-op and any queued on-demand frame is cancelled). While the
//    viewer is paused the check draws nothing and restarts its measurement window, as for a hidden tab.
// 4. Slow (median gap or repeated stalls): cross-fade back to the first tier (no re-download), free the second,
//    announce the first tier again. Kept or failed: free the first tier's mesh and stay. A download or decode that
//    fails (not aborted) re-announces the current tier, so the page clears its progress bar.
// - Context loss: the coordinator calls noteContextLost() from its webglcontextlost handler. It ends whatever
//   step runs (probe, download, decode, check); gl.isContextLost() is polled too, since the lost event can arrive
//   frames after the loss. A loss while the second tier cross-fades in or is being checked counts against it: the
//   layer goes back to the first tier on the spot, so the restore rebuilds that one. A loss before then does not.
// - Every `tier` goes through `announceTier` (context_loss.js createTierAnnouncer), which holds it while the
//   context is lost and emits it after the restore.
// - The step-down verdict holds for the page: a viewer created again on it (the page's Reload) stays on the
//   first tier. A kept verdict is not remembered; a new viewer verifies again.
import { TIERS } from "./constants.js";
import { deviceMayUpgrade } from "./tiers.js";
import { probeTierUpgrade } from "./frame_cost_probe.js";
import { checkUpgradedTier, TIER_CHECK_VERDICT } from "./tier_check.js";

const PHASE = Object.freeze({ WAITING: "waiting", PROBING: "probing", LOADING: "loading", VERIFYING: "verifying", SETTLED: "settled" });

// Module state outlives any one viewer on the page.
let secondTierRefusedOnThisPage = false;

/** One log line for a settled check; a stall-driven verdict names the stalls, not a median. */
function describeCheck(tierName, check) {
  const measured = check.stalls >= TIERS.VERIFY_MAX_STALLS
    ? `${check.stalls} stalls in ${check.framesRendered} frames`
    : `median frame gap ${check.medianGapMs === null ? "n/a" : `${check.medianGapMs.toFixed(1)} ms`} over ${check.gapsCounted} frames`;
  return `viewer: ${tierName} tier check: ${check.verdict}, ${measured}`;
}

/**
 * Create the upgrade for one viewer. Nothing runs until startWhenSeen() finds isSeen() true.
 *
 * Args (one object):
 *   gl, tiers, splats, state: the coordinator's context, tier list, splat layer and state.
 *   announceTier(name): the tier announcer's announce (sets state.tierName; emits `tier` or holds it while lost).
 *   viewerSignal: aborted when the viewer is destroyed.
 *   debugInfo: object receiving measuredFrameMs, measuredFrameMethod and tierCheck.
 *   loadTierBytes(tier, signal), fileNameOf(tier): download a tier's bytes (abortable); its file name.
 *   renderProbeFrame(): one render of the current scene for the probe.
 *   drawFrame(time): the coordinator's full frame (animations stepped, then rendered).
 *   setCheckOwnsLoop(owned): hand the render loop to the check (true) or back to on-demand rendering (false).
 *   isSeen(): true while the viewer is unpaused and its canvas has a real size.
 * Returns:
 *   { startWhenSeen, noteContextLost }; startWhenSeen() starts the upgrade once (when seen); its promise resolves when
 *   the tier is settled and never rejects.
 */
export function createTierUpgrade({ gl, tiers, splats, state, announceTier, viewerSignal, debugInfo, loadTierBytes, fileNameOf, renderProbeFrame, drawFrame, setCheckOwnsLoop, isSeen }) {
  const upgradeAbort = new AbortController();
  viewerSignal.addEventListener("abort", () => upgradeAbort.abort(), { once: true });
  const isCancelled = () => upgradeAbort.signal.aborted;
  const isCancelledOrLost = () => isCancelled() || gl.isContextLost();
  let phase = PHASE.WAITING;
  let started = false;

  /** The second tier lost its context while being verified: back to the first tier now, before any restore. */
  function countLossAgainstSecondTier() {
    phase = PHASE.SETTLED;
    secondTierRefusedOnThisPage = true;
    if (splats.revertToStandbyNow()) announceTier(tiers[0].name);
  }

  async function runSteps() {
    if (tiers.length < 2 || secondTierRefusedOnThisPage || isCancelled() || !deviceMayUpgrade()) return;
    phase = PHASE.PROBING;
    const probe = await probeTierUpgrade({ gl, renderFrame: renderProbeFrame, isCancelled });
    Object.assign(debugInfo, { measuredFrameMs: probe.frameMs, measuredFrameMethod: probe.method });
    if (!probe.upgrade || isCancelled()) return;

    phase = PHASE.LOADING;
    try {
      const bytes = await loadTierBytes(tiers[1], upgradeAbort.signal);
      if (isCancelledOrLost() || !(await splats.upgradeTo(bytes, fileNameOf(tiers[1]), { isCancelled: isCancelledOrLost }))) return;
    } catch (upgradeError) {
      if (upgradeError?.name === "AbortError" || state.destroyed) return;
      console.warn("viewer: tier upgrade skipped", upgradeError);
      announceTier(state.tierName);
      return;
    }

    phase = PHASE.VERIFYING;
    setCheckOwnsLoop(true);
    announceTier(tiers[1].name);
    let check;
    try {
      check = await checkUpgradedTier({ renderFrame: drawFrame, isSettling: () => splats.isFading(), isPaused: () => state.paused, gl, signal: upgradeAbort.signal });
    } finally {
      setCheckOwnsLoop(false);
    }
    debugInfo.tierCheck = check;
    if (state.destroyed) return;
    // Cancelled with the viewer alive is a context loss; the lost event may not have arrived yet.
    if (check.verdict === TIER_CHECK_VERDICT.CANCELLED) {
      if (phase === PHASE.VERIFYING) countLossAgainstSecondTier();
      return;
    }
    phase = PHASE.SETTLED;
    console.info(describeCheck(tiers[1].name, check));
    if (check.verdict === TIER_CHECK_VERDICT.STEP_DOWN && splats.stepDown()) {
      secondTierRefusedOnThisPage = true;
      announceTier(tiers[0].name);
    } else {
      splats.releaseStandby();
    }
  }

  async function runOnce() {
    try {
      await runSteps();
    } catch (error) {
      console.warn("viewer: tier upgrade stopped", error);
    } finally {
      phase = PHASE.SETTLED;
      if (state.tierCheckOwnsLoop) setCheckOwnsLoop(false);
    }
  }

  return {
    /** Start the upgrade if it has not started, is not cancelled, and the viewer is seen; returns its promise, else null. */
    startWhenSeen() {
      if (started || isCancelled() || !isSeen()) return null;
      started = true;
      return runOnce();
    },
    /** Called first thing by the webglcontextlost handler. */
    noteContextLost() {
      upgradeAbort.abort();
      if (phase === PHASE.VERIFYING) countLossAgainstSecondTier();
    },
  };
}
