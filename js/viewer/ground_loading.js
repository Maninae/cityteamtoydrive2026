// The optional `ground` entry of scene.json (docs/SPEC.md 0.3.3): check and normalise it, and bake the footprint
// distance field the ground shader reads. No three.js here, no fetch: the layer decodes the texture itself.
// - The ground is an enhancement: a missing entry means no ground and no problem; a malformed one means no ground
//   and one problem string (the layer logs it once). Never a `fail` event, never a thrown error.
// - Distances are measured in the floor plane (x, z) to the footprint polygon: positive outside, negative inside.
import { resolveAgainst } from "./scene_loading.js";
import { GROUND } from "./constants.js";

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isPointXZ = (value) => Array.isArray(value) && value.length === 2 && value.every(isFiniteNumber);

/** Signed distance (metres) from (x, z) to the polygon's boundary: negative inside, positive outside. */
export function signedDistanceToPolygon(x, z, polygon) {
  let nearestSquared = Infinity;
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const [startX, startZ] = polygon[previous];
    const [endX, endZ] = polygon[index];
    const edgeX = endX - startX;
    const edgeZ = endZ - startZ;
    const along = Math.min(1, Math.max(0, ((x - startX) * edgeX + (z - startZ) * edgeZ) / (edgeX * edgeX + edgeZ * edgeZ || 1)));
    const offsetX = x - (startX + along * edgeX);
    const offsetZ = z - (startZ + along * edgeZ);
    nearestSquared = Math.min(nearestSquared, offsetX * offsetX + offsetZ * offsetZ);
    // Even-odd rule: count edges crossed by a ray toward -x.
    if ((startZ > z) !== (endZ > z) && x < startX + ((z - startZ) * edgeX) / edgeZ) inside = !inside;
  }
  const distance = Math.sqrt(nearestSquared);
  return inside ? -distance : distance;
}

/**
 * The floor rectangle the ground covers: the footprint's bounding box grown by the fade end plus a margin, so the
 * plane's own edge always lies where the ground has already faded to the clear colour.
 * Returns { minX, minZ, sizeX, sizeZ }.
 */
export function groundRectangle(footprint, fadeEndM, marginM = GROUND.EDGE_MARGIN_M) {
  const xs = footprint.map(([x]) => x);
  const zs = footprint.map(([, z]) => z);
  const grow = fadeEndM + marginM;
  const minX = Math.min(...xs) - grow;
  const minZ = Math.min(...zs) - grow;
  return { minX, minZ, sizeX: Math.max(...xs) + grow - minX, sizeZ: Math.max(...zs) + grow - minZ };
}

/**
 * Footprint distance sampled at texel centres over `rectangle`, encoded linearly from [minM, maxM] to 0..255 (one
 * byte per texel, row 0 at minZ). Bilinear filtering of this field is smooth enough for the fade and the contact
 * shadow, and an 8-bit red texture filters on every WebGL2 device (float textures may not).
 */
export function bakeDistanceField(footprint, rectangle, resolution, minM, maxM) {
  const field = new Uint8Array(resolution * resolution);
  for (let row = 0; row < resolution; row += 1) {
    const z = rectangle.minZ + ((row + 0.5) / resolution) * rectangle.sizeZ;
    for (let column = 0; column < resolution; column += 1) {
      const x = rectangle.minX + ((column + 0.5) / resolution) * rectangle.sizeX;
      const distance = signedDistanceToPolygon(x, z, footprint);
      field[row * resolution + column] = Math.round(255 * Math.min(1, Math.max(0, (distance - minM) / (maxM - minM))));
    }
  }
  return field;
}

// A bare file name beside scene.json: no folder separators, no scheme or drive colon, not "." or "..".
const NOT_A_BARE_FILE_NAME = /[/\\:]|^\.{1,2}$/;

/** Why a ground entry cannot be used, or null. */
function groundProblem(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "is not an object";
  if (typeof entry.texture !== "string" || !entry.texture || NOT_A_BARE_FILE_NAME.test(entry.texture)) return "texture is not a bare file name";
  if (!(isFiniteNumber(entry.metresPerTile) && entry.metresPerTile > 0)) return "metresPerTile is not a positive number";
  if (!entry.plane || !isFiniteNumber(entry.plane.height)) return "plane.height is not a number";
  if (entry.plane.slope !== undefined && !isPointXZ(entry.plane.slope)) return "plane.slope is not [dy/dx, dy/dz]";
  if (!Array.isArray(entry.footprint) || entry.footprint.length < 3 || entry.footprint.length > GROUND.MAX_FOOTPRINT_POINTS
    || !entry.footprint.every(isPointXZ)) return `footprint is not 3 to ${GROUND.MAX_FOOTPRINT_POINTS} [x, z] points`;
  const fade = entry.fade;
  if (!fade || !isFiniteNumber(fade.start) || !isFiniteNumber(fade.end) || !(fade.start >= 0 && fade.end > fade.start)) {
    return "fade is not { start >= 0, end > start }";
  }
  const shadow = entry.contactShadow;
  if (shadow !== undefined && shadow !== null && !(isFiniteNumber(shadow?.width) && shadow.width > 0
    && isFiniteNumber(shadow.strength) && shadow.strength >= 0 && shadow.strength <= 1)) {
    return "contactShadow is not { width > 0, strength 0..1 }";
  }
  if (entry.gain !== undefined && !(Array.isArray(entry.gain) && entry.gain.length === 3
    && entry.gain.every((value) => isFiniteNumber(value) && value >= 0))) return "gain is not three numbers >= 0";
  return null;
}

/**
 * Check scene.json's `ground` entry. Returns { ground, problem }: ground is null (absent or unusable) or the
 * normalised entry with `textureUrl` resolved against scene.json; problem is null or one string to log.
 */
export function checkGroundEntry(entry, sceneUrl) {
  if (entry === undefined || entry === null) return { ground: null, problem: null };
  const problem = groundProblem(entry);
  if (problem) return { ground: null, problem: `ground: ${problem}; drawing no ground` };
  return {
    ground: {
      textureUrl: resolveAgainst(sceneUrl, entry.texture),
      metresPerTile: entry.metresPerTile,
      height: entry.plane.height,
      slope: entry.plane.slope ? [...entry.plane.slope] : [0, 0],
      footprint: entry.footprint.map((point) => [...point]),
      fadeStartM: entry.fade.start,
      fadeEndM: entry.fade.end,
      contactWidthM: entry.contactShadow ? entry.contactShadow.width : 1,
      contactStrength: entry.contactShadow ? entry.contactShadow.strength : 0,
      gain: entry.gain ? [...entry.gain] : [1, 1, 1],
    },
    problem: null,
  };
}
