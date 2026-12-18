// Second-tier check (docs/SPEC.md 8.3): once the cross-fade to the upgraded tier is done, render every frame and
// take the median gap between presented frames (requestAnimationFrame timestamps). That is what the visitor
// sees, which the GPU timer is not: on an M4 Max the laptop tier read 20.4 ms by timer while frames were still
// presented every 11.8 ms.
// - Frames during the cross-fade are rendered but not counted; the first VERIFY_WARMUP_GAPS gaps are dropped.
// - Hidden time never counts: a visibilitychange restarts the window, and frames that fire while hidden (or while
//   the caller's isPaused() is true: the page has the stage out of sight) are skipped and restart it too. A visible gap over VERIFY_STALL_GAP_MS is a stall, left out; VERIFY_MAX_STALLS of them step down.
// - Cancellation latches. An abort of `signal` ends the check at once, even while hidden (no frame fires then), and
//   removes its frame callback and listener; isCancelled() and gl.isContextLost() are polled each frame (frames
//   drawn into a lost context cost nothing and would read as fast).
// - Anything thrown settles as FAILED. Deciding what to do with the verdict is the caller's.
import { TIERS } from "./constants.js";
import { median } from "./frame_cost_probe.js";

export const TIER_CHECK_VERDICT = Object.freeze({ KEEP: "keep", STEP_DOWN: "step-down", CANCELLED: "cancelled", FAILED: "failed" });

/**
 * Measure the upgraded tier by presented-frame gaps.
 *
 * Args (one object):
 *   renderFrame(time): draws one full frame (animations stepped); called once per counted or settling frame.
 *   isSettling(): true while the cross-fade still runs.
 *   isPaused(): true while the viewer is paused; handled like a hidden page (optional).
 *   isCancelled(): true once the check should stop (optional when `signal` is given).
 *   gl: the context drawn into; a lost context cancels (optional).
 *   signal: an AbortSignal whose abort cancels at once (optional).
 *   requestFrame, cancelFrame: frame scheduler, requestAnimationFrame / cancelAnimationFrame by default (tests pass
 *     a fake clock; a custom requestFrame without cancelFrame is never cancelled).
 *   visibility: anything with `hidden` and visibilitychange listeners, `document` by default.
 * Returns:
 *   { verdict, medianGapMs, gapsCounted, framesRendered, stalls }; verdict is a TIER_CHECK_VERDICT value and
 *   medianGapMs is null when nothing was measured.
 */
export function checkUpgradedTier({
  renderFrame, isSettling = () => false, isPaused = () => false, isCancelled = () => false, gl = null, signal = null,
  requestFrame = null, cancelFrame = null, visibility = document,
}) {
  const scheduler = requestFrame
    ? { request: requestFrame, cancel: cancelFrame || (() => {}) }
    : { request: (callback) => requestAnimationFrame(callback), cancel: (id) => cancelAnimationFrame(id) };
  return new Promise((resolve) => {
    let gaps = [];
    let stallGaps = [];
    let warmupLeft = TIERS.VERIFY_WARMUP_GAPS;
    let lastStamp = null;
    let framesRendered = 0;
    let cancelled = false;
    let finished = false;
    let pendingFrameId;
    const restartWindow = () => {
      gaps = [];
      stallGaps = [];
      warmupLeft = TIERS.VERIFY_WARMUP_GAPS;
      lastStamp = null;
    };
    const isCancelledNow = () => (cancelled ||= Boolean(signal?.aborted || isCancelled() || gl?.isContextLost()));
    const scheduleFrame = () => {
      pendingFrameId = scheduler.request(tick);
    };
    const onAbort = () => finish(TIER_CHECK_VERDICT.CANCELLED);

    function finish(verdict, sample = gaps) {
      if (finished) return;
      finished = true;
      visibility.removeEventListener("visibilitychange", restartWindow);
      signal?.removeEventListener("abort", onAbort);
      try {
        scheduler.cancel(pendingFrameId);
      } catch (error) {
        console.warn("viewer: tier check could not cancel its frame", error);
      }
      const medianGapMs = sample.length ? median(sample) : null;
      resolve({ verdict, medianGapMs, gapsCounted: gaps.length, framesRendered, stalls: stallGaps.length });
    }

    /** Count one gap; returns a verdict once the window is full, else undefined. */
    function countGap(gap) {
      if (warmupLeft > 0) {
        warmupLeft -= 1;
        return undefined;
      }
      if (gap > TIERS.VERIFY_STALL_GAP_MS) {
        stallGaps.push(gap);
        return stallGaps.length >= TIERS.VERIFY_MAX_STALLS ? TIER_CHECK_VERDICT.STEP_DOWN : undefined;
      }
      gaps.push(gap);
      if (gaps.length < TIERS.VERIFY_SAMPLE_GAPS) return undefined;
      return median(gaps) > TIERS.VERIFY_MAX_MEDIAN_GAP_MS ? TIER_CHECK_VERDICT.STEP_DOWN : TIER_CHECK_VERDICT.KEEP;
    }

    function tick(time) {
      if (finished) return;
      try {
        if (isCancelledNow()) return finish(TIER_CHECK_VERDICT.CANCELLED);
        if (visibility.hidden || isPaused()) {
          restartWindow();
          return scheduleFrame();
        }
        renderFrame(time);
        framesRendered += 1;
        if (isSettling()) {
          lastStamp = null;
          return scheduleFrame();
        }
        const verdict = lastStamp === null ? undefined : countGap(time - lastStamp);
        lastStamp = time;
        // A verdict reached by stalls reports the median over every gap seen, stalls included.
        if (verdict) return finish(verdict, stallGaps.length >= TIERS.VERIFY_MAX_STALLS ? [...gaps, ...stallGaps] : gaps);
        scheduleFrame();
      } catch (error) {
        console.warn("viewer: tier check failed", error);
        finish(TIER_CHECK_VERDICT.FAILED);
      }
    }
    try {
      if (isCancelledNow()) return finish(TIER_CHECK_VERDICT.CANCELLED);
      visibility.addEventListener("visibilitychange", restartWindow);
      signal?.addEventListener("abort", onAbort, { once: true });
      scheduleFrame();
    } catch (error) {
      console.warn("viewer: tier check failed", error);
      finish(TIER_CHECK_VERDICT.FAILED);
    }
  });
}
