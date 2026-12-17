// Event emitter for the viewer handle. Events that describe a lasting state (fail, tier) are
// "sticky": a listener added after they fired still receives the latest one, because
// createViewer only resolves after the first tier is drawn and a fail can precede that.
import { VIEWER_EVENT } from "../contracts.js";

const STICKY_EVENTS = new Set([VIEWER_EVENT.FAIL, VIEWER_EVENT.TIER]);

/** Create an emitter. `initialListeners` maps event name to a function, registered before anything fires. */
export function createEventHub(initialListeners = {}) {
  const listenersByEvent = new Map();
  const lastStickyPayload = new Map();

  function on(eventName, listener) {
    if (!listenersByEvent.has(eventName)) listenersByEvent.set(eventName, new Set());
    listenersByEvent.get(eventName).add(listener);
    if (lastStickyPayload.has(eventName)) {
      const payload = lastStickyPayload.get(eventName);
      queueMicrotask(() => listenersByEvent.get(eventName)?.has(listener) && listener(payload));
    }
    return () => listenersByEvent.get(eventName)?.delete(listener);
  }

  function emit(eventName, payload) {
    if (STICKY_EVENTS.has(eventName)) lastStickyPayload.set(eventName, payload);
    for (const listener of [...(listenersByEvent.get(eventName) || [])]) {
      try {
        listener(payload);
      } catch (listenerError) {
        console.error(`viewer listener for "${eventName}" threw`, listenerError);
      }
    }
  }

  function clear() {
    listenersByEvent.clear();
  }

  /** Stop replaying a sticky event's last payload (it no longer describes the state) until it fires again. */
  function forgetSticky(eventName) {
    lastStickyPayload.delete(eventName);
  }

  for (const [eventName, listener] of Object.entries(initialListeners || {})) {
    if (typeof listener === "function") on(eventName, listener);
  }
  return { on, emit, clear, forgetSticky };
}
