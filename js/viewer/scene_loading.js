// Loading scene.json, anchors.json and splat tier bytes (docs/SPEC.md 0.3.3). No three.js here.
// - Every URL inside a JSON file resolves relative to that JSON file's own URL.
// - Errors are thrown as ViewerLoadError carrying a contract fail reason; the coordinator emits them.
import { FAIL_REASON } from "../contracts.js";

/** A load failure tagged with the fail reason the viewer should emit. */
export class ViewerLoadError extends Error {
  constructor(reason, detail) {
    super(detail);
    this.reason = reason;
    this.detail = detail;
  }
}

/** Resolve `relativeUrl` against the URL of the JSON file that contained it. */
export function resolveAgainst(jsonUrl, relativeUrl) {
  return new URL(relativeUrl, new URL(jsonUrl, document.baseURI)).href;
}

async function fetchJson(url, signal, label) {
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (fetchError) {
    if (fetchError.name === "AbortError") throw fetchError;
    throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, `${label}: ${fetchError.message}`);
  }
  if (!response.ok) throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, `${label}: HTTP ${response.status} for ${url}`);
  try {
    return await response.json();
  } catch (parseError) {
    throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, `${label}: invalid JSON (${parseError.message})`);
  }
}

const isNumberPair = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const isVector3 = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** Fetch and check scene.json; returns it with tier, photo and poster URLs made absolute. */
export async function loadSceneDescription(sceneUrl, signal) {
  const scene = await fetchJson(sceneUrl, signal, "scene.json");
  const camera = scene.camera || {};
  const problems = [];
  if (typeof scene.frameVersion !== "string") problems.push("frameVersion");
  if (!Array.isArray(scene.tiers) || scene.tiers.length < 1 || scene.tiers.length > 2) problems.push("tiers (1 or 2)");
  if (!isVector3(scene.target)) problems.push("target");
  for (const key of ["azimuthDeg", "polarDeg", "distance"]) if (!isNumberPair(camera[key])) problems.push(`camera.${key}`);
  if (!camera.start || ![camera.start.azimuthDeg, camera.start.polarDeg, camera.start.distance].every(Number.isFinite)) problems.push("camera.start");
  if (!Number.isFinite(camera.fovDeg)) problems.push("camera.fovDeg");
  if (problems.length) throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, `scene.json: missing or invalid ${problems.join(", ")}`);

  return {
    ...scene,
    tiers: scene.tiers.map((tier) => ({ ...tier, absoluteUrl: resolveAgainst(sceneUrl, tier.url) })),
    photoViews: (scene.photoViews || []).map((photoView) => ({ ...photoView, absoluteImageUrl: resolveAgainst(sceneUrl, photoView.image) })),
  };
}

/**
 * Check an object in the anchors.json shape against the scene's frame (also used by setAnchors).
 * Returns { anchors, problem }: problem is null or { reason, detail }; anchors is [] when there is a
 * problem. Malformed anchors are dropped with a console warning; each kept anchor gets its `index`.
 */
export function checkAnchorsFile(anchorsFile, frameVersion) {
  if (!anchorsFile || typeof anchorsFile !== "object" || !Array.isArray(anchorsFile.anchors ?? [])) {
    return { anchors: [], problem: { reason: FAIL_REASON.LOAD_ERROR, detail: "anchors: not an anchors.json object" } };
  }
  if (anchorsFile.frameVersion !== frameVersion) {
    return {
      anchors: [],
      problem: {
        reason: FAIL_REASON.ANCHORS_FRAME_MISMATCH,
        detail: `anchors frameVersion "${anchorsFile.frameVersion}" differs from scene "${frameVersion}"`,
      },
    };
  }
  const anchors = (anchorsFile.anchors || []).filter((anchor) =>
    anchor && typeof anchor.toyId === "string" && isVector3(anchor.position) &&
    (Number.isFinite(anchor.radius) || isVector3(anchor.halfExtents)));
  const dropped = (anchorsFile.anchors || []).length - anchors.length;
  if (dropped) console.warn(`viewer: ignored ${dropped} malformed anchor(s)`);
  return { anchors: anchors.map((anchor, index) => ({ ...anchor, index })), problem: null };
}

/**
 * Fetch anchors.json and check its frame against the scene's.
 * Returns { anchors, problem } where problem is null or { reason, detail }; anchors is [] when there is a problem.
 */
export async function loadAnchors(anchorsUrl, frameVersion, signal) {
  if (!anchorsUrl) return { anchors: [], problem: null };
  let anchorsFile;
  try {
    anchorsFile = await fetchJson(anchorsUrl, signal, "anchors.json");
  } catch (loadError) {
    if (loadError.name === "AbortError") throw loadError;
    return { anchors: [], problem: { reason: loadError.reason, detail: loadError.detail } };
  }
  return checkAnchorsFile(anchorsFile, frameVersion);
}

/** Fetch a splat file as bytes, reporting { loaded, total } as it streams. */
export async function fetchSplatBytes(url, expectedBytes, onProgress, signal) {
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (fetchError) {
    if (fetchError.name === "AbortError") throw fetchError;
    throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, `splat: ${fetchError.message}`);
  }
  if (!response.ok) throw new ViewerLoadError(FAIL_REASON.LOAD_ERROR, `splat: HTTP ${response.status} for ${url}`);
  const total = Number(response.headers.get("content-length")) || expectedBytes || 0;
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    onProgress({ loaded: buffer.byteLength, total: total || buffer.byteLength });
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  onProgress({ loaded: 0, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress({ loaded, total: Math.max(total, loaded) });
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
