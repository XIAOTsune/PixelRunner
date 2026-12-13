import {
  captureDocumentPreview,
  deleteSelectionSnapshot,
  getActiveDocumentInfo,
  placeImageFromUrl,
  readFaceAssetChunk,
  runToolAction
} from "./photoshop/service.js";

(function initPixelRunnerHostPhotoshop(global) {
  global.PixelRunnerHost = global.PixelRunnerHost || {};
  global.PixelRunnerHost.photoshop = {
    getActiveDocumentInfo,
    captureDocumentPreview,
    deleteSelectionSnapshot,
    readFaceAssetChunk,
    runToolAction,
    placeImageFromUrl
  };
})(window);
