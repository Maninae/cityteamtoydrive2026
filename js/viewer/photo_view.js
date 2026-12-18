// "Real photo" view (docs/SPEC.md 0.1 and 0.3.4): glide the camera to a registered still's pose,
// cross-fade to the photo drawn as a camera-facing plane that exactly fills that pose's field of view,
// then let one finger pan and pinch/wheel zoom within the image. Zooming out past the fit exits.
//
// Pan and zoom never move the camera: they change the projection (a window over the image plane),
// so taps keep picking through the same ray the photo was taken along.
// Window maths in "tan units" (x / -z on the plane): image half-size (W, H); view half-size (w, h);
// view centre (cx, cy). P[0] = 1/w, P[5] = 1/h, P[8] = cx/w, P[9] = cy/h.
import * as THREE from "three";
import { CAMERA, PHOTO } from "./constants.js";
import { createGlide } from "./camera_rig.js";

const PHOTO_RENDER_ORDER = 5;
const { clamp, radToDeg, degToRad } = THREE.MathUtils;

/** Create the photo-view controller. `getCanvasCssSize` returns { width, height }. */
export function createPhotoView({ camera, scene, getCanvasCssSize, requestRender, reducedMotion }) {
  const textureLoader = new THREE.TextureLoader();
  const textureCache = new Map();
  let phase = "off";  // off | entering | on | exiting
  let active = null;  // { photoView, plane, material, returnState, glide, fade }
  let zoom = 1;
  const centreTan = new THREE.Vector2();
  let onFinishedExit = null;

  async function loadTexture(url) {
    if (!textureCache.has(url)) {
      const texture = await textureLoader.loadAsync(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      textureCache.set(url, texture);
    }
    return textureCache.get(url);
  }

  function imageHalfTan(photoView) {
    const halfHeight = Math.tan(degToRad(photoView.pose.fovYDeg) / 2);
    return { halfWidth: halfHeight * (photoView.width / photoView.height), halfHeight };
  }

  /** View half-size in tan units at the current zoom; zoom 1 fits the whole image in the canvas. */
  function viewHalfTan(photoView) {
    const { halfWidth, halfHeight } = imageHalfTan(photoView);
    const { width, height } = getCanvasCssSize();
    const canvasAspect = width / height;
    const fitHalfHeight = Math.max(halfHeight, halfWidth / canvasAspect);
    const viewHalfHeight = fitHalfHeight / zoom;
    return { viewHalfWidth: viewHalfHeight * canvasAspect, viewHalfHeight, halfWidth, halfHeight };
  }

  function clampCentre(photoView) {
    const { viewHalfWidth, viewHalfHeight, halfWidth, halfHeight } = viewHalfTan(photoView);
    const maxX = Math.max(0, halfWidth - viewHalfWidth);
    const maxY = Math.max(0, halfHeight - viewHalfHeight);
    centreTan.set(clamp(centreTan.x, -maxX, maxX), clamp(centreTan.y, -maxY, maxY));
  }

  /** Projection for the photo window; called by the coordinator instead of the orbit lens shift. */
  function applyProjection() {
    if (!active || phase === "entering" || phase === "exiting") return false;
    const { viewHalfWidth, viewHalfHeight } = viewHalfTan(active.photoView);
    const { width, height } = getCanvasCssSize();
    camera.aspect = width / height;
    camera.fov = radToDeg(2 * Math.atan(viewHalfHeight));
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] = centreTan.x / viewHalfWidth;
    camera.projectionMatrix.elements[9] = centreTan.y / viewHalfHeight;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    return true;
  }

  function makePlane(photoView, texture) {
    const { halfWidth, halfHeight } = imageHalfTan(photoView);
    const distance = PHOTO.PLANE_DISTANCE_M;
    const geometry = new THREE.PlaneGeometry(2 * halfWidth * distance, 2 * halfHeight * distance);
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false });
    const plane = new THREE.Mesh(geometry, material);
    const poseQuaternion = new THREE.Quaternion().fromArray(photoView.pose.quaternion);
    plane.quaternion.copy(poseQuaternion);
    plane.position.fromArray(photoView.pose.position).add(new THREE.Vector3(0, 0, -distance).applyQuaternion(poseQuaternion));
    plane.renderOrder = PHOTO_RENDER_ORDER;
    scene.add(plane);
    return { plane, material };
  }

  return {
    isActive: () => phase !== "off",
    /** Opacity of the photo plane now (0 when off): how much of the view the still covers. */
    coverage: () => (active ? active.material.opacity : 0),
    activeId: () => (phase === "on" || phase === "entering" ? active.photoView.id : null),
    phase: () => phase,
    applyProjection,

    /** Start entering. `returnState` = { position, target } to come back to. Resolves false if the image fails. */
    async enter(photoView, returnState, orbitTarget) {
      if (phase !== "off") return false;
      phase = "entering";
      let texture;
      try {
        texture = await loadTexture(photoView.absoluteImageUrl);
      } catch (imageError) {
        console.warn(`viewer: photo view "${photoView.id}" image failed to load`, imageError);
        phase = "off";
        return false;
      }
      if (phase !== "entering") return false;
      zoom = 1;
      centreTan.set(0, 0);
      const { plane, material } = makePlane(photoView, texture);
      const { halfWidth, halfHeight } = imageHalfTan(photoView);
      const { width, height } = getCanvasCssSize();
      const fitFovDeg = radToDeg(2 * Math.atan(Math.max(halfHeight, halfWidth / (width / height))));
      const now = performance.now();
      active = {
        photoView, plane, material, returnState,
        glide: createGlide({
          camera, target: orbitTarget,
          toPosition: new THREE.Vector3().fromArray(photoView.pose.position),
          toQuaternion: new THREE.Quaternion().fromArray(photoView.pose.quaternion),
          toFovDeg: fitFovDeg, durationMs: reducedMotion ? 0 : CAMERA.GLIDE_MS, now,
        }),
        fade: null,
      };
      requestRender();
      return true;
    },

    /** Start leaving; `done` runs once the camera is back on its orbit. */
    exit(orbitTarget, fovDeg, done) {
      if (phase === "off" || phase === "exiting") return false;
      phase = "exiting";
      onFinishedExit = done;
      zoom = 1;
      centreTan.set(0, 0);
      active.fade = { from: active.material.opacity, to: 0, startedAt: performance.now() };
      active.glide = null;
      active.exitGlideArgs = { orbitTarget, fovDeg };
      requestRender();
      return true;
    },

    /** Advance glide and fades; returns true while animating. */
    step(time) {
      if (!active) return false;
      if (phase === "entering") {
        if (active.glide && !active.glide.step(time)) return true;
        if (active.glide) {
          active.glide = null;
          active.fade = { from: 0, to: 1, startedAt: time };
          phase = "on";
        }
      }
      if (active.fade) {
        const progress = reducedMotion ? 1 : clamp((time - active.fade.startedAt) / PHOTO.CROSSFADE_MS, 0, 1);
        active.material.opacity = THREE.MathUtils.lerp(active.fade.from, active.fade.to, progress);
        if (progress < 1) return true;
        active.fade = null;
        if (phase === "exiting") {
          const { orbitTarget, fovDeg } = active.exitGlideArgs;
          active.glide = createGlide({
            camera, target: orbitTarget, toPosition: active.returnState.position.clone(), toQuaternion: null,
            toFovDeg: fovDeg, durationMs: reducedMotion ? 0 : CAMERA.GLIDE_MS, now: time,
          });
          camera.updateProjectionMatrix();
        }
      }
      if (phase === "exiting" && active.glide) {
        if (!active.glide.step(time)) return true;
        scene.remove(active.plane);
        active.plane.geometry.dispose();
        active.material.dispose();
        active = null;
        phase = "off";
        const done = onFinishedExit;
        onFinishedExit = null;
        done?.();
        return false;
      }
      return false;
    },

    /** Pan by a CSS-pixel drag delta. */
    panBy(deltaCssX, deltaCssY) {
      if (phase !== "on") return;
      const { viewHalfWidth, viewHalfHeight } = viewHalfTan(active.photoView);
      const { width, height } = getCanvasCssSize();
      centreTan.x -= (deltaCssX / width) * 2 * viewHalfWidth;
      centreTan.y += (deltaCssY / height) * 2 * viewHalfHeight;
      clampCentre(active.photoView);
      requestRender();
    },

    /** Multiply zoom by `factor`; returns "exit" when the visitor zoomed out past the fit. */
    zoomBy(factor) {
      if (phase !== "on") return null;
      // Below 1 the photo shrinks inside the canvas, which is the cue that letting go leaves.
      zoom = Math.min(zoom * factor, PHOTO.MAX_ZOOM);
      if (zoom <= PHOTO.EXIT_ZOOM) return "exit";
      clampCentre(active.photoView);
      requestRender();
      return null;
    },

    /** When a gesture ends zoomed out below the fit (but not past the exit), settle back to the fit. */
    settleZoom() {
      if (phase !== "on" || zoom >= 1) return;
      zoom = 1;
      clampCentre(active.photoView);
      requestRender();
    },

    dispose() {
      if (active) {
        scene.remove(active.plane);
        active.plane.geometry.dispose();
        active.material.dispose();
      }
      for (const texture of textureCache.values()) texture.dispose();
      textureCache.clear();
      active = null;
      phase = "off";
    },
  };
}
