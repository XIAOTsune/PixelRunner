import { createRenderWorker } from "./render-worker.js";
import { renderModelFrame } from "./relight-model-preview.js";

import { createCatalogLoader } from "./local-catalog.js";

export const loadRelightMeshes = createCatalogLoader("dist/relight-meshes.js", () => {
  const meshes = globalThis.PixelRunnerRelightMeshes;
  return meshes?.head ? meshes : null;
});

export function createModelQueue(script, present) {
  const worker = createRenderWorker(script, {
    prepare: input => ({ input, transfer: [] }),
    length: (_, { size }) => size * size * 4
  });
  let active, queued, cache = {};

  async function run(job) {
    active = job;
    const { id, params } = job;
    let packed;
    try {
      packed = await loadRelightMeshes();
    } catch (error) {
      if (active === job) {
        active = queued = null;
        console.warn(error);
      }
      return;
    }
    if (active !== job) return;
    const mesh = packed[id] || packed.head;
    let pixels = await worker.run(mesh, params);
    if (active !== job) return;
    const next = queued;
    active = queued = null;
    // Do not starve the preview by cancelling every frame during a drag.
    // Finish one, then jump to the latest pose, skipping intermediate inputs.
    if (!next || next.id === id) {
      pixels ??= renderModelFrame(mesh, params, null, cache);
      present(id, params.size, pixels);
    }
    if (next) run(next);
  }

  return {
    request(id, params) {
      if (active) queued = { id, params };
      else run({ id, params });
    },
    dispose() {
      worker.dispose();
      active = queued = null;
      cache = {};
    }
  };
}
