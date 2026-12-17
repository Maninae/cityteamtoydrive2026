// One toy as a tappable tile, shared by the breakdown tables and the cloud so a toy looks the same
// wherever it appears.
// - With a photo: the toy's card image, cropped square, with a "×3" badge when more than one was given.
// - Without a photo: the toy's name set in the display face on a plain tile. Never an empty box.
// The tile carries data-toy-id; callers route clicks to the card.

const CARDS_BASE = "data/";   // toys.json card URLs are relative to data/

/**
 * Build a <button class="toy-tile">. Options:
 * - deferImage: put the image URL in data-src instead of src (the cloud loads it when it scrolls near).
 */
export function createToyTile(toy, { deferImage = false } = {}) {
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "toy-tile";
  tile.dataset.toyId = toy.id;
  const quantityWords = toy.quantity > 1 ? `, ${toy.quantity} given` : "";
  tile.setAttribute("aria-label", `${toy.name}${quantityWords}`);
  if (toy.card) {
    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "async";
    image.draggable = false;
    image.width = 160;
    image.height = 160;
    if (deferImage) image.dataset.src = CARDS_BASE + toy.card;
    else { image.loading = "lazy"; image.src = CARDS_BASE + toy.card; }
    tile.append(image);
  } else {
    tile.classList.add("toy-tile--named");
    const name = document.createElement("span");
    name.className = "toy-tile-name";
    name.textContent = toy.name;
    tile.append(name);
  }
  if (toy.quantity > 1) {
    const badge = document.createElement("span");
    badge.className = "toy-badge";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = `×${toy.quantity}`;
    tile.append(badge);
  }
  return tile;
}
