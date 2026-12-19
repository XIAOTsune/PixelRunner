import { installRenderWorker } from "./render-worker.js";
import { renderPhotoFrame } from "./relight-render.js";

installRenderWorker(renderPhotoFrame);
