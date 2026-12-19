import { bindRelight } from "./webview/relight.js";
import { setSpaceWarpWorker } from "./webview/space-fx.js";
import spaceWarpWorker from "./webview/space-warp.worker.js";
import "./webview/oil-painting.js";
import "./webview/post-fx.js";
import "./webview/post-fx/webgl-renderer.js";

setSpaceWarpWorker(spaceWarpWorker);

// Publish only once all tool implementations and their worker sources are ready.
const modules = window.PixelRunnerModules;
modules.toolOpeners = {
  relight: bindRelight,
  oilPainting: modules.oilPainting.bindActions,
  spaceFx() {
    modules.spaceFx.bindSpaceFxActions();
    return modules.spaceFx.openModal;
  },
  postFx() {
    modules.postFx.bindActions();
    return modules.postFx.openModal;
  }
};
