// "Every toy": the build's list (docs/SPEC.md 0.3.2) turned into a browsable thumbnail grid.
// Enhancement only: each <summary> gets a thumbnail (a copy of the toy's own card image, or a quiet gift
// mark), each kind's heading gets its count, and a click on a row opens the card instead of expanding.
// - The quantity becomes a small badge on the thumbnail, shown only when more than one was given.
import { DOM } from "../contracts.js";

const GIFT_GLYPH = '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round">'
  + '<rect x="4" y="10" width="16" height="10" rx="1"/><rect x="3" y="7" width="18" height="3.5" rx="0.8"/>'
  + '<path d="M12 7v13"/><path d="M12 7c-1.6-3.2-5.6-3.4-5-.9.3 1.2 3 1 5 .9zM12 7c1.6-3.2 5.6-3.4 5-.9-.3 1.2-3 1-5 .9z"/></g></svg>';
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
      thumb.classList.add("toy-thumb--plain");
      thumb.innerHTML = GIFT_GLYPH;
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
