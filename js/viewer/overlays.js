// Everything the viewer draws besides the splat: the highlight ring at the focused or tapped anchor,
// optional label dots on every anchor, author-mode anchor volumes and the author-mode selected volume.
// All drawn inside the canvas.
import * as THREE from "three";
import { OVERLAY } from "./constants.js";

const RING_TEXTURE_SIZE = 128;
const DOT_TEXTURE_SIZE = 64;
// Overlays draw after the splat and ignore depth, so they are never hidden inside it.
const OVERLAY_RENDER_ORDER = 10;

function makeSoftRingTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = RING_TEXTURE_SIZE;
  const context = canvas.getContext("2d");
  const centre = RING_TEXTURE_SIZE / 2;
  const gradient = context.createRadialGradient(centre, centre, centre * 0.55, centre, centre, centre);
  gradient.addColorStop(0, "rgba(255,255,255,0)");
  gradient.addColorStop(0.45, "rgba(255,255,255,0.95)");
  gradient.addColorStop(0.6, "rgba(255,255,255,0.95)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, RING_TEXTURE_SIZE, RING_TEXTURE_SIZE);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeDotTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = DOT_TEXTURE_SIZE;
  const context = canvas.getContext("2d");
  const centre = DOT_TEXTURE_SIZE / 2;
  context.fillStyle = "rgba(0,0,0,0.55)";
  context.beginPath();
  context.arc(centre, centre, centre * 0.95, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = OVERLAY.LABEL_DOT_COLOR;
  context.beginPath();
  context.arc(centre, centre, centre * 0.6, 0, Math.PI * 2);
  context.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const anchorWorldRadius = (anchor) => anchor.radius ?? Math.max(...anchor.halfExtents);

/** Create the overlay layer; returns methods the coordinator calls. `requestRender` repaints on demand. */
export function createOverlays(scene, requestRender) {
  const group = new THREE.Group();
  group.renderOrder = OVERLAY_RENDER_ORDER;
  scene.add(group);
  const disposables = [];

  const ringTexture = makeSoftRingTexture();
  const ringMaterial = new THREE.SpriteMaterial({ map: ringTexture, color: OVERLAY.RING_COLOR, depthTest: false, depthWrite: false, transparent: true, opacity: 0 });
  const ring = new THREE.Sprite(ringMaterial);
  ring.renderOrder = OVERLAY_RENDER_ORDER;
  ring.visible = false;
  group.add(ring);
  disposables.push(ringTexture, ringMaterial);
  let ringFade = null;  // { from, to, startedAt }
  let highlightedAnchor = null;

  const dotTexture = makeDotTexture();
  const dotMaterial = new THREE.SpriteMaterial({ map: dotTexture, depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false });
  const dotGroup = new THREE.Group();
  dotGroup.visible = false;
  group.add(dotGroup);
  disposables.push(dotTexture, dotMaterial);

  const volumeGroup = new THREE.Group();
  volumeGroup.visible = false;
  group.add(volumeGroup);
  const volumeMaterial = new THREE.LineBasicMaterial({ color: OVERLAY.AUTHOR_VOLUME_COLOR, transparent: true, opacity: OVERLAY.AUTHOR_VOLUME_OPACITY, depthTest: false });
  disposables.push(volumeMaterial);

  // The selected volume (author mode): brighter lines plus a translucent fill, shown with the volumes.
  const selectedGroup = new THREE.Group();
  volumeGroup.add(selectedGroup);
  const selectedLineMaterial = new THREE.LineBasicMaterial({ color: OVERLAY.AUTHOR_SELECTED_COLOR, depthTest: false, depthWrite: false });
  const selectedFillMaterial = new THREE.MeshBasicMaterial({ color: OVERLAY.AUTHOR_SELECTED_COLOR, transparent: true, opacity: OVERLAY.AUTHOR_SELECTED_FILL_OPACITY, depthTest: false, depthWrite: false });
  disposables.push(selectedLineMaterial, selectedFillMaterial);

  function clearGroup(targetGroup) {
    for (const child of [...targetGroup.children]) {
      if (child === selectedGroup) continue;
      targetGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
    }
  }

  /** Line geometry and solid geometry of one anchor's volume, centred on the origin. */
  function volumeGeometries(anchor) {
    if (anchor.halfExtents) {
      const box = new THREE.BoxGeometry(...anchor.halfExtents.map((half) => half * 2));
      return { lines: new THREE.EdgesGeometry(box), solid: box };
    }
    const sphere = new THREE.SphereGeometry(anchor.radius, 20, 14);
    return { lines: new THREE.WireframeGeometry(new THREE.SphereGeometry(anchor.radius, 12, 8)), solid: sphere };
  }

  return {
    /** Rebuild dots and author volumes for a new anchor list. */
    setAnchors(anchors) {
      clearGroup(dotGroup);
      clearGroup(volumeGroup);
      for (const anchor of anchors) {
        const dot = new THREE.Sprite(dotMaterial);
        dot.position.fromArray(anchor.position);
        dot.scale.setScalar(OVERLAY.LABEL_DOT_SCREEN_SIZE);
        dot.renderOrder = OVERLAY_RENDER_ORDER;
        dotGroup.add(dot);
        const { lines, solid } = volumeGeometries(anchor);
        solid.dispose();
        const volume = new THREE.LineSegments(lines, volumeMaterial);
        volume.position.fromArray(anchor.position);
        volume.renderOrder = OVERLAY_RENDER_ORDER;
        volumeGroup.add(volume);
      }
      requestRender();
    },
    setLabelsVisible(visible) {
      dotGroup.visible = Boolean(visible);
      requestRender();
    },
    /** Draw one anchor as selected (author mode), or none with null. */
    setSelected(anchor) {
      for (const child of [...selectedGroup.children]) {
        selectedGroup.remove(child);
        child.geometry.dispose();
      }
      if (anchor) {
        const { lines, solid } = volumeGeometries(anchor);
        const outline = new THREE.LineSegments(lines, selectedLineMaterial);
        const fill = new THREE.Mesh(solid, selectedFillMaterial);
        outline.renderOrder = OVERLAY_RENDER_ORDER + 1;
        fill.renderOrder = OVERLAY_RENDER_ORDER;
        selectedGroup.position.fromArray(anchor.position);
        selectedGroup.add(fill, outline);
      }
      requestRender();
    },
    setVolumesVisible(visible) {
      volumeGroup.visible = Boolean(visible);
      requestRender();
    },
    /** Show the soft ring at one anchor (or hide it with null). */
    highlight(anchor, time = performance.now()) {
      highlightedAnchor = anchor;
      if (anchor) {
        ring.position.fromArray(anchor.position);
        ring.scale.setScalar(anchorWorldRadius(anchor) * OVERLAY.RING_SCALE_PER_RADIUS);
        ring.visible = true;
      }
      ringFade = { from: ringMaterial.opacity, to: anchor ? 1 : 0, startedAt: time };
      requestRender();
    },
    highlightedAnchor: () => highlightedAnchor,
    /** Advance fades; returns true while still animating. */
    step(time) {
      if (!ringFade) return false;
      const progress = Math.min(1, (time - ringFade.startedAt) / OVERLAY.RING_FADE_MS);
      ringMaterial.opacity = ringFade.from + (ringFade.to - ringFade.from) * progress;
      if (progress >= 1) {
        if (ringFade.to === 0) ring.visible = false;
        ringFade = null;
        return false;
      }
      return true;
    },
    setVisible(visible) {
      group.visible = visible;
    },
    dispose() {
      this.setSelected(null);
      clearGroup(dotGroup);
      clearGroup(volumeGroup);
      scene.remove(group);
      for (const item of disposables) item.dispose();
    },
  };
}
