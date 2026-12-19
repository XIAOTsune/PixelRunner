import { createRenderWorker } from "./render-worker.js";
import { renderPhotoFrame } from "./relight-render.js";

export function createPhotoQueue(script, present) {
  const worker = createRenderWorker(script, {
    prepare(surface) {
      // Keep an intact surface for original view and CPU fallback. Transfer
      // these copies only once per source, not on each slider movement.
      const base = surface.base.slice(), normals = surface.normals.slice(), depth = surface.depth.slice();
      return { input: { ...surface, base, normals, depth }, transfer: [base.buffer, normals.buffer, depth.buffer] };
    },
    length: surface => surface.base.length
  });
  let active, queued;
  async function run(job) {
    active = job;
    const { surface, params } = job;
    const pixels = await worker.run(surface, params);
    if (job !== active) return;
    const next = queued;
    active = queued = null;
    // As in the rig, keep presenting frames during continuous drags, but
    // never present the previous source or the wrong view.
    if (!next || (next.surface === surface && next.params.map === params.map)) {
      present(surface, params.map, pixels ?? renderPhotoFrame(surface, params));
    }
    if (next) run(next);
  }
  return {
    request(surface, params) {
      const job = { surface, params };
      if (active) queued = job;
      else run(job);
    },
    dispose() {
      active = queued = null;
      worker.dispose();
    }
  };
}
