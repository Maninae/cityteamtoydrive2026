// Table A: one row per group (kind or age band) with its count, a bar for its share of the largest
// group, and a strip of its photos. A row is a disclosure button; opening it shows every toy of the
// group as tiles (tap one for its card) and a link to the same toys in the Every toy list.
// - Kinds come ranked by count (the build's order); age bands keep their age order, because ages are
//   ordinal and reading them youngest to oldest is the comparison people make.
import { createToyTile } from "./toy-tile.js";
import { slug } from "./toy-facts.js";

const STRIP_MAX = 8;   // photos in a row's strip; CSS shows fewer on narrow screens

const pluralToys = (n) => `${n} ${n === 1 ? "toy" : "toys"}`;

function buildStrip(toys) {
  const strip = document.createElement("span");
  strip.className = "rank-strip";
  strip.setAttribute("aria-hidden", "true");
  for (const toy of toys.filter((t) => t.card).slice(0, STRIP_MAX)) {
    const image = document.createElement("img");
    image.src = `data/${toy.card}`;
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.width = 40;
    image.height = 40;
    strip.append(image);
  }
  return strip;
}

/** The tiles shown when a row (or a matrix cell) opens, plus a link to the list. */
export function buildToyPanel(toys, { listHref, listLabel }) {
  const panel = document.createElement("div");
  panel.className = "toy-panel";
  const grid = document.createElement("div");
  grid.className = "toy-panel-grid";
  for (const toy of toys) grid.append(createToyTile(toy));
  const link = document.createElement("a");
  link.className = "toy-panel-link";
  link.href = listHref;
  link.textContent = listLabel;
  panel.append(grid, link);
  return panel;
}

/**
 * Render table A into container. groups: [{ name, label, items, toys }]; field: "category" | "ageBand".
 * onToySelect(toyId, tileElement) opens a card.
 */
export function renderRankedTable(container, { groups, field, caption, onToySelect }) {
  const largest = Math.max(...groups.map((group) => group.items));
  const table = document.createElement("div");
  table.className = "rank-table";

  const head = document.createElement("div");
  head.className = "rank-head";
  head.setAttribute("aria-hidden", "true");
  head.innerHTML = `<span>${field === "category" ? "Kind" : "Age"}</span><span class="rank-head-count">Toys</span>`;

  const list = document.createElement("ol");
  list.className = "rank-list";
  list.setAttribute("aria-label", caption);
  groups.forEach((group, index) => {
    const row = document.createElement("li");
    row.className = "rank-row";
    row.dataset.name = group.name;
    const panelId = `rank-${field}-${index}`;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "rank-open";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", panelId);
    button.setAttribute("aria-label", `${group.label}, ${pluralToys(group.items)}`);
    const name = document.createElement("span");
    name.className = "rank-name";
    name.textContent = group.label;
    const track = document.createElement("span");
    track.className = "rank-track";
    const bar = document.createElement("span");
    bar.className = "rank-bar";
    bar.style.setProperty("--share", String(group.items / largest));
    track.append(bar);
    const count = document.createElement("span");
    count.className = "rank-count";
    count.textContent = String(group.items);
    const chevron = document.createElement("span");
    chevron.className = "rank-chevron";
    chevron.setAttribute("aria-hidden", "true");
    button.append(name, track, count, buildStrip(group.toys), chevron);

    const kindParam = field === "category" ? `kind=${slug(group.name)}` : `age=${encodeURIComponent(group.name)}`;
    const panel = buildToyPanel(group.toys, {
      listHref: `#every-toy/list?${kindParam}`,
      listLabel: `${group.label} in the full list`,
    });
    panel.id = panelId;
    panel.hidden = true;

    button.addEventListener("click", () => {
      const open = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(open));
      panel.hidden = !open;
      row.toggleAttribute("data-open", open);
    });
    row.append(button, panel);
    list.append(row);
  });

  table.addEventListener("click", (event) => {
    const tile = event.target.closest(".toy-tile");
    if (tile) onToySelect(tile.dataset.toyId, tile);
  });
  table.append(head, list);
  container.replaceChildren(table);
}
