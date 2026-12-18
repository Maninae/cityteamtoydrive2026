// The public methods of the viewer handle (docs/SPEC.md 0.3.4 plus the additions listed in
// INTERFACE.md), attached once the first tier is drawn. Each method is a thin wrapper over the
// coordinator's state and the helper modules; the coordinator passes everything in `context`.
import * as THREE from "three";
import { readOrbitState } from "./camera_rig.js";
import { rayFromClient, projectPointToClient } from "./screen_queries.js";

const isVector3 = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** Splat hit as plain data: { point: [x,y,z], distance } or null. */
const plainHit = (hit) => (hit ? { point: hit.point.toArray(), distance: hit.distance } : null);

/**
 * Add the public methods (and, with `debug`, the dev-only `debug` object) to `handle`.
 *
 * `context` carries: camera, controls, renderer, scene, canvas, state, actions, overlays, splats, panels, photo,
 * onTap, isAuthor, limits, getAnchors, replaceAnchors, updateProjection, requestRender,
 * applyStartFraming, markTouched, debug, tierDebugInfo (the tier upgrade's probe and check results), setPaused, setInteractive.
 */
export function attachPublicMethods(handle, context) {
  const { camera, controls, canvas, state, actions, overlays, splats, photo, isAuthor, getAnchors, updateProjection, requestRender, markTouched } = context;
  const currentProjection = () => {
    updateProjection();
    camera.updateMatrixWorld();
  };

  Object.assign(handle, {
    focusToy(toyId) {
      markTouched();
      return actions.focusToy(toyId);
    },
    clearFocus: () => actions.clearFocus(),
    orbitBy(step) {
      markTouched();
      actions.orbitBy(step || {});
    },
    setInsets(insets) {
      state.insets = insets ? { top: insets.top || 0, right: insets.right || 0, bottom: insets.bottom || 0, left: insets.left || 0 } : null;
      context.applyStartFraming();
      requestRender();
    },
    setLabelsVisible: (visible) => overlays.setLabelsVisible(visible),
    enterPhotoView(id) {
      if (isAuthor) return false;
      markTouched();
      return actions.enterPhotoView(id);
    },
    exitPhotoView: () => actions.exitPhotoView(),
    getState: () => ({ tier: state.tierName, ...readOrbitState(camera, controls.target), photoView: photo.activeId() }),

    /** Replace the anchor set from an anchors.json-shaped object; refuses another frameVersion. */
    setAnchors: (anchorsFile) => context.replaceAnchors(anchorsFile),

    /** Splat surface point under a client coordinate, or null. No events, no highlight. */
    hitTest(clientX, clientY) {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
      currentProjection();
      return plainHit(splats.raycast(rayFromClient(canvas, camera, clientX, clientY)));
    },

    /** Scene point to client coordinates: { x, y, inFront }. */
    projectToClient(position) {
      if (!isVector3(position)) return null;
      currentProjection();
      return projectPointToClient(canvas, camera, position);
    },

    /** Author mode: glide to look at `target` from `distance`, keeping the view direction. */
    flyTo: (goal) => actions.flyTo(goal),

    /** Author mode: draw the anchor at `index` (position in the current set) as selected; null clears. */
    setSelectedAnchor(index) {
      if (!isAuthor) return false;
      const anchor = Number.isInteger(index) ? getAnchors()[index] ?? null : null;
      state.selectedAnchorIndex = anchor ? index : null;
      overlays.setSelected(anchor);
      return Boolean(anchor) || index === null;
    },

    /** Splat surface along any world ray (e.g. through a registered still's pose), or null. */
    raycast(origin, direction) {
      if (!isVector3(origin) || !isVector3(direction)) return null;
      const directionVector = new THREE.Vector3().fromArray(direction);
      if (directionVector.lengthSq() === 0) return null;
      return plainHit(splats.raycast(new THREE.Ray(new THREE.Vector3().fromArray(origin), directionVector.normalize())));
    },

    /** Read-only snapshot of the camera, enough to rebuild an identical THREE.PerspectiveCamera. */
    getCameraPose() {
      currentProjection();
      return {
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        target: controls.target.toArray(),
        fovDeg: camera.fov,
        aspect: camera.aspect,
        near: camera.near,
        far: camera.far,
        projectionMatrix: [...camera.projectionMatrix.elements],
      };
    },

    /** Stop drawing (true) while the page has the stage out of sight; false resumes. Added for the page. */
    setPaused: (paused) => context.setPaused(paused),

    /** false: the page's scrolling preview, where the canvas takes no input; true (the default): explore. Added for the page. */
    setInteractive: (interactive) => context.setInteractive(interactive),

    /** Preview camera move: amount in [-1, 1] turns the camera by amount x PREVIEW.TURN_DEG; false when ignored. Added for the page. */
    setPreviewTurn: (amount) => actions.setPreviewTurn(amount),

    /** Author mode: draw a caller-owned three.js object in the scene. Returns { redraw, remove } or null. */
    addOverlay(object3d) {
      if (!isAuthor || !object3d?.isObject3D) return null;
      context.scene.add(object3d);
      requestRender();
      return {
        redraw: requestRender,
        remove() {
          context.scene.remove(object3d);
          requestRender();
        },
      };
    },
  });

  if (context.debug) {
    handle.debug = {
      THREE, camera, controls, renderer: context.renderer, scene: context.scene, limits: context.limits,
      get anchors() {
        return getAnchors();
      },
      framesDrawn: () => state.framesDrawn,
      numSplats: () => splats.numSplats(),
      raycastSplat: (origin, direction) => handle.raycast(origin, direction),
      lastTap: () => context.onTap.lastTap,
      requestRender,
      isAnimating: () => state.frameRequested || state.tierCheckOwnsLoop,
      photoPhase: () => photo.phase(),
      baseFovDeg: () => state.baseFovDeg,
      get measuredFrameMs() {
        return context.tierDebugInfo.measuredFrameMs;
      },
      get measuredFrameMethod() {
        return context.tierDebugInfo.measuredFrameMethod;
      },
      get tierCheck() {
        return context.tierDebugInfo.tierCheck;
      },
      isTierFading: () => splats.isFading(),
      panels: () => context.panels.debugState(),
      ground: () => context.ground.debugState(),
      tierCheckRunning: () => state.tierCheckOwnsLoop,
      paused: () => state.paused,
      interactive: () => state.interactive,
      isSwaying: () => actions.isSwaying(),
      framingTargetShift: () => state.framingTargetShift.toArray(),
      pileSampleSize: () => (state.pilePoints ? state.pilePoints.length / 4 : 0),
      // The sampled pile (x,y,z,radius quadruples) the start framing was fitted to; the pick check reuses it.
      pilePoints: () => state.pilePoints,
    };
  }
}
