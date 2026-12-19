import { installRenderWorker } from "./render-worker.js";
import { renderModelFrame } from "./relight-model-preview.js";

installRenderWorker(renderModelFrame);
