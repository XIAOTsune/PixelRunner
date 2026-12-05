import {
  captureDocumentPreview,
  deleteSelectionSnapshot,
  getActiveDocumentInfo,
  placeImageFromUrl,
  placeSkinRetouchGroup,
  placeSkinRetouchPixels,
  runToolAction,
  stageSkinRetouchPixels
} from "./photoshop/service.js";

(function initPixelRunnerHostPhotoshop(global) {
  global.PixelRunnerHost = global.PixelRunnerHost || {};
  global.PixelRunnerHost.photoshop = {
    getActiveDocumentInfo,
    captureDocumentPreview,
    deleteSelectionSnapshot,
    runToolAction,
    placeImageFromUrl,
    placeSkinRetouchGroup,
    placeSkinRetouchPixels,
    stageSkinRetouchPixels
  };
})(window);
