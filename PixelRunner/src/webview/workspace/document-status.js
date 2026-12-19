import { matchClosestStandardAspectRatio } from "../../shared/gemini-config.js";
import { onLocaleChange, pickLocaleText } from "../../shared/i18n.js";

// Display only: capture and placement still query the active document independently.
export function bindDocumentStatus(runtime) {
  const hint = document.getElementById("psDocumentStatus");
  if (!hint) return;
  let ratio = "";
  function render() {
    hint.hidden = !ratio;
    hint.textContent = ratio ? pickLocaleText("建议", "Suggested") + " " + ratio : "";
  }
  runtime.listenForDocumentChanges(({ hasActiveDocument, width, height, hasSelection, selectionWidth, selectionHeight }) => {
    const w = Math.round(hasSelection ? selectionWidth : width);
    const h = Math.round(hasSelection ? selectionHeight : height);
    ratio = hasActiveDocument && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0
      ? matchClosestStandardAspectRatio(w, h) : "";
    render();
  });
  onLocaleChange(render);
}
