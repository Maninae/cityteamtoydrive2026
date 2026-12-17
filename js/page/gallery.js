// "Every toy": the build's list (docs/SPEC.md 0.3.2) turned into a browsable thumbnail grid.
// Enhancement only: each <summary> gets a thumbnail (a copy of the toy's own card image, or its name
// on a plain tile), each kind's heading gets its count, and a click on a row opens the card instead of expanding.
// - The quantity becomes a small badge on the thumbnail, shown only when more than one was given.
// - A toy without a photo gets its name set on a plain tile (the same treatment as toy-tile.js), and the
//   caption under it is hidden so the name is not printed twice.
import { DOM } from "../contracts.js";

const QUANTITY_PATTERN = /\d+/;

/** "24 toys" under each kind's heading, from the published counts. */
function addHeadingCounts(toysElement, itemsByCategory) {
  for (const heading of toysElement.querySelectorAll("h2")) {
    const items = itemsByCategory.get(heading.textContent.trim());
    if (!items) continue;
    const count = document.createElement("span");
    count.className = "kind-count";
    count.textContent = `${items} ${items === 1 ? "toy" : "toys"}`;
    heading.append(" ", count);
  }
}

/** Thumbnails, heading counts, and row clicks routed to onSelect(detailsElement, summaryElement). */
export function enhanceGallery(toysElement, { itemsByCategory, onSelect }) {
  if (!toysElement) return;
  toysElement.classList.add("toy-gallery");
  addHeadingCounts(toysElement, itemsByCategory);
  for (const details of toysElement.querySelectorAll(`details[${DOM.TOY_ID_ATTRIBUTE}]`)) {
    const summary = details.querySelector("summary");
    const thumb = document.createElement("span");
    thumb.className = "toy-thumb";
    thumb.setAttribute("aria-hidden", "true");
    const cardImage = details.querySelector("img");
    if (cardImage) {
      const image = cardImage.cloneNode();
      image.alt = "";
      image.loading = "lazy";
      thumb.append(image);
    } else {
      thumb.classList.add("toy-tile--named");
      const name = document.createElement("span");
      name.className = "toy-tile-name";
      name.textContent = summary.querySelector(".toy-name")?.textContent.trim() || "";
      thumb.append(name);
    }
    const quantityElement = summary.querySelector(".toy-qty");
    const quantity = Number(QUANTITY_PATTERN.exec(quantityElement?.textContent || "")?.[0] || 1);
    quantityElement?.setAttribute("aria-label", `${quantity} given`);
    if (quantity > 1) {
      const badge = document.createElement("span");
      badge.className = "toy-badge";
      badge.textContent = `×${quantity}`;
      thumb.append(badge);
    }
    summary.dataset.quantity = String(quantity);
    summary.prepend(thumb);
  }
  toysElement.addEventListener("click", (event) => {
    const summary = event.target.closest("summary");
    const details = summary?.parentElement;
    if (!details?.matches(`details[${DOM.TOY_ID_ATTRIBUTE}]`)) return;
    event.preventDefault();
    onSelect(details, summary);
  });
}
