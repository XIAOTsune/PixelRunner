import { getSelectionBounds, toNumberValue } from "./document.js";

// Subscribe to specific actions, not the development-only "all" listener. History
// changes also cover undo/redo and selection tools with tool-specific event names.
const coreEvents = ["select", "open", "close", "make", "set"];
const events = [
  ...coreEvents, "deselect", "addTo", "subtractFrom",
  "intersectWith", "inverse", "crop", "imageSize", "canvasSize", "historyStateChanged"
];

function snapshot(app) {
  const doc = app.documents?.length === 0 ? null : app.activeDocument;
  const bounds = getSelectionBounds(doc);
  return {
    type: "pixelrunner.ps.documentChanged",
    hasActiveDocument: Boolean(doc),
    documentId: Number(doc?.id) || 0,
    title: doc ? String(doc.title || doc.name || "Untitled") : "",
    width: toNumberValue(doc?.width) || 0,
    height: toNumberValue(doc?.height) || 0,
    hasSelection: Boolean(bounds),
    selectionWidth: bounds ? bounds.right - bounds.left : 0,
    selectionHeight: bounds ? bounds.bottom - bounds.top : 0
  };
}

export function createDocumentMonitor({ app, action }, target) {
  let visible = false, disposed = false, timer = null, last = "";
  let registration, registeredNames = null, cleanup;

  function removeListener(names) {
    if (!names) return Promise.resolve();
    try {
      return Promise.resolve(action.removeNotificationListener(names, onAction))
        .catch(error => console.warn("[PixelRunner] Document listener cleanup failed:", error.message));
    } catch (error) {
      console.warn("[PixelRunner] Document listener cleanup failed:", error.message);
      return Promise.resolve();
    }
  }

  function publish(retry = true) {
    if (!visible || disposed) return;
    try {
      const message = snapshot(app);
      const key = JSON.stringify(message);
      if (key === last) return;
      target.postMessage(message);
      last = key;
    } catch (_) {
      // A closing document can disappear between DOM property reads.
      if (retry) schedule(false);
    }
  }

  function schedule(retry) {
    clearTimeout(timer);
    timer = setTimeout(() => publish(retry), 260);
  }

  function onAction(event, descriptor) {
    if (!visible || disposed) return;
    const ref = descriptor?._target?.[0]?._ref;
    if ((event === "select" || event === "set") && (ref === "layer" || ref === "brush" || ref === "tool")) return;
    schedule(true);
  }

  async function register() {
    if (!action?.addNotificationListener || !action.removeNotificationListener) return;
    // Older hosts may reject an entire subscription for one unsupported event.
    for (const names of [events, coreEvents]) {
      if (disposed) return;
      try {
        await action.addNotificationListener(names, onAction);
        registeredNames = names;
        return names;
      } catch (error) {
        if (names === coreEvents) console.warn("[PixelRunner] Document notifications unavailable:", error.message);
      }
    }
  }

  function setVisible(next) {
    if (disposed || visible === next) return;
    visible = next;
    clearTimeout(timer);
    if (visible) {
      registration ??= register();
      last = "";
      publish();
    }
  }

  function dispose() {
    disposed = true;
    clearTimeout(timer);
    if (cleanup) return cleanup;
    if (registeredNames) {
      const names = registeredNames;
      registeredNames = null;
      cleanup = removeListener(names);
      return cleanup;
    }
    // A panel may be destroyed before Photoshop finishes adding the listener.
    cleanup = registration?.then(names => {
      if (!names || !registeredNames) return;
      registeredNames = null;
      return removeListener(names);
    }).catch(error => console.warn("[PixelRunner] Document listener cleanup failed:", error.message));
    return cleanup;
  }

  return { setVisible, dispose };
}
