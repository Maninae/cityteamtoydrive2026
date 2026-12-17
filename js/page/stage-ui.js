// The stage's small overlays, driven by viewer events: which layer shows (poster or 3D), the loading
// bar, the status note (a persistent message plus brief hints), and the reload / load / back buttons.

export const STAGE_VIEW = Object.freeze({ LOADING: "loading", LIVE: "3d", POSTER: "poster" });

/** Create the overlay controller for the stage elements. */
export function createStageUi({ stageElement, loadbarElement, noteElement, reloadButton, loadButton, backButton }) {
  const fillElement = loadbarElement.querySelector(".loadbar-fill");
  let persistentNote = "";
  let hintTimer = 0;

  const renderNote = (text) => { noteElement.textContent = text; };

  return {
    /** "loading" (poster under a transparent canvas), "3d" (canvas drawn) or "poster" (canvas hidden). */
    setView(view) { stageElement.dataset.view = view; },

    /** null hides the bar; "indeterminate" sweeps; a number in [0, 1] fills to that fraction. */
    setLoading(progress) {
      loadbarElement.hidden = progress === null;
      if (progress === "indeterminate") {
        loadbarElement.dataset.indeterminate = "";
        return;
      }
      delete loadbarElement.dataset.indeterminate;
      if (typeof progress === "number") {
        loadbarElement.style.setProperty("--progress", String(Math.min(1, Math.max(0, progress))));
      }
    },

    /** A message that stays until replaced (empty string clears it). */
    setNote(text) {
      persistentNote = text;
      if (!hintTimer) renderNote(text);
    },

    /** A short message that replaces the note for a few seconds, then gives the persistent note back. */
    flashHint(text, durationMs) {
      clearTimeout(hintTimer);
      renderNote(text);
      hintTimer = setTimeout(() => { hintTimer = 0; renderNote(persistentNote); }, durationMs);
    },

    showReload(visible) { reloadButton.hidden = !visible; },
    showLoad(label) { loadButton.hidden = !label; if (label) loadButton.textContent = label; },
    showBack(visible) { backButton.hidden = !visible; },
  };
}
