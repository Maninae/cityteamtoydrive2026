// The Every toy view: one set of filters (search, kind, and an age chip when arriving from a table)
// applied to two presentations, the floating cloud (toy-cloud.js) and the plain grid (the build's
// list, enhanced by gallery.js). The URL carries the presentation and the filters, so any state can
// be shared: #every-toy/list?kind=puzzles&age=9-12&q=lego.
// - Reduced motion opens the list; the cloud is still one tap away and stands still.
import { DOM } from "../contracts.js";
import { createToyCloud } from "./toy-cloud.js";
import { ageLabel, slug } from "./toy-facts.js";

const MODE_LIST = "list";
const MODE_CLOUD = "cloud";   // only written to the URL when it is not the default (reduced motion)
const LEDE = {
  cloud: "Drag to look around and tap a toy for a larger photo. Bigger squares were given more than once.",
  list: "Sorted by kind, biggest group first. Tap a toy for a larger photo.",
};

function buildControls(categories) {
  const controls = document.getElementById("toy-controls");
  const kindOptions = categories.map((group) => `<option value="${group.name}">${group.name}</option>`).join("");
  controls.innerHTML = `
    <label class="control control--search"><span class="visually-hidden">Search the toys</span>
      <input id="toy-search" type="search" placeholder="Search by name" autocomplete="off" enterkeyhint="search"></label>
    <label class="control control--kind"><span class="visually-hidden">Kind of toy</span>
      <select id="toy-kind"><option value="">All kinds</option>${kindOptions}</select></label>
    <p class="filter-age" hidden><span class="filter-age-label"></span> <button type="button" class="filter-age-clear" aria-label="Show every age">×</button></p>
    <nav class="mode-switch" aria-label="Show the toys as">
      <a href="#every-toy/cloud" data-mode="cloud">Cloud</a><a href="#every-toy/list" data-mode="list">List</a>
    </nav>
    <p class="filter-count" id="toy-filter-count" aria-live="polite"></p>`;
  controls.hidden = false;
  return controls;
}

/** Hide list rows (and their kind headings) that the filter leaves out. */
function filterList(toysElement, matchesId) {
  for (const details of toysElement.querySelectorAll(`details[${DOM.TOY_ID_ATTRIBUTE}]`)) {
    details.closest("li").hidden = !matchesId(details.dataset.toyId);
  }
  for (const heading of toysElement.querySelectorAll(":scope > h2")) {
    const list = heading.nextElementSibling;
    const anyShown = list && [...list.children].some((item) => !item.hidden);
    heading.hidden = !anyShown;
    if (list) list.hidden = !anyShown;
  }
}

/**
 * Wire the view. Returns { enter(route) } for the router. onToySelect(toyId, opener) opens a card;
 * replaceRoute(partialRoute) rewrites the URL for the current view.
 */
export function setUpEveryToy({ toysDocument, reducedMotion, onToySelect, replaceRoute }) {
  const toysById = new Map(toysDocument.toys.map((toy) => [toy.id, toy]));
  const kindBySlug = new Map(toysDocument.categories.map((group) => [slug(group.name), group.name]));
  const view = document.getElementById("every-toy");
  const toysElement = document.getElementById(DOM.TOYS_SECTION_ID);
  const cloudElement = document.getElementById("toy-cloud");
  const ledeElement = document.getElementById("gallery-lede");
  const controls = buildControls(toysDocument.categories);
  const searchInput = controls.querySelector("#toy-search");
  const kindSelect = controls.querySelector("#toy-kind");
  const ageChip = controls.querySelector(".filter-age");
  const countElement = controls.querySelector("#toy-filter-count");
  const cloud = createToyCloud(cloudElement, { toys: toysDocument.toys, reducedMotion, onToySelect });
  const filters = { q: "", kind: "", age: "" };
  let mode = reducedMotion ? MODE_LIST : MODE_CLOUD;

  const matches = (toy) =>
    (!filters.kind || toy.category === filters.kind)
    && (!filters.age || toy.ageBand === filters.age)
    && (!filters.q || `${toy.name} ${toy.brand}`.toLowerCase().includes(filters.q.toLowerCase()));

  function params() {
    const result = new URLSearchParams();
    if (filters.kind) result.set("kind", slug(filters.kind));
    if (filters.age) result.set("age", filters.age);
    if (filters.q) result.set("q", filters.q);
    return result;
  }

  function apply({ writeUrl }) {
    cloud.setFilter(matches);
    filterList(toysElement, (id) => matches(toysById.get(id)));
    const shown = toysDocument.toys.filter(matches).length;
    const total = toysDocument.toys.length;
    countElement.textContent = shown === total ? `${total} different toys` : `${shown} of ${total} toys`;
    ageChip.hidden = !filters.age;
    ageChip.querySelector(".filter-age-label").textContent = filters.age ? ageLabel(filters.age) : "";
    const query = params().toString();
    for (const link of controls.querySelectorAll(".mode-switch a")) {
      link.href = `#every-toy/${link.dataset.mode}${query ? `?${query}` : ""}`;
    }
    const defaultMode = reducedMotion ? MODE_LIST : MODE_CLOUD;
    if (writeUrl) replaceRoute({ mode: mode === defaultMode ? null : mode, params: params() });
  }

  function showMode() {
    const list = mode === MODE_LIST;
    view.dataset.mode = mode;
    toysElement.hidden = !list;
    cloudElement.hidden = list;
    ledeElement.textContent = list ? LEDE.list : LEDE.cloud;
    for (const link of controls.querySelectorAll(".mode-switch a")) {
      if ((link.dataset.mode === MODE_LIST) === list) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    if (list) cloud.deactivate();
    else cloud.activate();
  }

  searchInput.addEventListener("input", () => { filters.q = searchInput.value.trim(); apply({ writeUrl: true }); });
  kindSelect.addEventListener("change", () => { filters.kind = kindSelect.value; apply({ writeUrl: true }); });
  ageChip.querySelector("button").addEventListener("click", () => { filters.age = ""; apply({ writeUrl: true }); });

  return {
    /** Called by the router each time this view is shown or its hash changes. */
    enter(route) {
      if (route.mode === MODE_LIST || route.mode === MODE_CLOUD) mode = route.mode;
      else mode = reducedMotion ? MODE_LIST : MODE_CLOUD;
      filters.kind = kindBySlug.get(route.params.get("kind") || "") || "";
      filters.age = route.params.get("age") || "";
      filters.q = route.params.get("q") || "";
      searchInput.value = filters.q;
      kindSelect.value = filters.kind;
      showMode();
      apply({ writeUrl: false });
    },
    leave() { cloud.deactivate(); },
  };
}
