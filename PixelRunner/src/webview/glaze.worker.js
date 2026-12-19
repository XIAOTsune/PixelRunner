import { installRenderWorker } from "./render-worker.js";
import { renderGlazePreview } from "./glaze-preview.js";

// The optional fifth parameter of renderGlazePreview is a strip height, not diagnostics.
installRenderWorker((source, params, progress, cache) => renderGlazePreview(source, params, progress, cache));
