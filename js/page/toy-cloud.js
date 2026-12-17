// Every toy as a loose, slowly drifting cloud of photo tiles that people browse by dragging (or with
// a wheel or trackpad), tapping a tile for its card.
// - Motion is transform-only. Each tile drifts on its own CSS animation (cloud.css, run by the
//   compositor); one requestAnimationFrame loop writes a single transform on the world for drag,
//   inertia and a very slow idle drift, and it stops whenever there is nothing to move.
// - Tile size follows how many were given (a ×5 toy is drawn larger), so size carries a fact.
// - Images load when a tile comes near the visible area (IntersectionObserver rooted on the cloud).
// - Reduced motion: no drift, no inertia, no idle movement; dragging still pans.
import { createToyTile } from "./toy-tile.js";

const BASE_TILE_PX = { narrow: 84, wide: 118 };
const WIDE_MIN_PX = 900;
const CELL_FACTOR = { narrow: 1.5, wide: 1.6 };   // grid cell = base tile size x this
const MAX_SCALE = 1.45;              // the largest tile still fits its cell, so tiles never overlap
const DRIFT_ROOM_PX = 6;             // free space kept around a tile for its drift
const WORLD_PADDING_PX = 48;
const DRAG_THRESHOLD_PX = 6;         // movement below this is a tap
const INERTIA_DECAY = 0.92;          // per frame at 60 fps
const IDLE_SPEED_PX_PER_S = 7;
const IDLE_RESUME_MS = 3500;         // idle drift waits this long after the last touch
const CENTRE_MS = 450;
const IMAGE_MARGIN = "240px";
const DRIFT_PX = [3, 6];             // per-tile drift amplitude range
const DRIFT_S = [9, 17];             // per-tile drift half-period range

/** Small deterministic random (mulberry32), so the cloud looks the same on every visit. */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const scaleFor = (quantity) => Math.min(MAX_SCALE, 1 + 0.2 * Math.log2(quantity));
const between = (random, [low, high]) => low + random() * (high - low);

/** Positions for the visible tiles in a jittered, offset grid sized to the container's shape. */
function layout(entries, width, height) {
  const wide = width >= WIDE_MIN_PX;
  const base = wide ? BASE_TILE_PX.wide : BASE_TILE_PX.narrow;
  const cell = base * (wide ? CELL_FACTOR.wide : CELL_FACTOR.narrow);
  const aspect = Math.max(0.6, (width / Math.max(height, 1)) * 1.25);
  const columns = Math.max(1, Math.min(entries.length, Math.round(Math.sqrt(entries.length * aspect))));
  const rows = Math.ceil(entries.length / columns);
  // Each row starts at its own offset, so columns do not line up into a visible grid.
  const rowOffsets = Array.from({ length: rows }, (_, row) => ((row * 0.618) % 1) - 0.25);
  const positions = entries.map((entry, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const size = base * scaleFor(entry.toy.quantity);
    // Jitter only within the cell's free space: loose to the eye, but no two tiles can touch.
    const room = Math.max(0, (cell - size) / 2 - DRIFT_ROOM_PX);
    const x = WORLD_PADDING_PX + (column + rowOffsets[row]) * cell + (cell - size) / 2 + entry.jitterX * room;
    const y = WORLD_PADDING_PX + row * cell + (cell - size) / 2 + entry.jitterY * room;
    return { entry, x, y, size };
  });
  return { positions, worldWidth: (columns + 0.75) * cell + 2 * WORLD_PADDING_PX, worldHeight: rows * cell + 2 * WORLD_PADDING_PX };
}

/** Build the cloud. Returns { setFilter(predicate), activate(), deactivate(), centreOn(tile), visibleCount() }. */
export function createToyCloud(container, { toys, onToySelect, reducedMotion }) {
  const random = seededRandom(1214);
  const world = document.createElement("div");
  world.className = "cloud-world";
  const order = toys.map((toy) => ({ toy, key: random() })).sort((a, b) => a.key - b.key);
  const entries = order.map(({ toy }) => {
    const outer = document.createElement("div");
    outer.className = "cloud-tile";
    outer.dataset.toyId = toy.id;
    const drift = document.createElement("div");
    drift.className = "cloud-drift";
    const angle = random() * Math.PI * 2;
    const amplitude = between(random, DRIFT_PX);
    drift.style.setProperty("--dx", `${(Math.cos(angle) * amplitude).toFixed(1)}px`);
    drift.style.setProperty("--dy", `${(Math.sin(angle) * amplitude).toFixed(1)}px`);
    const duration = between(random, DRIFT_S);
    drift.style.setProperty("--drift-s", `${duration.toFixed(1)}s`);
    drift.style.setProperty("--drift-delay", `${(-random() * duration * 2).toFixed(1)}s`);
    drift.append(createToyTile(toy, { deferImage: true }));
    outer.append(drift);
    world.append(outer);
    return { toy, outer, jitterX: random() * 2 - 1, jitterY: random() * 2 - 1 };
  });
  container.replaceChildren(world);

  const pan = { x: 0, y: 0, vx: 0, vy: 0 };
  let bounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  let visible = entries;
  let active = false;
  let frame = 0;
  let lastFrameTime = 0;
  let lastTouch = -Infinity;
  let tween = null;
  const idleDirection = { x: Math.cos(0.6), y: Math.sin(0.6) };

  const writePan = () => { world.style.transform = `translate3d(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px, 0)`; };
  const clampPan = () => {
    pan.x = Math.min(bounds.maxX, Math.max(bounds.minX, pan.x));
    pan.y = Math.min(bounds.maxY, Math.max(bounds.minY, pan.y));
  };

  function relayout({ recentre }) {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height) return;
    const { positions, worldWidth, worldHeight } = layout(visible, width, height);
    for (const { entry, x, y, size } of positions) {
      entry.outer.style.width = `${size}px`;
      entry.outer.style.height = `${size}px`;
      entry.outer.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
    world.style.width = `${worldWidth}px`;
    world.style.height = `${worldHeight}px`;
    // A world smaller than the view stays centred; a larger one may pan until its edge reaches the view's edge.
    const spareX = width - worldWidth;
    const spareY = height - worldHeight;
    bounds = {
      minX: spareX >= 0 ? spareX / 2 : spareX, maxX: spareX >= 0 ? spareX / 2 : 0,
      minY: spareY >= 0 ? spareY / 2 : spareY, maxY: spareY >= 0 ? spareY / 2 : 0,
    };
    if (recentre) { pan.x = spareX / 2; pan.y = spareY / 2; }
    clampPan();
    writePan();
  }

  function step(now) {
    frame = 0;
    if (!active) return;
    const dt = Math.min(64, now - (lastFrameTime || now));
    lastFrameTime = now;
    let moving = false;
    if (tween) {
      const progress = Math.min(1, (now - tween.start) / CENTRE_MS);
      const eased = 1 - (1 - progress) ** 3;
      pan.x = tween.fromX + (tween.toX - tween.fromX) * eased;
      pan.y = tween.fromY + (tween.toY - tween.fromY) * eased;
      if (progress >= 1) tween = null;
      moving = true;
    } else if (Math.abs(pan.vx) + Math.abs(pan.vy) > 0.05) {
      pan.x += pan.vx * (dt / 16.7);
      pan.y += pan.vy * (dt / 16.7);
      const decay = INERTIA_DECAY ** (dt / 16.7);
      pan.vx *= decay;
      pan.vy *= decay;
      moving = true;
    } else if (!reducedMotion && !dragging && now - lastTouch > IDLE_RESUME_MS) {
      pan.x += idleDirection.x * IDLE_SPEED_PX_PER_S * (dt / 1000);
      pan.y += idleDirection.y * IDLE_SPEED_PX_PER_S * (dt / 1000);
      // Turn back gently at an edge instead of stopping dead.
      if (pan.x <= bounds.minX || pan.x >= bounds.maxX) idleDirection.x *= -1;
      if (pan.y <= bounds.minY || pan.y >= bounds.maxY) idleDirection.y *= -1;
      moving = bounds.minX !== bounds.maxX || bounds.minY !== bounds.maxY;
    }
    clampPan();
    writePan();
    if (moving || !reducedMotion) frame = requestAnimationFrame(step);
  }
  const kick = () => { if (active && !frame) { lastFrameTime = 0; frame = requestAnimationFrame(step); } };

  // ---- Drag, wheel, keyboard ----
  let pointerStart = null;
  let dragging = false;
  let suppressClick = false;
  container.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointerStart = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, lastX: event.clientX, lastY: event.clientY, lastT: performance.now(), id: event.pointerId };
    pan.vx = pan.vy = 0;
    tween = null;
    lastTouch = performance.now();
  });
  container.addEventListener("pointermove", (event) => {
    if (!pointerStart || event.pointerId !== pointerStart.id) return;
    const dx = event.clientX - pointerStart.x;
    const dy = event.clientY - pointerStart.y;
    if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    if (!dragging) { dragging = true; container.setPointerCapture(event.pointerId); container.dataset.dragging = ""; }
    const now = performance.now();
    const elapsed = Math.max(1, now - pointerStart.lastT);
    pan.vx = ((event.clientX - pointerStart.lastX) / elapsed) * 16.7;
    pan.vy = ((event.clientY - pointerStart.lastY) / elapsed) * 16.7;
    Object.assign(pointerStart, { lastX: event.clientX, lastY: event.clientY, lastT: now });
    pan.x = pointerStart.panX + dx;
    pan.y = pointerStart.panY + dy;
    clampPan();
    writePan();
    lastTouch = now;
  });
  const endPointer = () => {
    if (!pointerStart) return;
    suppressClick = dragging;
    if (dragging && reducedMotion) pan.vx = pan.vy = 0;
    dragging = false;
    pointerStart = null;
    delete container.dataset.dragging;
    lastTouch = performance.now();
    kick();
  };
  container.addEventListener("pointerup", endPointer);
  container.addEventListener("pointercancel", endPointer);
  container.addEventListener("click", (event) => {
    if (suppressClick) { suppressClick = false; event.preventDefault(); event.stopPropagation(); return; }
    const tile = event.target.closest(".toy-tile");
    if (tile) onToySelect(tile.dataset.toyId, tile);
  }, true);
  container.addEventListener("wheel", (event) => {
    event.preventDefault();
    tween = null;
    pan.vx = pan.vy = 0;
    pan.x -= event.deltaX;
    pan.y -= event.deltaY;
    clampPan();
    writePan();
    lastTouch = performance.now();
    kick();
  }, { passive: false });
  // Keyboard users tab through tiles; bring the focused one into view.
  container.addEventListener("focusin", (event) => {
    container.scrollTop = 0;
    container.scrollLeft = 0;
    const outer = event.target.closest(".cloud-tile");
    if (outer) api.centreOn(outer, { onlyIfHidden: true });
  });

  // ---- Lazy images ----
  const imageObserver = new IntersectionObserver((records) => {
    for (const record of records) {
      if (!record.isIntersecting) continue;
      record.target.src = record.target.dataset.src;
      imageObserver.unobserve(record.target);
    }
  }, { root: container, rootMargin: IMAGE_MARGIN });

  let laidOut = false;
  new ResizeObserver(() => { if (active) relayout({ recentre: !laidOut }); laidOut = true; }).observe(container);

  const api = {
    setFilter(predicate) {
      visible = entries.filter((entry) => predicate(entry.toy));
      const shown = new Set(visible);
      for (const entry of entries) entry.outer.hidden = !shown.has(entry);
      relayout({ recentre: true });
    },
    activate() {
      active = true;
      relayout({ recentre: !laidOut });
      laidOut = true;
      for (const image of world.querySelectorAll("img[data-src]:not([src])")) imageObserver.observe(image);
      kick();
    },
    deactivate() {
      active = false;
      cancelAnimationFrame(frame);
      frame = 0;
    },
    /** Pan so a tile sits in the middle (instantly under reduced motion). */
    centreOn(outer, { onlyIfHidden = false } = {}) {
      const view = container.getBoundingClientRect();
      const box = outer.getBoundingClientRect();
      if (onlyIfHidden && box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom) return;
      const toX = pan.x + (view.left + view.width / 2) - (box.left + box.width / 2);
      const toY = pan.y + (view.top + view.height / 2) - (box.top + box.height / 2);
      lastTouch = performance.now();
      pan.vx = pan.vy = 0;
      if (reducedMotion) { pan.x = toX; pan.y = toY; clampPan(); writePan(); return; }
      tween = { start: performance.now(), fromX: pan.x, fromY: pan.y, toX: Math.min(bounds.maxX, Math.max(bounds.minX, toX)), toY: Math.min(bounds.maxY, Math.max(bounds.minY, toY)) };
      kick();
    },
    visibleCount: () => visible.length,
  };
  return api;
}
