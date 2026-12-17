// Page entry. Turns the static page (opening, numbers, list, closing: complete without JavaScript)
// into the story: a count-up headline, the scrollytelling stage (the pile photo dissolving into one
// tile per toy), a thumbnail gallery with a card per toy, and the 3D section when a scene exists.
// - The data comes from data/toys.json at runtime; all numbers the story says are computed from it.
// - The headline figure is the build's own label (#stats data-headline-label, "about 140").
// - If toys.json cannot be read, the page simply stays the no-JavaScript page.
import { DOM, TOYS_URL } from "./contracts.js";
import { createCard } from "./page/card.js";
import { enhanceGallery } from "./page/gallery.js";
import { createStory } from "./page/story.js";
import { buildTiles, buildSteps, headlineFigure } from "./page/toy-tiles.js";
import { setUpViewerSection } from "./page/viewer-section.js";

const COUNT_UP_MS = 1600;

const byId = (id) => document.getElementById(id);
const reducedMotionQuery = matchMedia("(prefers-reduced-motion: reduce)");

document.documentElement.classList.add("js");

/** Count the headline up from zero, easing out; a still number under reduced motion. */
function showHeadline(figure) {
  const headline = byId("headline");
  headline.setAttribute("aria-label", `about ${figure} toys`);
  headline.hidden = false;
  // Every copy of the number (the phone caption clones the opening) shows the same value.
  const paint = (value) => { for (const number of document.querySelectorAll(".headline-number")) number.textContent = String(value); };
  if (reducedMotionQuery.matches) { paint(figure); return; }
  const start = performance.now();
  const tick = (now) => {
    const progress = Math.min(1, (now - start) / COUNT_UP_MS);
    paint(Math.round(figure * (1 - (1 - progress) ** 3)));
    if (progress < 1) requestAnimationFrame(tick);
  };
  paint(0);
  requestAnimationFrame(tick);
}

async function main() {
  let toysDocument;
  try {
    toysDocument = await (await fetch(TOYS_URL)).json();
  } catch (error) {
    console.warn("toys.json unreadable; keeping the static page:", error);
    return;
  }

  let viewerSection = { focusToy() {}, clearFocus() {} };
  const card = createCard({ dialogElement: byId("card"), onClose: () => viewerSection.clearFocus() });

  function openToyById(toyId, opener) {
    const details = byId(DOM.TOY_ELEMENT_ID_PREFIX + toyId);
    if (!details) return false;
    card.open(details, opener);
    return true;
  }

  const tiles = buildTiles(toysDocument);
  const storyElement = byId("story");
  createStory({
    storyElement,
    fieldElement: byId("tile-field"),
    photoElement: byId("field-photo"),
    steps: buildSteps(toysDocument, tiles),
    tiles,
    onTileActivate: (toyId) => openToyById(toyId, document.activeElement),
    reducedMotion: reducedMotionQuery.matches,
  });
  document.documentElement.classList.add("story-ready");
  showHeadline(headlineFigure(toysDocument.headline, byId(DOM.STATS_SECTION_ID)?.dataset.headlineLabel));

  const itemsByCategory = new Map(toysDocument.categories.map((group) => [group.name, group.items]));
  enhanceGallery(byId(DOM.TOYS_SECTION_ID), {
    itemsByCategory,
    onSelect: (details, summary) => {
      viewerSection.focusToy(details.dataset.toyId);
      card.open(details, summary);
    },
  });

  viewerSection = await setUpViewerSection({ openToyById });
}

main();
