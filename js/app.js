// Page entry. Turns the static page (every view stacked, complete without JavaScript) into separate
// views behind a sidebar (a tab bar on phones): Home with the count-up headline and three facts, flowing into
// the 3D pile when a scene exists, By kind and By age tables, and Every toy as a floating cloud or a grid.
// - Routing starts first, so navigation works even if data/toys.json cannot be read.
// - All numbers come from data/toys.json at runtime; the headline figure is the build's own label.
import { DOM, TOYS_URL } from "./contracts.js";
import { setUpBreakdowns } from "./page/breakdowns.js";
import { createCard } from "./page/card.js";
import { setUpEveryToy } from "./page/every-toy.js";
import { enhanceGallery } from "./page/gallery.js";
import { renderHomeFacts } from "./page/home.js";
import { setUpPileModes } from "./page/pile-modes.js";
import { createRouter, VIEW } from "./page/router.js";
import { headlineFigure, isApproximate } from "./page/toy-facts.js";
import { setUpViewerSection } from "./page/viewer-section.js";

const COUNT_UP_MS = 1600;

const byId = (id) => document.getElementById(id);
const reducedMotionQuery = matchMedia("(prefers-reduced-motion: reduce)");

document.documentElement.classList.add("js");

/** Count the headline up from zero, easing out; a still number under reduced motion. "about" only when approximate. */
function showHeadline(figure, approximate) {
  const headline = byId("headline");
  const number = byId("headline-number");
  headline.querySelector(".headline-about").hidden = !approximate;
  headline.setAttribute("aria-label", `${approximate ? "about " : ""}${figure} toys`);
  headline.hidden = false;
  if (reducedMotionQuery.matches) { number.textContent = String(figure); return; }
  const start = performance.now();
  const tick = (now) => {
    const progress = Math.min(1, (now - start) / COUNT_UP_MS);
    number.textContent = String(Math.round(figure * (1 - (1 - progress) ** 3)));
    if (progress < 1) requestAnimationFrame(tick);
  };
  number.textContent = "0";
  requestAnimationFrame(tick);
}

/**
 * Focus the router places on the 3D canvas draws no ring (like the view headings, layout.css); the ring
 * comes back as soon as the visitor uses the keyboard on it or focus moves away.
 */
function markRouterFocus(canvas) {
  if (!canvas) return null;
  canvas.dataset.routerFocus = "";
  const clear = () => {
    delete canvas.dataset.routerFocus;
    canvas.removeEventListener("keydown", clear);
    canvas.removeEventListener("blur", clear);
  };
  canvas.addEventListener("keydown", clear);
  canvas.addEventListener("blur", clear);
  return canvas;
}

async function main() {
  // Views register here once they exist; the router calls them on every visit.
  const handlers = {};
  let pendingToyId = null;
  let ready = false;
  const router = createRouter({
    navElement: document.querySelector(".site-nav"),
    baseTitle: document.title,
    isAvailable: (view) => view !== VIEW.PILE || !byId("pile").hidden,
    // #pile explores on a fixed stage over an inert Home: focus its canvas, not the heading behind it.
    focusTargetFor: (view) => (view === VIEW.PILE ? markRouterFocus(byId("scene")) : null),
    onEnter: (route) => {
      for (const [view, handler] of Object.entries(handlers)) if (view !== route.view) handler.leave?.();
      handlers[route.view]?.enter?.(route);
      if (route.toyId) pendingToyId = route.toyId;
      openPendingToy();
    },
  });

  let toysDocument;
  try {
    toysDocument = await (await fetch(TOYS_URL)).json();
  } catch (error) {
    console.warn("toys.json unreadable; the views stay the static page:", error);
    return;
  }

  let viewerSection = { focusToy() {}, clearFocus() {}, activate() {} };
  const card = createCard({ dialogElement: byId("card"), onClose: () => viewerSection.clearFocus() });

  function openToyById(toyId, opener) {
    const details = byId(DOM.TOY_ELEMENT_ID_PREFIX + toyId);
    if (!details) return false;
    card.open(details, opener);
    return true;
  }
  function openPendingToy() {
    if (!pendingToyId || !ready) return;
    openToyById(pendingToyId, byId(DOM.TOY_ELEMENT_ID_PREFIX + pendingToyId)?.querySelector("summary"));
    pendingToyId = null;
  }

  const headlineLabel = byId(DOM.STATS_SECTION_ID)?.dataset.headlineLabel;
  showHeadline(headlineFigure(toysDocument.headline, headlineLabel), isApproximate(toysDocument.headline, headlineLabel));
  renderHomeFacts(byId("home-facts"), toysDocument);
  setUpBreakdowns({ toysDocument, onToySelect: openToyById });
  enhanceGallery(byId(DOM.TOYS_SECTION_ID), {
    itemsByCategory: new Map(toysDocument.categories.map((group) => [group.name, group.items])),
    onSelect: (details, summary) => {
      viewerSection.focusToy(details.dataset.toyId);
      card.open(details, summary);
    },
  });
  handlers[VIEW.EVERY_TOY] = setUpEveryToy({
    toysDocument,
    reducedMotion: reducedMotionQuery.matches,
    onToySelect: openToyById,
    replaceRoute: (route) => router.replace(route),
  });
  ready = true;
  document.documentElement.classList.add("page-ready");
  router.refresh();

  viewerSection = await setUpViewerSection({ openToyById });
  if (viewerSection.available) {
    // The pile sits at the foot of Home; #pile is the same place in explore mode (pile-modes.js).
    const pile = setUpPileModes({ viewerSection, router, reducedMotion: reducedMotionQuery.matches });
    handlers[VIEW.HOME] = { enter: () => pile.showPreview() };
    handlers[VIEW.PILE] = { enter: () => pile.enterFromRoute(), leave: () => pile.leave() };
    router.refresh();
  }
}

main();
