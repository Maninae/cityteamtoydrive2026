// Views from the URL hash: one <section class="view"> shown at a time, the rest display:none, except that the
// 3D view lives at the foot of Home: #home and #pile both show the #home and #pile sections (when the 3D view is
// available); #pile is Home scrolled to the stage in explore mode (js/page/pile-modes.js).
// Without JavaScript none of this runs and the views simply stack as one page (the nav links are
// in-page anchors). Routes and their shareable forms:
// - "" or #home, #kinds, #ages, #pile
// - #every-toy (the cloud) and #every-toy/list (the grid); filters ride along: #every-toy/list?kind=puzzles&age=9-12&q=lego
// - Older anchors still land: #look-closer, #toys, #cat-<kind> and #toy-<id> (opens the card) -> every-toy;
//   #stage -> pile; #stats, #bars-category -> kinds; #bars-age -> ages.

export const VIEW = Object.freeze({ HOME: "home", KINDS: "kinds", AGES: "ages", EVERY_TOY: "every-toy", PILE: "pile" });
// Routes that share one page: both show these sections, in document order.
const HOME_PAGE_VIEWS = [VIEW.HOME, VIEW.PILE];

const VIEW_TITLES = {
  [VIEW.HOME]: "",
  [VIEW.KINDS]: "By kind",
  [VIEW.AGES]: "By age",
  [VIEW.EVERY_TOY]: "Every toy",
  [VIEW.PILE]: "In 3D",
};
const ALIASES = {
  "look-closer": VIEW.EVERY_TOY,
  toys: VIEW.EVERY_TOY,
  stage: VIEW.PILE,
  stats: VIEW.KINDS,
  "bars-category": VIEW.KINDS,
  "bars-age": VIEW.AGES,
  title: VIEW.HOME,
};

/**
 * Parse a hash into { view, mode, params, toyId }.
 * mode is "list" for #every-toy/list, else null; params is a URLSearchParams of the filters;
 * toyId is set for #toy-<id> deep links.
 */
export function parseRoute(hash) {
  const raw = decodeURIComponent(hash.replace(/^#/, ""));
  const [path, query = ""] = raw.split("?");
  const [head, mode = null] = path.split("/");
  const params = new URLSearchParams(query);
  if (head.startsWith("toy-")) return { view: VIEW.EVERY_TOY, mode: "list", params, toyId: head.slice(4) };
  if (head.startsWith("cat-")) {
    params.set("kind", head.slice(4));
    return { view: VIEW.EVERY_TOY, mode: "list", params, toyId: null };
  }
  const view = Object.values(VIEW).includes(head) ? head : ALIASES[head] || VIEW.HOME;
  return { view, mode, params, toyId: null };
}

/** The hash for a route: the inverse of parseRoute for the forms the page writes itself. */
export function routeHash({ view, mode = null, params = null }) {
  const query = params && [...params.keys()].length ? `?${params}` : "";
  return `#${view}${mode ? `/${mode}` : ""}${query}`;
}

/**
 * Start routing. onEnter(route, { first }) runs after a view is shown. focusTargetFor(view) may name the element
 * to focus on a view change instead of the view's heading (null: the heading). Returns
 * { current(), replace(route) } where replace rewrites the hash without a new history entry.
 */
export function createRouter({ navElement, baseTitle, isAvailable = () => true, onEnter, focusTargetFor = () => null }) {
  const views = [...document.querySelectorAll(".view")];
  let current = null;

  for (const link of navElement.querySelectorAll("a[data-route]")) link.setAttribute("href", `#${link.dataset.route}`);

  /** Section ids shown for a route view. */
  const shownSections = (view) => (HOME_PAGE_VIEWS.includes(view) ? HOME_PAGE_VIEWS.filter(isAvailable) : [view]);

  /** The route's marks: html[data-view], the nav's aria-current and the document title. */
  function markView(view) {
    document.documentElement.dataset.view = view;
    for (const link of navElement.querySelectorAll("a[data-route]")) {
      if (link.dataset.route === view) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    document.title = VIEW_TITLES[view] ? `${VIEW_TITLES[view]} | ${baseTitle}` : baseTitle;
  }

  function show(route, { first = false } = {}) {
    const resolved = isAvailable(route.view) ? route : { ...route, view: VIEW.HOME };
    const changedView = resolved.view !== current?.view;
    current = resolved;
    const shown = shownSections(resolved.view);
    for (const view of views) view.classList.toggle("is-current", shown.includes(view.id));
    markView(resolved.view);
    if (changedView) {
      scrollTo(0, 0);
      // Move focus to the new view's heading (or the caller's target for it) so screen readers hear the change (not on first load).
      const target = focusTargetFor(resolved.view) || document.getElementById(resolved.view)?.querySelector("h1, h2");
      if (!first && target) {
        if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
        target.focus({ preventScroll: true });
      }
    }
    onEnter?.(resolved, { first, changedView });
  }

  addEventListener("hashchange", () => show(parseRoute(location.hash)));
  // The browser would scroll to an element whose id matches the hash; the router owns scrolling instead.
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  show(parseRoute(location.hash), { first: true });

  return {
    current: () => current,
    /**
     * Rewrite the URL for the current view (filters, list/cloud, or Home <-> pile on one page) without a
     * history entry, a re-render, a scroll or a focus move; the nav mark and title follow the view.
     */
    replace(route) {
      current = { ...current, ...route };
      markView(current.view);
      history.replaceState(null, "", routeHash(current) + "");
    },
    /** Re-apply the current hash (after data or the 3D view becomes available); never moves focus. */
    refresh: () => show(parseRoute(location.hash), { first: true }),
  };
}
