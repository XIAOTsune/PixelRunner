// Optional headless Chrome probe. No WebGL or network dependency in the plugin.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { build } from "esbuild";
import { renderWorkers } from "./render-workers.mjs";
import { scene } from "./bench-full-render.mjs";

// Compare just the local colour mean / variance operator, not the whole effect.
function experiment(gl, input, reference, badShader = false) {
  if (!gl || gl.isContextLost() || !gl.getExtension("EXT_color_buffer_float")) return { fallback: "CPU" };
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const program = gl.createProgram();
  function attach(type, code) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, `#version 300 es\n${code}`);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  attach(gl.VERTEX_SHADER, badShader ? "invalid" : `void main(){
    gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
  }`);
  attach(gl.FRAGMENT_SHADER, `precision highp float;
    uniform highp usampler2D image;
    out vec4 result;
    void main(){
      vec3 rgb=vec3(0.); float weight=0.,sq=0.;
      const vec3 luma=vec3(.299,.587,.114);
      for(int y=-4;y<=4;y++) for(int x=-4;x<=4;x++) {
        ivec2 p=ivec2(gl_FragCoord.xy)+ivec2(x,y);
        if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,textureSize(image,0)))) continue;
        vec4 c=vec4(texelFetch(image,p,0)); float lum=dot(c.rgb,luma);
        rgb+=c.rgb*c.a; weight+=c.a; sq+=c.a*lum*lum;
      }
      float inv=weight==0.?0.:1./weight; float avg=dot(rgb,luma)*inv;
      result=vec4(rgb*inv,max(0.,sq*inv-avg*avg));
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const n = input.width;
  function texture(format) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, n, n);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    return t;
  }
  const output = texture(gl.RGBA32F);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, output, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error("float framebuffer");
  const source = texture(gl.RGBA8UI);
  const pixels = new Float32Array(reference.length), ms = [];
  gl.viewport(0, 0, n, n);
  for (let i = 0; i < 4; i++) {
    const start = performance.now();
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array(input.data.buffer));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, pixels);
    if (gl.getError() || gl.isContextLost()) throw Error("GPU readback failed");
    if (i) ms.push(performance.now() - start);
  }
  gl.deleteTexture(source); gl.deleteTexture(output); gl.deleteFramebuffer(fb); gl.deleteProgram(program);
  let max = 0, sum = 0, changed = 0, changedPixels = 0, lastChanged = -1;
  for (let i = 0; i < pixels.length; i++) {
    const diff = Math.abs(pixels[i] - reference[i]);
    if (!Number.isFinite(diff)) throw Error("non-finite data");
    max = Math.max(max, diff); sum += diff; changed += Number(diff !== 0);
    if (diff && (i >> 2) !== lastChanged) {
      lastChanged = i >> 2;
      changedPixels++;
    }
  }
  return { renderer, ms, max, mean: sum / pixels.length, changed: changed / pixels.length, changedPixels: changedPixels / (n * n) };
}

const bundle = await build({
  stdin: { resolveDir: import.meta.dirname, contents: `
    import { imageDataToBlob, resolveCapturedImageSource, loadImage, imageToImageData } from '../src/webview/effect-image.js';
    import { stageBlobForPlacement } from '../src/webview/placement-transfer.js';
    import { stageDownloadTransfer, readDownloadTransferChunk, createUploadTransfer, appendUploadTransferChunk,
      consumeUploadTransfer } from '../src/host/bridge-transfer.js';
    import { arrayBufferToBase64, base64ToUint8Array } from '../src/shared/binary-base64.js';
    import { average, renderGlazeTile, glazeDefaults } from '../src/shared/color-glaze.js';
    import { renderTrace } from '../src/shared/render-trace.js';
    import { createTilePool } from '../src/webview/tile-pool.js';
    import { createRenderWorker } from '../src/webview/render-worker.js';
    import oil from '../src/webview/oil.worker.js';
    import glaze from '../src/webview/glaze-tile.worker.js';
    ${scene}
    ${experiment}
    // Exercise the production codecs with local JSON messages. No native IPC or Photoshop.
    async function pngProbe() {
      const handlers = { 'bridge.readTransferChunk': readDownloadTransferChunk,
        'bridge.createUploadTransfer': createUploadTransfer, 'bridge.appendUploadTransferChunk': appendUploadTransferChunk };
      const wire = value => JSON.parse(JSON.stringify(value));
      const host = async (name, [payload]) => wire(handlers[name](wire(payload)));
      const samples = [];
      for (const [width, height] of [[1920,1080], [3840,2160], [6000,4000]]) {
        const image = new ImageData(scene(width, height).data, width, height);
        for (let run = 0; run < 4; run++) {
          const trace = renderTrace(true, { width, height, run });
          const png = await imageDataToBlob(image, 'image/png', trace);
          const upload = await stageBlobForPlacement(host, png);
          const bytes = upload.transferId ? new Uint8Array(consumeUploadTransfer(upload.transferId).buffer) :
            base64ToUint8Array(wire(upload).dataUrl.split(',')[1]);
          trace.mark('upload');
          const original = new Uint8Array(await png.arrayBuffer());
          if (bytes.length !== original.length || bytes.some((v,i) => v !== original[i])) throw Error('Upload changed PNG');
          const transfer = stageDownloadTransfer({ base64: arrayBufferToBase64(bytes) });
          trace.mark('verifyAndStage');
          const source = await resolveCapturedImageSource(host, { transfer });
          trace.mark('download');
          try {
            const decoded = await loadImage(source.url);
            trace.mark('load');
            const result = imageToImageData(decoded);
            trace.mark('imageData');
            if (result.width !== width || result.height !== height) throw Error('Wrong PNG size');
            for (let i = 3; i < result.data.length; i += 4) {
              if (result.data[i] !== image.data[i]) throw Error('Alpha changed');
            }
          } finally { source.revoke(); }
          samples.push({ ...trace.values, bytes: png.size, chunks: transfer.totalChunks });
        }
      }
      return { samples };
    }
    async function probe() {
      if (${process.argv.includes("--png")}) return pngProbe();
      const input = scene(768, 768), settings = glazeDefaults();
      const report = { userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency, native64: !!Uint8Array.fromBase64, cpu: [] };
      let ref;
      for (let i = 0; i < 4; i++) {
        const start = performance.now();
        ref = average(input.data, 768, 768, 4, 4, true);
        if (i) report.cpu.push(performance.now() - start);
      }
      const gl = document.createElement('canvas').getContext('webgl2');
      function attempt(context, badShader = false) {
        try { return experiment(context, input, ref, badShader); }
        catch (e) { return { error: e.message, fallback: 'CPU' }; }
      }
      report.gpu = attempt(gl);
      report.unavailable = attempt(null);
      report.badShader = attempt(gl, true);
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      report.lost = attempt(gl);
      if (![report.unavailable, report.badShader, report.lost].every(r => r.fallback === 'CPU')) throw Error('GPU fallback failed');
      const pool = createTilePool(glaze, 2);
      const expected = renderGlazeTile(input, settings);
      const start = performance.now();
      const jobs = await Promise.all([1,2].map(id => {
        const tile = { ...input, data: input.data.slice() };
        return pool.run({ id, tile, settings }, [tile.data.buffer]);
      }));
      report.pool = performance.now() - start;
      pool.dispose();
      if (!jobs.every(job => job?.layers.every((a,k) => a.every((v,i) => v === expected[k][i])))) throw Error('Blob pool mismatch');
      const trace = renderTrace(true);
      const pixels = await createRenderWorker(oil).run(scene(1920,1080), { style:'veil',colorMode:'original',amount:100 }, null, false, trace);
      if (!pixels) throw Error('Oil worker unavailable');
      report.oil = trace.values;
      report.hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)), v => v.toString(16).padStart(2,'0')).join('');
      return report;
    }
    probe().catch(e => ({ error: String(e) })).then(result => fetch('/done', { method: 'POST', body: JSON.stringify(result) }));
  ` },
  bundle: true, write: false, target: "chrome114", plugins: [renderWorkers(true), {
    name: "benchmark-only", setup(builder) {
      builder.onLoad({ filter: /[\\/]shared[\\/]color-glaze\.js$/ }, args => ({
        contents: readFileSync(args.path, "utf8") + "\nexport { average };"
      }));
    }
  }]
});
const chrome = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = mkdtempSync(join(tmpdir(), "pixelrunner-probe-"));
const server = createServer();
let browser, timer;
try {
  await new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Error("Browser timeout")), 90000);
    server.on("request", (req, res) => {
      if (req.url === "/done") {
        let text = "";
        req.on("data", chunk => { text += chunk; });
        req.on("end", () => { res.end(); resolve(text); });
      } else if (req.url === "/probe.js") {
        res.setHeader("Content-Type", "application/javascript");
        res.end(bundle.outputFiles[0].contents);
      } else res.end('<!doctype html><script src="/probe.js"></script>');
    });
    server.listen(0, "127.0.0.1", () => {
      browser = spawn(chrome, ["--headless=new", ...(process.argv.includes("--disable-webgl") ? ["--disable-webgl"] : []), "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`,
        `http://127.0.0.1:${server.address().port}/`], { windowsHide: true, stdio: "ignore" });
      browser.on("error", reject);
    });
  }).then(text => {
    console.log(text);
    if (JSON.parse(text).error) throw Error("Browser probe failed");
  });
} finally {
  clearTimeout(timer);
  server.close(); server.closeAllConnections();
  if (browser?.pid && browser.exitCode === null) await new Promise(resolve => { browser.once("exit", resolve); browser.kill(); });
  rmSync(profile, { recursive: true, force: true, maxRetries: 10 });
}
