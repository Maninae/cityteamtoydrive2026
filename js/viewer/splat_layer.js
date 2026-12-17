// The splat itself: one SparkRenderer, one active SplatMesh decoded from bytes we fetched ourselves
// (so progress and HTTP errors are ours), a cross-fade when a second tier replaces the first, and the
// splat raycast used by picking. The splat is already in the scene frame: no transform is applied.
// - After an upgrade the first tier's mesh is kept off-scene as the standby until the second tier's check
//   settles: stepDown() cross-fades back to it with no re-download, releaseStandby() frees it, and
//   revertToStandbyNow() swaps back at once (a context lost during the check) so a restore rebuilds the first tier.
// - Whatever tier a context restore rebuilds is the one whose bytes are active; a step-down drops the second's.
// - upgradeTo() gives up (disposing its decoded mesh) when the layer changed under its decode: cancelled, a context
//   rebuild swapped the active mesh, or the layer was disposed. It never adds a mesh after dispose().
// - Each mesh carries its tier file name in `userData.tierFileName` (dev pages and tests tell tiers apart by it).
import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import { FAIL_REASON } from "../contracts.js";
import { PICK, RENDER, TIERS } from "./constants.js";
import { ViewerLoadError } from "./scene_loading.js";

/** One SparkRenderer with the viewer's blur settings. */
function createSparkRenderer(renderer, onDirty) {
  return new SparkRenderer({ renderer, onDirty, preBlurAmount: RENDER.SPLAT_PRE_BLUR_AMOUNT, blurAmount: RENDER.SPLAT_BLUR_AMOUNT });
}

/** Create the splat layer in `scene`. `onDirty` is Spark's on-demand repaint hook. */
export function createSplatLayer({ scene, renderer, onDirty }) {
  let spark = createSparkRenderer(renderer, onDirty);
  scene.add(spark);
  let activeMesh = null;
  let activeBytes = null;
  let fade = null;  // { incoming, outgoing, startedAt, keepOutgoing }
  let standby = null;  // { mesh, bytes }: the tier we upgraded from, off-scene, until the check settles
  let disposed = false;
  let rebuildGeneration = 0;  // a newer restore supersedes a rebuild still decoding
  const raycaster = new THREE.Raycaster();

  async function decode(bytes, fileName) {
    const mesh = new SplatMesh({ fileBytes: bytes, fileName, raycastable: true, minRaycastOpacity: PICK.MIN_RAYCAST_OPACITY });
    try {
      await mesh.initialized;
    } catch (decodeError) {
      mesh.dispose();
      throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, `splat decode: ${decodeError?.message || decodeError}`);
    }
    if (!mesh.numSplats) {
      mesh.dispose();
      throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, "splat decode: file holds no splats");
    }
    mesh.userData.tierFileName = fileName;
    return mesh;
  }

  /** Start a cross-fade from the active mesh to `incoming`; the outgoing mesh is disposed at the end unless kept. */
  function startFade(incoming, time, keepOutgoing) {
    incoming.opacity = 0;
    scene.add(incoming);
    fade = { incoming, outgoing: activeMesh, startedAt: time, keepOutgoing };
    activeMesh = incoming;
    onDirty();
  }

  /** Remove and dispose every mesh in `meshes` once each. */
  function disposeMeshes(meshes) {
    for (const mesh of new Set(meshes.filter(Boolean))) {
      scene.remove(mesh);
      mesh.dispose();
    }
  }

  return {
    /** Decode and show the first tier immediately. */
    async showFirst(bytes, fileName) {
      activeMesh = await decode(bytes, fileName);
      activeBytes = { bytes, fileName };
      scene.add(activeMesh);
      onDirty();
    },
    /**
     * Decode a better tier and cross-fade to it so nothing jumps; the tier it replaces becomes the standby.
     * Returns true once the cross-fade started; false (decoded mesh disposed, nothing changed) when `isCancelled()`
     * turned true, the active mesh changed, or the layer was disposed while decoding. Decode errors throw.
     */
    async upgradeTo(bytes, fileName, { isCancelled = () => false } = {}) {
      const meshBefore = activeMesh;
      const incoming = await decode(bytes, fileName);
      if (disposed || !meshBefore || activeMesh !== meshBefore || isCancelled()) {
        incoming.dispose();
        return false;
      }
      standby = { mesh: activeMesh, bytes: activeBytes };
      // Timed from now, not from before the decode, so the whole cross-fade is seen.
      startFade(incoming, performance.now(), true);
      activeBytes = { bytes, fileName };
      return true;
    },
    /** Cross-fade back to the standby tier; the upgraded mesh is disposed when the fade ends and its bytes dropped. */
    stepDown(time = performance.now()) {
      if (!standby?.mesh) return false;
      if (fade) this.step(Infinity);
      const { mesh, bytes } = standby;
      standby = null;
      startFade(mesh, time, false);
      activeBytes = bytes;
      return true;
    },
    /** Back to the standby tier at once, no cross-fade: the upgraded mesh is disposed and its bytes dropped. */
    revertToStandbyNow() {
      if (!standby?.mesh) return false;
      if (fade) this.step(Infinity);
      const upgradedMesh = activeMesh;
      activeMesh = standby.mesh;
      activeMesh.opacity = 1;
      activeBytes = standby.bytes;
      standby = null;
      scene.add(activeMesh);
      disposeMeshes([upgradedMesh]);
      onDirty();
      return true;
    },
    /** Free the standby tier (the upgrade was kept). */
    releaseStandby() {
      if (!standby) return;
      if (fade) this.step(Infinity);
      disposeMeshes([standby.mesh]);
      standby = null;
    },
    isFading: () => fade !== null,
    /** Advance the cross-fade; returns true while still animating. */
    step(time) {
      if (!fade) return false;
      const progress = Math.min(1, Math.max(0, (time - fade.startedAt) / TIERS.CROSSFADE_MS));
      fade.incoming.opacity = progress;
      if (progress < 1) return true;
      scene.remove(fade.outgoing);
      if (!fade.keepOutgoing) fade.outgoing.dispose();
      fade = null;
      return false;
    },
    /** Nearest splat surface along `ray`: { distance, point } or null. */
    raycast(ray) {
      if (!activeMesh) return null;
      raycaster.ray.copy(ray);
      raycaster.near = 0;
      raycaster.far = Infinity;
      const hits = raycaster.intersectObject(activeMesh, false);
      return hits.length ? { distance: hits[0].distance, point: hits[0].point.clone() } : null;
    },
    numSplats: () => activeMesh?.numSplats ?? 0,
    setVisible(visible) {
      if (activeMesh) activeMesh.visible = visible;
    },
    /**
     * After a WebGL context restore: rebuild Spark's GPU state from the bytes we still hold.
     * Returns true when this rebuild finished as the latest; false (its mesh disposed, nothing added) when a newer
     * rebuild started or the layer was disposed while it decoded.
     */
    async rebuildAfterContextRestore() {
      const generation = ++rebuildGeneration;
      const superseded = () => disposed || generation !== rebuildGeneration;
      if (fade) this.step(Infinity);
      this.releaseStandby();
      if (activeMesh) {
        scene.remove(activeMesh);
        activeMesh.dispose();
        activeMesh = null;
      }
      scene.remove(spark);
      spark.dispose();
      spark = createSparkRenderer(renderer, onDirty);
      scene.add(spark);
      if (activeBytes) {
        let rebuilt;
        try {
          rebuilt = await decode(activeBytes.bytes, activeBytes.fileName);
        } catch (decodeError) {
          if (superseded()) return false;
          throw decodeError;
        }
        if (superseded()) {
          rebuilt.dispose();
          return false;
        }
        activeMesh = rebuilt;
        scene.add(activeMesh);
      }
      onDirty();
      return true;
    },
    dispose() {
      disposed = true;
      disposeMeshes([fade?.incoming, fade?.outgoing, activeMesh, standby?.mesh]);
      fade = null;
      standby = null;
      scene.remove(spark);
      spark.dispose();
      activeMesh = null;
      activeBytes = null;
    },
  };
}
