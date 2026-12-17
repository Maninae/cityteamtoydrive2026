// Panels: flat quads textured with a real photo of a box face (or a plain colour), placed on that face in the scene
// frame and drawn with the splats. Loaded after the first tier is drawn; never a reason for the viewer to fail.
// - Depth: panels are opaque and write depth, so three draws them in its opaque pass, before Spark's one transparent
//   SparkRenderer mesh (depthTest on, depthWrite off). Splats whose centres lie behind a panel fail the depth test;
//   splats in front blend over it. Each panel is lifted PANEL.SURFACE_LIFT_M along its front normal (see constants).
// - Colour: unlit MeshBasicMaterial, sRGB texture, toneMapped false. With the renderer's sRGB output this returns
//   the file's own values, as Spark returns its splats' stored colours (its encodeLinear is off for sRGB output).
// - Front face: the side from which the image reads unmirrored, i.e. where corners TL, TR, BR, BL run clockwise on
//   screen. Single-sided panels are culled (and not pickable) from behind.
// - Independent of the splat tier: tier cross-fades, step-downs and their opacity never touch panels. Panels never
//   fade; the plain colour shows until the photo has decoded, then the photo replaces it in one frame.
// - Context loss: nothing to do here. three r180 re-initialises on restore and re-uploads every texture and
//   geometry it still holds the source of on the next render; the images and arrays stay in memory.
import * as THREE from "three";
import { PANEL } from "./constants.js";
import { loadPanelsFile } from "./panel_loading.js";

/**
 * Geometry for one quad: a GRID_SEGMENTS x GRID_SEGMENTS grid placed bilinearly between the corners (TL, TR, BR, BL
 * of the image), with UVs straight from the image, lifted `liftMetres` along the front normal.
 * The texture keeps three's default flipY, so the image's top row is at uv.y = 1.
 */
export function buildPanelGeometry(corners, liftMetres = PANEL.SURFACE_LIFT_M, segments = PANEL.GRID_SEGMENTS) {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners.map((corner) => new THREE.Vector3().fromArray(corner));
  // Front normal from the diagonals (robust for a quad that is not a parallelogram).
  const frontNormal = new THREE.Vector3().subVectors(bottomRight, topLeft)
    .cross(new THREE.Vector3().subVectors(topRight, bottomLeft)).normalize();
  const lift = frontNormal.clone().multiplyScalar(liftMetres);
  const positions = [];
  const uvs = [];
  const point = new THREE.Vector3();
  for (let row = 0; row <= segments; row += 1) {
    const down = row / segments;
    for (let column = 0; column <= segments; column += 1) {
      const across = column / segments;
      point.set(0, 0, 0)
        .addScaledVector(topLeft, (1 - across) * (1 - down))
        .addScaledVector(topRight, across * (1 - down))
        .addScaledVector(bottomRight, across * down)
        .addScaledVector(bottomLeft, (1 - across) * down)
        .add(lift);
      positions.push(point.x, point.y, point.z);
      uvs.push(across, 1 - down);
    }
  }
  const indices = [];
  const vertexAt = (row, column) => row * (segments + 1) + column;
  for (let row = 0; row < segments; row += 1) {
    for (let column = 0; column < segments; column += 1) {
      const upperLeft = vertexAt(row, column);
      const upperRight = vertexAt(row, column + 1);
      const lowerRight = vertexAt(row + 1, column + 1);
      const lowerLeft = vertexAt(row + 1, column);
      // Counter-clockwise seen from the front normal's side: three's front face.
      indices.push(upperLeft, lowerLeft, lowerRight, upperLeft, lowerRight, upperRight);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Decode one panel image; rejects on an HTTP error or a broken file. */
async function decodePanelImage(imageUrl) {
  const image = new Image();
  image.decoding = "async";
  image.src = imageUrl;
  await image.decode();
  return image;
}

/** The photo as an sRGB texture with mipmaps and anisotropic filtering capped by the device. */
function makePanelTexture(image, renderer) {
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = Math.min(PANEL.MAX_ANISOTROPY, renderer.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
  return texture;
}

/**
 * Create the (empty) panel layer in `scene`. Call load() once after the first tier is drawn.
 * Returns { load, raycast, dispose, debugState }.
 */
export function createPanelLayer({ scene, renderer, requestRender }) {
  const group = new THREE.Group();
  group.name = "panels";
  scene.add(group);
  const entries = [];  // { panel, mesh, texture }
  const loadAbort = new AbortController();
  const raycaster = new THREE.Raycaster();
  const status = { panelsUrl: null, problem: null, imagesLoaded: 0, imagesFailed: 0, loadStarted: false, loadSettled: false };
  let disposed = false;

  function addPanelMesh(panel) {
    const material = new THREE.MeshBasicMaterial({
      color: panel.color,
      side: panel.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(buildPanelGeometry(panel.corners), material);
    mesh.name = `panel:${panel.id}`;
    mesh.userData.panel = panel;
    group.add(mesh);
    const entry = { panel, mesh, texture: null };
    entries.push(entry);
    return entry;
  }

  async function attachImage(entry) {
    let image;
    try {
      image = await decodePanelImage(entry.panel.imageUrl);
    } catch (imageError) {
      if (disposed) return;
      status.imagesFailed += 1;
      console.warn(`viewer: panel "${entry.panel.id}" image failed to load; showing its colour`, imageError);
      return;
    }
    if (disposed) return;
    entry.texture = makePanelTexture(image, renderer);
    entry.mesh.material.map = entry.texture;
    entry.mesh.material.color.set(0xffffff);
    entry.mesh.material.needsUpdate = true;
    status.imagesLoaded += 1;
    requestRender();
  }

  return {
    /** Fetch the panels file the scene names, add a mesh per panel (colour first), then each photo. Never throws. */
    async load(sceneDescription, sceneUrl) {
      if (status.loadStarted || disposed) return;
      status.loadStarted = true;
      try {
        const { panels, panelsUrl, problem } = await loadPanelsFile(sceneDescription, sceneUrl, loadAbort.signal);
        Object.assign(status, { panelsUrl, problem });
        if (disposed) return;
        if (problem) console.warn(`viewer: ${problem}${panels.length ? "" : "; drawing no panels"}`);
        const added = panels.map(addPanelMesh);
        if (added.length) requestRender();
        await Promise.all(added.filter((entry) => entry.panel.imageUrl).map(attachImage));
      } finally {
        status.loadSettled = true;
      }
    },
    /** Nearest panel face along `ray` (front faces only for single-sided panels): { distance, point, panel } or null. */
    raycast(ray) {
      if (!entries.length) return null;
      raycaster.ray.copy(ray);
      raycaster.near = 0;
      raycaster.far = Infinity;
      const hits = raycaster.intersectObjects(entries.map((entry) => entry.mesh), false);
      return hits.length ? { distance: hits[0].distance, point: hits[0].point.clone(), panel: hits[0].object.userData.panel } : null;
    },
    dispose() {
      disposed = true;
      loadAbort.abort();
      for (const { mesh, texture } of entries) {
        mesh.geometry.dispose();
        mesh.material.dispose();
        texture?.dispose();
      }
      entries.length = 0;
      scene.remove(group);
    },
    /** Dev pages and tests: what the layer holds. */
    debugState: () => ({ ...status, ids: entries.map((entry) => entry.panel.id), meshes: entries.map((entry) => entry.mesh), group }),
  };
}
