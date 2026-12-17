// Loading the optional panels file named by scene.json's `panels` field (docs/SPEC.md 0.3.3). No three.js here.
// Panels are an enhancement: every problem (no field, HTTP error, bad JSON, another frameVersion) ends in an empty
// list and at most one console warning, never a `fail` event and never a thrown error.
// - The panels file resolves against scene.json's URL; each panel's `image` resolves against the panels file's URL.
// - A malformed panel is dropped (one warning for all of them); the rest are kept.
import { resolveAgainst } from "./scene_loading.js";

const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const CORNER_COUNT = 4;
const isVector3 = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** Twice the area of the quad (length of the diagonals' cross product); 0 for a degenerate quad. */
function quadAreaTimesTwo([topLeft, topRight, bottomRight, bottomLeft]) {
  const diagonalA = bottomRight.map((value, axis) => value - topLeft[axis]);
  const diagonalB = topRight.map((value, axis) => value - bottomLeft[axis]);
  const cross = [
    diagonalA[1] * diagonalB[2] - diagonalA[2] * diagonalB[1],
    diagonalA[2] * diagonalB[0] - diagonalA[0] * diagonalB[2],
    diagonalA[0] * diagonalB[1] - diagonalA[1] * diagonalB[0],
  ];
  return Math.hypot(...cross);
}

/** One panel entry checked and normalised, or null when it is malformed. */
function normalisePanel(entry, panelsUrl) {
  if (!entry || typeof entry !== "object" || typeof entry.id !== "string") return null;
  if (!(entry.toyId === null || entry.toyId === undefined || typeof entry.toyId === "string")) return null;
  if (!Array.isArray(entry.corners) || entry.corners.length !== CORNER_COUNT || !entry.corners.every(isVector3)) return null;
  if (!(entry.image === null || entry.image === undefined || (typeof entry.image === "string" && entry.image))) return null;
  if (typeof entry.color !== "string" || !COLOR_PATTERN.test(entry.color)) return null;
  if (!(quadAreaTimesTwo(entry.corners) > 0)) return null;
  return {
    id: entry.id,
    toyId: entry.toyId ?? null,
    corners: entry.corners.map((corner) => [...corner]),
    imageUrl: entry.image ? resolveAgainst(panelsUrl, entry.image) : null,
    color: entry.color,
    doubleSided: entry.doubleSided === true,
  };
}

/**
 * Check an object in the panels-file shape against the scene's frame.
 * Returns { panels, problem }: problem is null or a string (the caller logs it once). A refused file (not an object,
 * another frameVersion) gives panels []; malformed entries only are dropped and the rest kept.
 */
export function checkPanelsFile(panelsFile, frameVersion, panelsUrl) {
  if (!panelsFile || typeof panelsFile !== "object" || !Array.isArray(panelsFile.panels)) {
    return { panels: [], problem: "panels file is not an object with a panels list" };
  }
  if (panelsFile.frameVersion !== frameVersion) {
    return { panels: [], problem: `panels frameVersion "${panelsFile.frameVersion}" differs from scene "${frameVersion}"` };
  }
  const panels = panelsFile.panels.map((entry) => normalisePanel(entry, panelsUrl)).filter(Boolean);
  const dropped = panelsFile.panels.length - panels.length;
  return { panels, problem: dropped ? `ignored ${dropped} malformed panel(s)` : null };
}

/**
 * Fetch and check the panels file a scene names. Never throws (an abort resolves to no panels).
 * Returns { panels, panelsUrl, problem }: panelsUrl is null when the scene names none; problem is null or a string.
 */
export async function loadPanelsFile(sceneDescription, sceneUrl, signal) {
  if (typeof sceneDescription.panels !== "string" || !sceneDescription.panels) return { panels: [], panelsUrl: null, problem: null };
  const panelsUrl = resolveAgainst(sceneUrl, sceneDescription.panels);
  let panelsFile;
  try {
    const response = await fetch(panelsUrl, { signal });
    if (!response.ok) return { panels: [], panelsUrl, problem: `panels: HTTP ${response.status} for ${panelsUrl}` };
    panelsFile = await response.json();
  } catch (loadError) {
    const problem = loadError.name === "AbortError" ? null : `panels: ${loadError.message}`;
    return { panels: [], panelsUrl, problem };
  }
  const { panels, problem } = checkPanelsFile(panelsFile, sceneDescription.frameVersion, panelsUrl);
  return { panels, panelsUrl, problem: problem && `panels: ${problem}` };
}
