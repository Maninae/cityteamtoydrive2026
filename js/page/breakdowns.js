// The By kind and By age views: their computed lede and one of two table designs.
// PROTOTYPE ONLY: the owner is choosing between table A (ranked rows, breakdown-ranked.js) and table B
// (kind-by-age matrix, breakdown-matrix.js). With no parameter the page shows the recommended mix: A on By kind,
// B's band-by-band layout on By age. `?table=a|b` forces one design on both views, and a small switch under
// each lede does the same in place. Once a design is chosen, delete the switch and the unused renderer.
import { renderRankedTable } from "./breakdown-ranked.js";
import { renderMatrix, renderAgeMix } from "./breakdown-matrix.js";
import { facts, groupsBy } from "./toy-facts.js";

const VARIANTS = ["a", "b"];
const VARIANT_PARAM = "table";
const DEFAULT_MIX = { kinds: "a", ages: "b" };

/** { kinds, ages } variants: the parameter forces both, otherwise the recommended mix. */
function currentVariants() {
  const requested = new URLSearchParams(location.search).get(VARIANT_PARAM);
  return VARIANTS.includes(requested) ? { kinds: requested, ages: requested } : { ...DEFAULT_MIX };
}

function buildSwitch(onChoose) {
  const wrapper = document.createElement("div");
  wrapper.className = "variant-switch";
  wrapper.setAttribute("role", "group");
  wrapper.setAttribute("aria-label", "Table design (prototype)");
  const label = document.createElement("span");
  label.textContent = "Table design";
  wrapper.append(label);
  for (const variant of VARIANTS) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.variant = variant;
    button.textContent = variant.toUpperCase();
    button.addEventListener("click", () => onChoose(variant));
    wrapper.append(button);
  }
  return wrapper;
}

/** Fill both views. onToySelect(toyId, opener) opens a card. */
export function setUpBreakdowns({ toysDocument, onToySelect }) {
  const sentences = facts(toysDocument);
  document.getElementById("kinds-lede").textContent = sentences.kinds;
  document.getElementById("ages-lede").textContent = `${sentences.ages} ${sentences.older}`;
  const kindsContainer = document.getElementById("breakdown-kinds");
  const agesContainer = document.getElementById("breakdown-ages");
  const switches = [];

  function render({ kinds, ages }) {
    if (kinds === "b") renderMatrix(kindsContainer, { toysDocument, onToySelect });
    else renderRankedTable(kindsContainer, { groups: groupsBy(toysDocument, "category"), field: "category", caption: "Toys by kind", onToySelect });
    if (ages === "b") renderAgeMix(agesContainer, { toysDocument });
    else renderRankedTable(agesContainer, { groups: groupsBy(toysDocument, "ageBand"), field: "ageBand", caption: "Toys by age", onToySelect });
    const shown = [kinds, ages];
    switches.forEach((control, index) => {
      for (const button of control.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.variant === shown[index]));
    });
  }

  function choose(variant) {
    const url = new URL(location.href);
    url.searchParams.set(VARIANT_PARAM, variant);
    history.replaceState(null, "", url);
    render({ kinds: variant, ages: variant });
  }

  for (const lede of ["kinds-lede", "ages-lede"]) {
    const control = buildSwitch(choose);
    document.getElementById(lede).after(control);
    switches.push(control);
  }
  render(currentVariants());
}
