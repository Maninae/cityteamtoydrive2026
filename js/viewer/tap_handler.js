// Turns a detected tap into a `toy-tap` event: builds the ray from CSS coordinates
// (getBoundingClientRect, never the drawing-buffer size), raycasts the panels and the splat, runs picking.js,
// and moves the highlight ring. Author mode always reports a point. `reason` says which branch of
// the picking rule decided ("volume", "fallback", "none", or "panel" when a panel naming a toy did).
import * as THREE from "three";
import { VIEWER_EVENT } from "../contracts.js";
import { pickAtTap } from "./picking.js";
import { rayFromClient } from "./screen_queries.js";

/** Create the tap handler; the returned function also carries `lastTap` timing for dev pages. */
export function createTapHandler({ canvas, camera, splats, panels, overlays, actions, hub, isAuthor, getAnchors, canvasCssSize, controls }) {
  function onTap(clientX, clientY) {
    const startedAt = performance.now();
    const rect = canvas.getBoundingClientRect();
    const tapCss = { x: clientX - rect.left, y: clientY - rect.top };
    const ray = rayFromClient(canvas, camera, clientX, clientY);
    const panelHit = panels.raycast(ray);
    const splatHit = splats.raycast(ray);
    const anchors = getAnchors();
    const { toyId, anchor, point, reason, panelId } = pickAtTap({ ray, anchors, splatHit, panelHit, camera, tapCss, canvasCssSize: canvasCssSize() });

    let reportedPoint = point;
    if (isAuthor && !reportedPoint) reportedPoint = ray.closestPointToPoint(controls.target, new THREE.Vector3());
    const payload = {
      toyId,
      point: reportedPoint ? reportedPoint.toArray() : null,
      clientX,
      clientY,
      reason,
    };
    const focused = actions.focusedAnchor();
    overlays.highlight(anchor || focused || null);
    onTap.lastTap = { ms: performance.now() - startedAt, splatHit: Boolean(splatHit), panelId, toyId: payload.toyId, anchorIndex: anchor ? anchor.index : null };
    hub.emit(VIEWER_EVENT.TOY_TAP, payload);
  }
  onTap.lastTap = null;
  return onTap;
}
