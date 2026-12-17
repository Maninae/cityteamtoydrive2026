// The scrollytelling controller: a sticky stage (the pile photo, then the tile field) plus text steps
// that scroll past it. The active step is the last one whose top has crossed the trigger line.
// - Step 0 is the opening: the photo of the pile. The next step dissolves the photo into its tiles.
// - Scrolling back up activates the earlier step again; every move reverses the same way.
// - Reduced motion: no sticky stage and no movement. Each step after the opening gets a still panel.
// - Layouts are cached per step and recomputed only when the field's size changes.
import { mosaicLayout, groupedLayout } from "./tile-layouts.js";
import { createTileField } from "./tile-field.js";

const TRIGGER_LINE_FRACTION = 0.45;   // a step activates when its top passes this height of the viewport
const CAPTION_FADE_MS = 200;          // phone caption: fade out, swap words, fade in
const NARROW_FIELD_PX = 600;          // below this the label column may take more of the width
const LABEL_FRACTION = { narrow: 0.4, wide: 0.3 };

/**
 * Label metrics in the page's label fonts: the one-line width of a label, and its height when its name
 * must wrap inside a narrower column. Read once from a hidden probe, then measured with canvas.
 */
function createLabelMeasurer(fieldElement) {
  const probe = document.createElement("div");
  probe.className = "tile-label";
  probe.innerHTML = '<span class="tile-label-count">00</span><span class="tile-label-name">x</span>';
  probe.style.visibility = "hidden";
  fieldElement.append(probe);
  const [countElement, nameElement] = probe.children;
  const countStyle = getComputedStyle(countElement);
  const nameStyle = getComputedStyle(nameElement);
  const countColumn = countElement.getBoundingClientRect().width;
  const gap = parseFloat(nameStyle.marginLeft) || 0;
  const nameLineHeight = parseFloat(nameStyle.lineHeight) || parseFloat(nameStyle.fontSize) * 1.25;
  const countHeight = countElement.getBoundingClientRect().height;
  const countFont = countStyle.font;
  const nameFont = nameStyle.font;
  probe.remove();
  const context = document.createElement("canvas").getContext("2d");
  const nameWidth = (text) => { context.font = nameFont; return context.measureText(text).width; };
  const countWidth = (group) => { context.font = countFont; return Math.max(countColumn, context.measureText(String(group.count)).width); };

  /** Lines a name needs at a given width, wrapping greedily at spaces like the browser does. */
  function linesAt(name, available) {
    let lines = 1;
    let line = "";
    for (const word of name.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && nameWidth(candidate) > available) { lines += 1; line = word; } else { line = candidate; }
    }
    return lines;
  }
  return {
    naturalWidth: (group) => Math.ceil(countWidth(group) + gap + nameWidth(group.name) + 2),
    heightAt: (group, columnWidth) =>
      Math.max(countHeight, linesAt(group.name, columnWidth - countWidth(group) - gap - 2) * nameLineHeight),
  };
}

function layoutFor(step, tiles, width, height, labels) {
  if (step.layout === "photo" || step.layout === "mosaic") return mosaicLayout(tiles, width, height);
  const maxLabelFraction = width < NARROW_FIELD_PX ? LABEL_FRACTION.narrow : LABEL_FRACTION.wide;
  return groupedLayout(step.groups, width, height, labels, { maxLabelFraction });
}

/** Write each step's computed sentence into its box. */
function fillStepCopy(steps, stepElements) {
  steps.forEach((step, index) => {
    const copyElement = stepElements[index].querySelector(".step-copy");
    if (copyElement && step.copy) copyElement.textContent = step.copy;
  });
}

/** Wire the story. Returns { destroy() } (tests only). */
export function createStory({ storyElement, fieldElement, photoElement, steps, tiles, onTileActivate, reducedMotion }) {
  const stepElements = steps.map((step) => storyElement.querySelector(`.step[data-step="${step.id}"]`));
  fillStepCopy(steps, stepElements);

  if (reducedMotion) {
    storyElement.dataset.mode = "static";
    steps.forEach((step, index) => {
      if (step.layout === "photo") return;
      const panel = document.createElement("div");
      panel.className = "tile-field tile-field--static";
      panel.setAttribute("aria-hidden", "true");
      stepElements[index].querySelector(".step-box").after(panel);
      const field = createTileField(panel, tiles, { onTileActivate });
      const labels = createLabelMeasurer(panel);
      const draw = () => {
        const layout = layoutFor(step, tiles, panel.clientWidth, panel.clientHeight, labels);
        field.apply(layout, { animate: false, emphasis: step.emphasis, interactive: step.id === "products" });
      };
      new ResizeObserver(draw).observe(panel);
    });
    return { destroy() {} };
  }

  storyElement.dataset.mode = "scroll";
  const field = createTileField(fieldElement, tiles, { onTileActivate });
  const labels = createLabelMeasurer(fieldElement);
  let cache = new Map();
  let cachedSize = "";
  let activeIndex = -1;   // -1: never drawn

  function layoutOf(index) {
    const size = `${fieldElement.clientWidth}x${fieldElement.clientHeight}`;
    if (size !== cachedSize) { cache = new Map(); cachedSize = size; }
    if (!cache.has(index)) {
      cache.set(index, layoutFor(steps[index], tiles, fieldElement.clientWidth, fieldElement.clientHeight, labels));
    }
    return cache.get(index);
  }

  function show(index, animate) {
    const step = steps[index];
    if (step.layout === "photo") {
      field.hide(layoutOf(index), { animate });
    } else {
      field.apply(layoutOf(index), { animate, emphasis: step.emphasis, interactive: step.id === "products" });
    }
    photoElement.toggleAttribute("data-shown", step.layout === "photo");
    photoElement.toggleAttribute("data-animating", animate);
    stepElements.forEach((element, i) => element.toggleAttribute("data-active", i === index));
    showCaption(index, animate);
    storyElement.dataset.activeStep = step.id;
  }

  function currentIndex() {
    const line = innerHeight * TRIGGER_LINE_FRACTION;
    let index = 0;
    stepElements.forEach((element, i) => {
      if (element.getBoundingClientRect().top <= line) index = i;
    });
    return index;
  }

  // Phones show the active step's words in a caption under the field (the step boxes themselves are
  // scroll spacers there); wide screens hide the caption and show the boxes in a column.
  const captionElement = storyElement.querySelector("#story-caption");
  let captionTimer = 0;
  function showCaption(index, animate) {
    clearTimeout(captionTimer);
    const fill = () => {
      const words = stepElements[index].querySelector(".step-box").cloneNode(true);
      for (const element of [words, ...words.querySelectorAll("[id]")]) element.removeAttribute("id");
      captionElement.replaceChildren(...words.childNodes);
      captionElement.dataset.step = steps[index].id;
      captionElement.toggleAttribute("data-shown", true);
    };
    if (!animate) { fill(); return; }
    captionElement.toggleAttribute("data-shown", false);
    captionTimer = setTimeout(fill, CAPTION_FADE_MS);
  }

  function update() {
    const index = currentIndex();
    if (index === activeIndex) return;
    const firstDraw = activeIndex === -1;
    activeIndex = index;
    show(index, !firstDraw);
  }

  // The observer only says "something crossed"; currentIndex() reads the few step boxes to decide,
  // which stays right when a fast scroll skips a step.
  const thresholds = Array.from({ length: 11 }, (_, i) => i / 10);
  const observer = new IntersectionObserver(update, { threshold: thresholds });
  stepElements.forEach((element) => observer.observe(element));
  addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });

  new ResizeObserver(() => {
    if (activeIndex === -1) { update(); return; }
    show(activeIndex, false);
  }).observe(fieldElement);

  return { destroy() { observer.disconnect(); } };
}
