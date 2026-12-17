// The toy card: a modal <dialog> filled from a toy's existing <details> (name, image, count, meta).
// Nothing is regenerated: the text is copied and the image element (with its alt) cloned from the build-time markup.
// - Phones: the card rises from the bottom; drag it down (or tap above it) to dismiss.
// - Escape and the close button close it; a click on the backdrop closes it too.
// - On close it calls onClose(toyId), then returns focus to whatever opened it (a list row or a tile).

const COUNT_PATTERN = /\d+/;
const DISMISS_DRAG_PX = 90;        // drag the card down this far to let it go
const CLOSE_MS = 220;              // the slide-down before the dialog actually closes
const NOT_IN_PHOTO_NOTE = "Given separately, so it is not in the photo of the pile.";

/** Turn the list's quantity text ("x3") into the card's count line. */
function describeCount(quantityText) {
  const match = COUNT_PATTERN.exec(quantityText || "");
  if (!match) return (quantityText || "").trim();
  return `${Number(match[0])} given`;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Create the card controller. Returns { open(detailsElement, openerElement), close(), isOpen(), openToyId() }. */
export function createCard({ dialogElement, onOpen, onClose, beforeFocusReturn }) {
  const titleElement = dialogElement.querySelector("#card-title");
  const countElement = dialogElement.querySelector("#card-count");
  const metaElement = dialogElement.querySelector("#card-meta");
  const mediaElement = dialogElement.querySelector("#card-media");
  const handleElement = dialogElement.querySelector(".card-handle");
  let opener = null;
  let toyId = null;
  let closeTimer = 0;

  /** Slide the card away, then close the dialog (instant under reduced motion). */
  function closeAnimated() {
    if (!dialogElement.open || closeTimer) return;
    if (reducedMotion()) { dialogElement.close(); return; }
    dialogElement.dataset.closing = "";
    closeTimer = setTimeout(() => { closeTimer = 0; dialogElement.close(); }, CLOSE_MS);
  }

  dialogElement.addEventListener("click", (event) => {
    if (event.target === dialogElement) closeAnimated();   // a click outside the content box
  });
  dialogElement.addEventListener("cancel", (event) => { event.preventDefault(); closeAnimated(); });

  dialogElement.addEventListener("close", () => {
    clearTimeout(closeTimer);
    closeTimer = 0;
    delete dialogElement.dataset.closing;
    dialogElement.style.removeProperty("--drag");
    const closedToyId = toyId;
    toyId = null;
    onClose?.(closedToyId);
    beforeFocusReturn?.(opener);
    opener?.focus({ preventScroll: true });
    opener = null;
  });

  // Drag to dismiss: from the handle, or anywhere on the card while it is scrolled to the top.
  let dragStartY = null;
  dialogElement.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" || event.target.closest("button")) return;
    if (!event.target.closest(".card-handle") && dialogElement.scrollTop > 0) return;
    dragStartY = event.clientY;
  });
  dialogElement.addEventListener("pointermove", (event) => {
    if (dragStartY === null) return;
    const distance = Math.max(0, event.clientY - dragStartY);
    dialogElement.style.setProperty("--drag", `${distance}px`);
    dialogElement.toggleAttribute("data-dragging", distance > 0);
  });
  const endDrag = (event) => {
    if (dragStartY === null) return;
    const distance = event.clientY - dragStartY;
    dragStartY = null;
    dialogElement.toggleAttribute("data-dragging", false);
    if (distance > DISMISS_DRAG_PX) closeAnimated();
    else dialogElement.style.removeProperty("--drag");
  };
  dialogElement.addEventListener("pointerup", endDrag);
  dialogElement.addEventListener("pointercancel", endDrag);
  handleElement?.addEventListener("click", closeAnimated);

  function fill(detailsElement) {
    titleElement.textContent = detailsElement.querySelector(".toy-name")?.textContent.trim() || "";
    countElement.textContent = describeCount(detailsElement.querySelector(".toy-qty")?.textContent);
    const metaParts = [detailsElement.querySelector(".toy-meta")?.textContent.trim()].filter(Boolean);
    if (detailsElement.dataset.inPile === "false") metaParts.push(NOT_IN_PHOTO_NOTE);
    metaElement.textContent = metaParts.join(". ").replace(/\.\./g, ".");
    mediaElement.replaceChildren();
    const sourceImage = detailsElement.querySelector("img");
    if (sourceImage) {
      const image = sourceImage.cloneNode();
      image.loading = "eager";
      mediaElement.append(image);
    }
  }

  return {
    open(detailsElement, openerElement) {
      // Already open (a second tap on the scene): swap the content, keep the original opener.
      fill(detailsElement);
      toyId = detailsElement.dataset.toyId;
      if (!dialogElement.open) {
        opener = openerElement;
        dialogElement.showModal();
        dialogElement.scrollTop = 0;
      }
      onOpen?.(toyId);
    },
    close: closeAnimated,
    isOpen: () => dialogElement.open,
    openToyId: () => toyId,
  };
}
