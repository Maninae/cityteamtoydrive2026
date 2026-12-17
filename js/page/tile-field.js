// Draws tiles and group labels into a field element and moves them between layouts.
// - Every tile is created once at a fixed base size and only ever moved with transform
//   (translate + scale) and opacity, so a regrouping runs on the compositor. Retargeting mid-flight is
//   smooth because CSS transitions start from the live value.
// - Stagger is a wave: a tile's delay follows where it LANDS (top to bottom, then left to right), so
//   every regrouping, forward or back, sweeps down the field the same way.
// - --inv (1 / scale) keeps each tile's hairline ring one CSS pixel wide at any size.

const TILE_BASE_PX = 96;           // layout sizes are reached by scaling this box
const WAVE_VERTICAL_WEIGHT = 0.8;  // the wave runs mostly top to bottom, a little left to right
const ENTRY_SCALE = 0.82;          // tiles assemble from slightly smaller, centred on their place
const FALLBACK_STAGGER_MS = 760;

// A small wrapped gift: the quiet mark for a toy that has no photo of its own.
const GIFT_GLYPH = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">'
  + '<rect x="4" y="10" width="16" height="10" rx="1"/><rect x="3" y="7" width="18" height="3.5" rx="0.8"/>'
  + '<path d="M12 7v13"/><path d="M12 7c-1.6-3.2-5.6-3.4-5-.9.3 1.2 3 1 5 .9zM12 7c1.6-3.2 5.6-3.4 5-.9-.3 1.2-3 1-5 .9z"/></g></svg>';

/** Wave delay for a tile landing at (x, y) of size s in a field of the given size. */
function waveDelay(place, width, height, staggerMs) {
  const across = (place.x + place.size / 2) / Math.max(1, width);
  const down = (place.y + place.size / 2) / Math.max(1, height);
  const progress = WAVE_VERTICAL_WEIGHT * down + (1 - WAVE_VERTICAL_WEIGHT) * across;
  return Math.round(Math.min(1, Math.max(0, progress)) * staggerMs);
}

/** transform for a tile drawn at `size` with its top-left at (x, y), optionally shrunk about its centre. */
function tileTransform(place, shrink = 1) {
  const size = place.size * shrink;
  const inset = (place.size - size) / 2;
  return `translate3d(${(place.x + inset).toFixed(1)}px, ${(place.y + inset).toFixed(1)}px, 0) scale(${(size / TILE_BASE_PX).toFixed(4)})`;
}

/**
 * Create the field controller. onTileActivate(toyId) is called on a tap when the field is interactive.
 */
export function createTileField(fieldElement, tiles, { onTileActivate }) {
  const tileElements = new Map();
  const labelElements = new Map();
  const staggerMs = parseFloat(getComputedStyle(fieldElement).getPropertyValue("--stagger")) || FALLBACK_STAGGER_MS;
  const fragment = document.createDocumentFragment();
  for (const tile of tiles) {
    const element = document.createElement("div");
    element.className = "tile";
    element.dataset.toyId = tile.toy.id;
    if (tile.toy.card) {
      const image = document.createElement("img");
      image.src = `data/${tile.toy.card}`;
      image.alt = "";
      image.decoding = "async";
      image.width = TILE_BASE_PX;
      image.height = TILE_BASE_PX;
      element.append(image);
    } else {
      element.classList.add("tile--plain");
      element.innerHTML = GIFT_GLYPH;
    }
    tileElements.set(tile.key, element);
    fragment.append(element);
  }
  fieldElement.append(fragment);

  fieldElement.addEventListener("click", (event) => {
    if (!fieldElement.hasAttribute("data-interactive")) return;
    const tileElement = event.target.closest(".tile");
    if (tileElement) onTileActivate?.(tileElement.dataset.toyId);
  });

  function labelFor(label) {
    let element = labelElements.get(label.key);
    if (!element) {
      element = document.createElement("div");
      element.className = "tile-label";
      element.innerHTML = '<span class="tile-label-count"></span><span class="tile-label-name"></span>';
      fieldElement.append(element);
      labelElements.set(label.key, element);
    }
    element.firstChild.textContent = String(label.count);
    element.lastChild.textContent = label.name;
    return element;
  }

  function placeTile(element, place, delay, transform, opacity) {
    element.style.transitionDelay = `${delay}ms`;
    element.style.transform = transform;
    element.style.setProperty("--inv", (TILE_BASE_PX / place.size).toFixed(3));
    element.style.zIndex = String(place.z);
    element.style.opacity = opacity;
  }

  return {
    /**
     * Move every tile to the layout. Options: animate (bool), emphasis (Set of group keys or null),
     * interactive (taps open cards).
     */
    apply(layout, { animate, emphasis = null, interactive = false }) {
      fieldElement.toggleAttribute("data-animating", animate);
      fieldElement.toggleAttribute("data-interactive", interactive);
      for (const [key, element] of tileElements) {
        const place = layout.tiles.get(key);
        if (!place) { element.style.opacity = "0"; continue; }
        const delay = animate ? waveDelay(place, layout.width, layout.height, staggerMs) : 0;
        const dimmed = emphasis && !emphasis.has(place.group);
        placeTile(element, place, delay, tileTransform(place), dimmed ? "var(--tile-dim)" : "1");
      }
      const shown = new Set();
      for (const label of layout.labels) {
        const element = labelFor(label);
        shown.add(label.key);
        element.style.transform = `translate3d(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px, 0)`;
        element.style.width = `${label.width}px`;
        element.style.minHeight = `${label.height}px`;
        element.toggleAttribute("data-dimmed", Boolean(emphasis && !emphasis.has(label.key)));
        element.toggleAttribute("data-emphasis", Boolean(emphasis && emphasis.has(label.key)));
        element.toggleAttribute("data-shown", true);
      }
      for (const [key, element] of labelElements) {
        if (!shown.has(key)) element.toggleAttribute("data-shown", false);
      }
    },

    /** Fade every tile out onto its place in `layout`, slightly shrunk, ready to assemble again. */
    hide(layout, { animate = false } = {}) {
      fieldElement.toggleAttribute("data-interactive", false);
      fieldElement.toggleAttribute("data-animating", animate);
      for (const [key, element] of tileElements) {
        const place = layout.tiles.get(key);
        if (!place) continue;
        const delay = animate ? waveDelay(place, layout.width, layout.height, staggerMs) / 2 : 0;
        placeTile(element, place, delay, tileTransform(place, ENTRY_SCALE), "0");
      }
      for (const element of labelElements.values()) element.toggleAttribute("data-shown", false);
    },
  };
}

export { TILE_BASE_PX };
