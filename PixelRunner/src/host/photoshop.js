import {
  captureDocumentPreview,
  deleteSelectionSnapshot,
  getActiveDocumentInfo,
  placeImageFromUrl,
  placeSkinRetouchGroup,
  runToolAction
} from "./photoshop/service.js";

(function initPixelRunnerHostPhotoshop(global) {
  global.PixelRunnerHost = global.PixelRunnerHost || {};
  global.PixelRunnerHost.photoshop = {
    getActiveDocumentInfo,
    captureDocumentPreview,
    deleteSelectionSnapshot,
    runToolAction,
    placeImageFromUrl,
    placeSkinRetouchGroup
  };
})(window);
