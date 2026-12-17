// Tier-upgrade probe (docs/SPEC.md 8.3: upgrade only when a frame on the first tier costs under
// TIERS.UPGRADE_MAX_FRAME_MS). It must measure what the GPU actually spent:
// - gl.finish() and a 1-pixel readPixels return before the GPU has worked in Chrome on Apple silicon
//   (measured 0.15 ms against a real 22 ms), so neither is ever used to time a frame.
// - First choice: EXT_disjoint_timer_query_webgl2 wrapped around each render.
// - Fallback (no extension, or too few valid timer readings): median gap between presented frames. It only
//   sees whole display refreshes: on 60 Hz any frame under 16.7 ms reads 16.7, so a steady 50 Hz display
//   (20.0 ms) is always refused, and frames that miss a refresh count only when they are over half the
//   sample (with 45% of frames dropped the median still reads 16.7 and the probe upgrades).
// - Cancellation (viewer destroyed, context lost) latches; a cancelled or failed probe never upgrades.
import { TIERS } from "./constants.js";

export const PROBE_METHOD = Object.freeze({ GPU_TIMER: "gpu-timer", FRAME_GAPS: "frame-gaps", CANCELLED: "cancelled", FAILED: "failed" });

const TIMER_EXTENSION_NAME = "EXT_disjoint_timer_query_webgl2";
const NANOSECONDS_PER_MS = 1e6;
// What a measurement resolves with instead of a frame time.
const CANCELLED = Symbol("cancelled");
const FAILED = Symbol("failed");

/** Median of an array of numbers. */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Drive `onFrame` once per frame until it returns a value (anything but undefined), the probe is cancelled,
 * or something throws. `cleanUp` always runs once at the end. Resolves with the value, CANCELLED or FAILED.
 */
function runFrames({ requestFrame, isCancelled, onFrame, cleanUp }) {
  return new Promise((resolve) => {
    let finished = false;
    function finish(value) {
      if (finished) return;
      finished = true;
      try {
        cleanUp();
      } catch (error) {
        console.warn("viewer: tier probe clean-up failed", error);
      }
      resolve(value);
    }
    function tick(time) {
      try {
        if (isCancelled()) return finish(CANCELLED);
        const outcome = onFrame(time);
        if (outcome !== undefined) return finish(outcome);
        requestFrame(tick);
      } catch (error) {
        console.warn("viewer: tier probe failed", error);
        finish(FAILED);
      }
    }
    try {
      requestFrame(tick);
    } catch (error) {
      console.warn("viewer: tier probe failed", error);
      finish(FAILED);
    }
  });
}

/**
 * GPU time per frame from timer queries: render once per frame inside a TIME_ELAPSED query and collect
 * results in order as they become available (a frame or more later).
 * Resolves with the median ms over the post-warm-up frames, or null when too few readings are valid
 * (disjoint events, results that never arrive).
 */
function measureWithGpuTimer({ gl, timerExtension, renderFrame, isCancelled, requestFrame }) {
  const totalFrames = TIERS.WARMUP_FRAMES + TIERS.FRAME_SAMPLE_COUNT;
  const pending = [];  // { query, frameIndex }, oldest first
  const samples = [];
  let issued = 0;
  let framesWaitingForResults = 0;
  let queryActive = false;
  const releasePending = () => pending.splice(0).forEach(({ query }) => gl.deleteQuery(query));

  function collectAvailableResults() {
    let availableCount = 0;
    while (availableCount < pending.length && gl.getQueryParameter(pending[availableCount].query, gl.QUERY_RESULT_AVAILABLE)) availableCount += 1;
    // Disjoint is read after availability (the extension's documented order). It means some query in flight
    // spanned a GPU clock reset, and we cannot tell which, so every pending reading is void.
    if (gl.getParameter(timerExtension.GPU_DISJOINT_EXT)) return releasePending();
    for (const { query, frameIndex } of pending.splice(0, availableCount)) {
      const elapsedNs = gl.getQueryParameter(query, gl.QUERY_RESULT);
      gl.deleteQuery(query);
      if (frameIndex >= TIERS.WARMUP_FRAMES && Number.isFinite(elapsedNs)) samples.push(elapsedNs / NANOSECONDS_PER_MS);
    }
  }

  function onFrame() {
    collectAvailableResults();
    if (issued < totalFrames) {
      const query = gl.createQuery();
      pending.push({ query, frameIndex: issued });
      gl.beginQuery(timerExtension.TIME_ELAPSED_EXT, query);
      queryActive = true;
      renderFrame();
      gl.endQuery(timerExtension.TIME_ELAPSED_EXT);
      queryActive = false;
      issued += 1;
      return undefined;
    }
    if (pending.length && framesWaitingForResults++ < TIERS.TIMER_RESULT_MAX_WAIT_FRAMES) return undefined;
    return samples.length >= TIERS.MIN_VALID_TIMER_SAMPLES ? median(samples) : null;
  }

  function cleanUp() {
    if (queryActive) gl.endQuery(timerExtension.TIME_ELAPSED_EXT);
    releasePending();
  }
  return runFrames({ requestFrame, isCancelled, onFrame, cleanUp });
}

/**
 * Frame cost from presented-frame gaps: render on every frame and take the median gap between frame
 * timestamps after warm-up (the first frames carry shader compiles and the first sort).
 */
function measureWithFrameGaps({ renderFrame, isCancelled, requestFrame }) {
  const stamps = [];
  function onFrame(time) {
    stamps.push(time);
    if (stamps.length > TIERS.WARMUP_FRAMES + TIERS.FRAME_SAMPLE_COUNT) {
      const kept = stamps.slice(TIERS.WARMUP_FRAMES);
      return median(kept.slice(1).map((stamp, index) => stamp - kept[index]));
    }
    renderFrame();
    return undefined;
  }
  return runFrames({ requestFrame, isCancelled, onFrame, cleanUp: () => {} });
}

/**
 * Decide whether to load the second tier by measuring the first tier's real frame cost.
 *
 * Args (one object):
 *   gl: the WebGL2 context the renderer draws into.
 *   renderFrame: draws one frame of the current scene.
 *   isCancelled: true once the viewer is destroyed or has seen the context-lost event.
 *   requestFrame: frame scheduler, requestAnimationFrame by default (tests pass a fake clock).
 * Returns:
 *   { upgrade, frameMs, method } where method is a PROBE_METHOD value; frameMs is Infinity when
 *   cancelled or failed.
 *
 * - Device rules that never upgrade (touch, small viewport, data saver) live in tiers.js and run first.
 * - gl.isContextLost() also cancels, since the lost event can arrive frames after the loss.
 * - Cancellation latches; anything thrown (renderFrame included) resolves as FAILED, never as a time.
 */
export async function probeTierUpgrade({ gl, renderFrame, isCancelled, requestFrame = (callback) => requestAnimationFrame(callback) }) {
  let cancelled = false;
  const cancelledLatched = () => (cancelled ||= Boolean(isCancelled() || gl.isContextLost()));
  const measurementArgs = { gl, renderFrame, isCancelled: cancelledLatched, requestFrame };
  const timerExtension = gl.getExtension(TIMER_EXTENSION_NAME);
  let frameMs = null;
  let method = PROBE_METHOD.GPU_TIMER;
  if (timerExtension) frameMs = await measureWithGpuTimer({ ...measurementArgs, timerExtension });
  if (frameMs === null) {
    method = PROBE_METHOD.FRAME_GAPS;
    frameMs = await measureWithFrameGaps(measurementArgs);
  }
  if (frameMs === CANCELLED || cancelledLatched()) return { upgrade: false, frameMs: Infinity, method: PROBE_METHOD.CANCELLED };
  if (frameMs === FAILED || !Number.isFinite(frameMs)) return { upgrade: false, frameMs: Infinity, method: PROBE_METHOD.FAILED };
  return { upgrade: frameMs < TIERS.UPGRADE_MAX_FRAME_MS, frameMs, method };
}
