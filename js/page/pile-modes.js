// The pile at the foot of Home: one stage (#stage), one viewer, two modes.
//
// Design (Dec 17 2026: "have the homepage scroll down and naturally transition into the 3d view"):
// - The eye lands on the headline "140" first; then the title and thanks, the pile photo, the three facts.
// - Below the facts the page darkens: a tall band (.pile-head) runs from the white ground to the stage's
//   navy-black (--stage-bg), eased so there is no visible edge, and the heading "The pile in 3D" surfaces in
//   light ink where it is already dark. The stage follows with the same colour, so light hands over to dark
//   without a seam. The phone tab bar dims with it (html[data-ground="dark"]), and the page ends on the same
//   dark ground with the closing's star.
// - Preview mode (the default): the stage is part of the scrolling page. Its canvas takes no pointer, touch or
//   wheel input (CSS and viewer.setInteractive(false)), so a finger or wheel on it scrolls the page: no trap.
//   As the stage rises the pile turns to face the reader (viewer.setPreviewTurn, from the stage's position in
//   the viewport) and sways gently once scrolling stops. One control: "Explore".
// - Explore mode: a click on Explore (browsers never fire a click for a scroll) lifts the stage to fill the
//   screen between the top and the tab bar (position: fixed; the slot keeps its place, so nothing reflows),
//   page scroll stops, and the canvas takes drag, pinch, wheel and taps; the Home content behind it is inert, so
//   Tab stays on the stage and the nav. Out: "Done", Escape, or any nav link.
//   Done returns to exactly where the reader was scrolled.
// - #pile (the "In 3D" nav item, old #stage links) is this same place: Home scrolled to the stage, in explore.
// - Loading: never on first paint. After the reader's first scroll, an IntersectionObserver with one viewport
//   of margin starts the viewer as the stage approaches (#pile starts it at once). The poster stands in until
//   the first tier is drawn; data saver keeps the "Load 3D view (about N MB)" button (viewer-section.js).
// - Off screen or on another view the viewer is paused (no frames, no sway).
// - prefers-reduced-motion: no scroll-driven turn, no sway (the viewer's own rule), no animated lift.
import { VIEW } from "./router.js";

const LIFT_MS = 320;
const HINT_MS = 3500;
const HINTS = Object.freeze({
  // No tapping promised until the scene ships tap points (anchors).
  touch: "Drag to turn, pinch to zoom.",
  mouse: "Drag to turn, scroll to zoom.",
});
// The tab bar turns dark once this fraction of the band has passed its top edge (the band is dark from here on).
const BAND_DARK_FRACTION = 0.55;
const MODE = Object.freeze({ PREVIEW: "preview", EXPLORE: "explore" });

const byId = (id) => document.getElementById(id);

/**
 * Wire the pile's modes. viewerSection: the controller from setUpViewerSection (available; its flashHint shows
 * the explore hint in the stage note). router: from createRouter. Returns { enterFromRoute(), showPreview(),
 * leave() } for the app's route handlers.
 */
export function setUpPileModes({ viewerSection, router, reducedMotion }) {
  const root = document.documentElement;
  const stage = byId("stage");
  const slot = byId("stage-slot");
  const band = document.querySelector("#pile .pile-head");
  const exploreButton = byId("explore-3d");
  const doneButton = byId("done-3d");
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const lightTheme = themeMeta?.content;
  const darkTheme = getComputedStyle(root).getPropertyValue("--stage-bg").trim() || lightTheme;
  const coarsePointer = matchMedia("(pointer: coarse)");
  let mode = MODE.PREVIEW;
  let onScreen = false;
  let armed = false;
  let frameQueued = false;

  root.classList.add("has-pile");
  const canvas = () => byId("scene");
  const viewer = () => viewerSection.viewer();

  /** Push the current mode and visibility into a (new or reloaded) viewer. */
  function syncViewer(target = viewer()) {
    if (!target) return;
    target.setInteractive?.(mode === MODE.EXPLORE);
    target.setPaused?.(!onScreen);
    if (mode === MODE.PREVIEW) updatePreview();
  }
  viewerSection.onViewerReady((ready) => syncViewer(ready));

  function start() {
    if (!viewerSection.started()) viewerSection.activate();
  }

  // ---------- Loading as the reader approaches, pausing when out of sight ----------
  const approachObserver = new IntersectionObserver((entries) => {
    if (armed && entries.some((entry) => entry.isIntersecting)) start();
  }, { rootMargin: "100% 0px 100% 0px" });
  approachObserver.observe(slot);
  const visibilityObserver = new IntersectionObserver((entries) => {
    onScreen = entries.at(-1).isIntersecting;
    viewer()?.setPaused?.(!onScreen);
  });
  visibilityObserver.observe(stage);

  // ---------- Scroll: arm loading, turn the pile, dim the chrome ----------
  /** Where the stage is: -1 (its top a viewport above), 0 (at the top), 1 (a viewport below). */
  function stageProgress() {
    const top = slot.getBoundingClientRect().top;
    return Math.max(-1, Math.min(1, top / innerHeight));
  }

  function updatePreview() {
    frameQueued = false;
    if (root.dataset.view !== VIEW.HOME && root.dataset.view !== VIEW.PILE) { setGround(false, false); return; }
    const bandBox = band.getBoundingClientRect();
    // The band is not laid out yet (#pile still display:none): nothing is dark and there is nothing to turn.
    if (!bandBox.height) { setGround(false, false); return; }
    const darkFrom = bandBox.top + BAND_DARK_FRACTION * bandBox.height;
    setGround(mode === MODE.EXPLORE || darkFrom < innerHeight, mode === MODE.EXPLORE || darkFrom < 0);
    if (mode === MODE.PREVIEW && !reducedMotion) viewer()?.setPreviewTurn?.(stageProgress());
  }

  function setGround(bottomDark, topDark) {
    if (bottomDark) root.dataset.ground = "dark";
    else delete root.dataset.ground;
    if (themeMeta) themeMeta.content = topDark ? darkTheme : lightTheme;
  }

  addEventListener("scroll", () => {
    if (!armed) {
      armed = true;
      // Re-check now that loading is allowed (the observer only reports changes).
      approachObserver.unobserve(slot);
      approachObserver.observe(slot);
    }
    if (!frameQueued) { frameQueued = true; requestAnimationFrame(updatePreview); }
  }, { passive: true });
  addEventListener("resize", () => { if (!frameQueued) { frameQueued = true; requestAnimationFrame(updatePreview); } });

  // ---------- Explore ----------
  // Home content the fixed stage covers while exploring: inert, so Tab and screen readers stay on the stage and the
  // site nav (never inert, nor is the stage or its slot).
  const coveredContent = () => [byId("home"), band, document.querySelector(".closing")].filter(Boolean);
  function setCoveredInert(inert) {
    for (const element of coveredContent()) element.inert = inert;
  }

  /** Lift the stage from where its slot is on screen to its fixed place, by clip only (the canvas is not resized twice). */
  function animateLift(fromBox) {
    if (reducedMotion || !stage.animate) return;
    const toBox = stage.getBoundingClientRect();
    const inset = [
      Math.max(0, fromBox.top - toBox.top),
      Math.max(0, toBox.right - fromBox.right),
      Math.max(0, toBox.bottom - fromBox.bottom),
      Math.max(0, fromBox.left - toBox.left),
    ].map((px) => `${Math.round(px)}px`).join(" ");
    stage.animate([{ clipPath: `inset(${inset})` }, { clipPath: "inset(0px 0px 0px 0px)" }], { duration: LIFT_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }

  /** fromRoute: #pile (scroll the stage into place first). focusCanvas: Explore pressed from the keyboard. */
  function enterExplore({ fromRoute = false, focusCanvas = false } = {}) {
    start();
    if (mode === MODE.EXPLORE) return;
    if (fromRoute) scrollTo(0, slot.getBoundingClientRect().top + scrollY);
    const fromBox = slot.getBoundingClientRect();
    mode = MODE.EXPLORE;
    stage.dataset.mode = MODE.EXPLORE;
    root.classList.add("pile-exploring");
    setCoveredInert(true);
    animateLift(fromBox);
    canvas().tabIndex = 0;
    // Keyboard users land on the canvas (arrow keys turn it); a tap or a route keeps focus where it was.
    if (focusCanvas) canvas().focus({ preventScroll: true });
    if (!fromRoute) router.replace({ view: VIEW.PILE, mode: null, params: null });
    syncViewer();
    updatePreview();
    viewerSection.flashHint(coarsePointer.matches ? HINTS.touch : HINTS.mouse, HINT_MS);
  }

  /** Back to the scrolling preview. `restoreFocus`: put focus on Explore (Done / Escape), not on a nav change. */
  function exitExplore({ restoreFocus = true, rewriteUrl = true } = {}) {
    if (mode !== MODE.EXPLORE) return;
    mode = MODE.PREVIEW;
    stage.dataset.mode = MODE.PREVIEW;
    root.classList.remove("pile-exploring");
    setCoveredInert(false);
    viewer()?.exitPhotoView?.();
    canvas().tabIndex = -1;
    if (rewriteUrl) router.replace({ view: VIEW.HOME, mode: null, params: null });
    syncViewer();
    updatePreview();
    if (restoreFocus) exploreButton.focus({ preventScroll: true });
  }

  // A keyboard activation is a click with detail 0.
  exploreButton.addEventListener("click", (event) => enterExplore({ focusCanvas: event.detail === 0 }));
  doneButton.addEventListener("click", () => exitExplore());
  addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || mode !== MODE.EXPLORE || document.querySelector("dialog[open]")) return;
    exitExplore();
  });

  updatePreview();
  return {
    /** #pile: Home scrolled to the stage, exploring, the viewer started at once. */
    enterFromRoute: () => enterExplore({ fromRoute: true }),
    /** Home: the scrolling preview (an explore left open by a route change closes). */
    showPreview: () => { exitExplore({ restoreFocus: false, rewriteUrl: false }); updatePreview(); },
    /** Another view: close explore and clear the dark ground; the observer pauses the hidden stage. */
    leave: () => { exitExplore({ restoreFocus: false, rewriteUrl: false }); updatePreview(); },
  };
}
