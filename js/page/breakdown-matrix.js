// Table B: "how many of what, for whom".
// - By kind: a kind-by-age matrix. Rows are kinds (largest first), columns are age bands (youngest
//   first, All ages last), with row and column totals. A cell's shade follows its count, and the count
//   is always printed, so the shade never has to be read on its own. Tapping a cell lists its toys below.
// - By age: one row per age band with its count and bar, then the kinds that make it up, largest first,
//   each a link to exactly those toys in the Every toy list.
import { buildToyPanel } from "./breakdown-ranked.js";
import { ageLabel, ageShort, kindByAge, kindMixForAge, slug } from "./toy-facts.js";

const pluralToys = (n) => `${n} ${n === 1 ? "toy" : "toys"}`;
const listHref = (kind, age) => `#every-toy/list?kind=${slug(kind)}&age=${encodeURIComponent(age)}`;

function cellElement(kind, age, items, largestCell) {
  const cell = document.createElement("td");
  cell.className = "matrix-cell";
  cell.dataset.age = age;
  cell.dataset.items = String(items);
  if (!items) {
    cell.classList.add("matrix-cell--empty");
    return cell;
  }
  // Square root, so a cell of 1 is still visible next to a cell of 11.
  cell.style.setProperty("--fill", Math.sqrt(items / largestCell).toFixed(3));
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = String(items);
  button.setAttribute("aria-label", `${kind}, ${ageLabel(age).toLowerCase()}: ${pluralToys(items)}`);
  button.setAttribute("aria-pressed", "false");
  button.dataset.kind = kind;
  cell.append(button);
  return cell;
}

/** Render the matrix for the By kind view. onToySelect(toyId, tile) opens a card. */
export function renderMatrix(container, { toysDocument, onToySelect }) {
  const matrix = kindByAge(toysDocument);
  const largestCell = Math.max(...matrix.kinds.flatMap((kind) => matrix.ages.map((age) => matrix.cell(kind.name, age.name).items)));

  const table = document.createElement("table");
  table.className = "matrix";
  const headCells = matrix.ages.map((age) => `<th scope="col" class="matrix-age" title="${ageLabel(age.name)}">${ageShort(age.name)}</th>`).join("");
  table.innerHTML = `<caption class="visually-hidden">Toys by kind and by age</caption>`
    + `<thead><tr class="matrix-group-row"><td></td><th scope="colgroup" colspan="${matrix.ages.length}" class="matrix-group">Ages</th><td></td></tr>`
    + `<tr><th scope="col" class="matrix-corner">Kind</th>${headCells}<th scope="col" class="matrix-total-head">Total</th></tr></thead>`;

  const body = document.createElement("tbody");
  for (const kind of matrix.kinds) {
    const row = document.createElement("tr");
    const header = document.createElement("th");
    header.scope = "row";
    header.textContent = kind.name;
    row.append(header);
    for (const age of matrix.ages) row.append(cellElement(kind.name, age.name, matrix.cell(kind.name, age.name).items, largestCell));
    const total = document.createElement("td");
    total.className = "matrix-total";
    total.textContent = String(kind.items);
    row.append(total);
    body.append(row);
  }
  const foot = document.createElement("tfoot");
  const grand = matrix.ages.reduce((sum, age) => sum + age.items, 0);
  foot.innerHTML = `<tr><th scope="row">Total</th>${matrix.ages.map((age) => `<td class="matrix-total">${age.items}</td>`).join("")}`
    + `<td class="matrix-total matrix-grand">${grand}</td></tr>`;
  table.append(body, foot);

  const wrap = document.createElement("div");
  wrap.className = "matrix-wrap";
  wrap.append(table);
  const layoutElement = document.createElement("div");
  layoutElement.className = "matrix-layout";
  const detail = document.createElement("div");
  detail.className = "matrix-detail";
  detail.setAttribute("aria-live", "polite");
  const hint = document.createElement("p");
  hint.className = "matrix-hint";
  hint.textContent = "Tap a number to see those toys.";
  detail.append(hint);

  table.addEventListener("click", (event) => {
    const button = event.target.closest(".matrix-cell button");
    if (!button) return;
    const age = button.parentElement.dataset.age;
    const kind = button.dataset.kind;
    for (const pressed of table.querySelectorAll('button[aria-pressed="true"]')) pressed.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-pressed", "true");
    const { items, toys } = matrix.cell(kind, age);
    const heading = document.createElement("h3");
    heading.className = "matrix-detail-title";
    heading.innerHTML = `${kind}, ${ageLabel(age).toLowerCase()} <span class="matrix-detail-count">${pluralToys(items)}</span>`;
    detail.replaceChildren(heading, buildToyPanel(toys, { listHref: listHref(kind, age), listLabel: "These toys in the full list" }));
    if (matchMedia("(max-width: 899px)").matches) detail.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
  detail.addEventListener("click", (event) => {
    const tile = event.target.closest(".toy-tile");
    if (tile) onToySelect(tile.dataset.toyId, tile);
  });
  layoutElement.append(wrap, detail);
  container.replaceChildren(layoutElement);
}

/** Render the By age view's variant B: each band with the kinds inside it. */
export function renderAgeMix(container, { toysDocument }) {
  const bands = toysDocument.ageBands;
  const largest = Math.max(...bands.map((band) => band.items));
  const list = document.createElement("ol");
  list.className = "mix-list";
  list.setAttribute("aria-label", "Toys by age, with the kinds in each age group");
  for (const band of bands) {
    const row = document.createElement("li");
    row.className = "mix-row";
    row.innerHTML = `<div class="mix-head"><span class="rank-name">${ageLabel(band.name)}</span>`
      + `<span class="rank-track" aria-hidden="true"><span class="rank-bar" style="--share:${band.items / largest}"></span></span>`
      + `<span class="rank-count">${band.items}</span></div>`;
    const kinds = document.createElement("p");
    kinds.className = "mix-kinds";
    for (const entry of kindMixForAge(toysDocument, band.name)) {
      const item = document.createElement("a");
      item.className = "mix-item";
      item.href = listHref(entry.name, band.name);
      item.dataset.items = String(entry.items);
      item.innerHTML = `<span class="mix-name"></span> <span class="mix-count">${entry.items}</span>`;
      item.firstChild.textContent = entry.name;
      kinds.append(item);
    }
    row.append(kinds);
    list.append(row);
  }
  container.replaceChildren(list);
}
