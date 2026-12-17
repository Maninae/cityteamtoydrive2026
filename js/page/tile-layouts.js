// Pure geometry for the story's tiles: given tiles and a field size, where each tile goes and where the
// group labels sit. No DOM access, so every layout is cheap to compute and easy to test.
// - A layout is { width, height, tiles: Map(tileKey -> { x, y, size, z, group }), labels: [{ key, x, y, width, height, count, name }] }.
// - Labels never truncate: a long name wraps inside the label column, and its row grows to fit.

const TILE_GAP_FRACTION = 0.12;    // gap between tiles as a share of the tile pitch
const ROW_GAP_FRACTION = 0.35;     // gap between group rows as a share of the tile pitch
const MIN_ROW_GAP = 4;
const LABEL_GAP = 14;              // px between the label column and the squares
const MIN_TILE = 8;
const MAX_TILE = 120;
const STACK_OFFSET_FRACTION = 0.07;   // each extra copy of a product shifts by this share of the pitch
const MAX_VISIBLE_STACK = 3;

/** Dense grid filling the field, tiles in the given order, centred. */
export function mosaicLayout(tiles, width, height) {
  const count = tiles.length;
  let best = { size: 0, columns: 1 };
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns);
    const size = Math.min(width / columns, height / rows, MAX_TILE);
    if (size > best.size) best = { size, columns };
  }
  const pitch = Math.floor(best.size);
  const rows = Math.ceil(count / best.columns);
  const offsetX = (width - best.columns * pitch) / 2;
  const offsetY = (height - rows * pitch) / 2;
  const placed = new Map();
  tiles.forEach((tile, index) => {
    placed.set(tile.key, {
      x: offsetX + (index % best.columns) * pitch,
      y: offsetY + Math.floor(index / best.columns) * pitch,
      size: pitch * (1 - TILE_GAP_FRACTION),
      z: 0,
      group: null,
    });
  });
  return { width, height, tiles: placed, labels: [] };
}

const rowGap = (pitch) => Math.max(MIN_ROW_GAP, Math.round(pitch * ROW_GAP_FRACTION));

/** Height of every group row at one tile pitch: the taller of its squares and its (possibly wrapped) label. */
function rowHeights(groups, tileArea, pitch, labelHeights) {
  const columns = Math.max(1, Math.floor(tileArea / pitch));
  return groups.map((group, index) => Math.max(Math.ceil(group.units.length / columns) * pitch, labelHeights[index]));
}

/**
 * One row per group, in the given order: a label column (count, then name) on the left and the group's
 * squares flowing in rows to the right, like a bar chart drawn with the toys themselves.
 * groups: [{ key, name, count, units: [[tile, ...], ...] }]; a unit is one square (several tiles stack
 * in one unit in the products layout).
 * labels: { naturalWidth(group), heightAt(group, columnWidth) } measured in the page's label fonts.
 * The largest tile pitch whose rows fit the height wins.
 */
export function groupedLayout(groups, width, height, labels, { maxLabelFraction = 0.32 } = {}) {
  const labelColumn = Math.ceil(Math.min(width * maxLabelFraction, Math.max(...groups.map(labels.naturalWidth))));
  const labelHeights = groups.map((group) => labels.heightAt(group, labelColumn));
  const tileArea = Math.max(MIN_TILE, width - labelColumn - LABEL_GAP);
  const totalAt = (pitch) => rowHeights(groups, tileArea, pitch, labelHeights)
    .reduce((sum, rowHeight) => sum + rowHeight, rowGap(pitch) * (groups.length - 1));
  let pitch = MIN_TILE;
  for (let candidate = MAX_TILE; candidate >= MIN_TILE; candidate -= 1) {
    if (totalAt(candidate) <= height) { pitch = candidate; break; }
  }
  const columns = Math.max(1, Math.floor(tileArea / pitch));
  const heights = rowHeights(groups, tileArea, pitch, labelHeights);
  const gap = rowGap(pitch);
  const tileSize = pitch * (1 - TILE_GAP_FRACTION);
  const widestRow = Math.min(columns, Math.max(...groups.map((group) => group.units.length))) * pitch;
  const offsetX = Math.max(0, Math.floor((width - (labelColumn + LABEL_GAP + widestRow)) / 2));
  let y = Math.max(0, Math.floor((height - totalAt(pitch)) / 2));
  const placed = new Map();
  const labelPlaces = [];
  groups.forEach((group, groupIndex) => {
    // A one-line label centres on the first row of squares; a wrapped one starts level with it.
    labelPlaces.push({ key: group.key, x: offsetX, y, width: labelColumn, height: Math.max(tileSize, labelHeights[groupIndex]), count: group.count, name: group.name });
    group.units.forEach((unit, unitIndex) => {
      const unitX = offsetX + labelColumn + LABEL_GAP + (unitIndex % columns) * pitch;
      const unitY = y + Math.floor(unitIndex / columns) * pitch;
      const stackStep = unit.length > 1 ? Math.max(1.5, pitch * STACK_OFFSET_FRACTION) : 0;
      const stackRoom = stackStep * (MAX_VISIBLE_STACK - 1);
      unit.forEach((tile, copy) => {
        const shift = Math.min(copy, MAX_VISIBLE_STACK - 1) * stackStep;
        placed.set(tile.key, {
          x: unitX + shift,
          y: unitY + stackRoom - shift,
          size: tileSize - stackRoom,
          z: unit.length - copy,
          group: group.key,
        });
      });
    });
    y += heights[groupIndex] + gap;
  });
  return { width, height, tiles: placed, labels: labelPlaces };
}
