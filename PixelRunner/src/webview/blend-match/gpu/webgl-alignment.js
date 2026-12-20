import { base64ToUint8Array } from "../../../shared/binary-base64.js";
(function initBlendMatchWebglAlignmentModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const VERTEX_SHADER = `#version 300 es
    layout(location = 0) in vec2 aPosition;
    out vec2 vUv;
    void main() {
      vUv = aPosition * 0.5 + 0.5;
      gl_Position = vec4(aPosition, 0.0, 1.0);
    }
  `;

  const LUMA_SOBEL_SHADER = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uImage;
    uniform ivec2 uSize;
    in vec2 vUv;
    out vec4 outColor;

    float lumaAt(ivec2 pixel) {
      ivec2 safePixel = clamp(pixel, ivec2(0), uSize - ivec2(1));
      vec4 color = texelFetch(uImage, safePixel, 0);
      float alpha = color.a;
      return alpha <= 0.02 ? 0.0 : dot(color.rgb, vec3(0.2126, 0.7152, 0.0722)) * 255.0 * alpha;
    }

    void main() {
      ivec2 pixel = ivec2(gl_FragCoord.xy);
      if (pixel.x <= 0 || pixel.y <= 0 || pixel.x >= uSize.x - 1 || pixel.y >= uSize.y - 1) {
        outColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }
      float tl = lumaAt(pixel + ivec2(-1, -1));
      float tc = lumaAt(pixel + ivec2( 0, -1));
      float tr = lumaAt(pixel + ivec2( 1, -1));
      float ml = lumaAt(pixel + ivec2(-1,  0));
      float mr = lumaAt(pixel + ivec2( 1,  0));
      float bl = lumaAt(pixel + ivec2(-1,  1));
      float bc = lumaAt(pixel + ivec2( 0,  1));
      float br = lumaAt(pixel + ivec2( 1,  1));
      float gx = -tl + tr - 2.0 * ml + 2.0 * mr - bl + br;
      float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
      outColor = vec4(length(vec2(gx, gy)), gx, gy, 1.0);
    }
  `;

  const SCORE_COMBINED_SHADER = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uSourceGrad;
    uniform sampler2D uReferenceGrad;
    uniform sampler2D uCandidates;
    uniform vec2 uSize;
    uniform ivec2 uTiles;
    uniform float uStride;
    uniform vec4 uRegion;
    in vec2 vUv;
    layout(location = 0) out vec4 outMoments;
    layout(location = 1) out vec4 outDirection;

    const int TILE = 16;

    vec4 sourceGradAt(vec2 pixel) {
      ivec2 safePixel = clamp(ivec2(floor(pixel + 0.5)), ivec2(0), ivec2(uSize) - ivec2(1));
      return texelFetch(uSourceGrad, safePixel, 0);
    }

    vec4 referenceGradAt(vec2 pixel) {
      ivec2 safePixel = clamp(ivec2(floor(pixel + 0.5)), ivec2(0), ivec2(uSize) - ivec2(1));
      return texelFetch(uReferenceGrad, safePixel, 0);
    }

    void main() {
      ivec2 pixel = ivec2(gl_FragCoord.xy);
      vec4 candidate = texelFetch(uCandidates, ivec2(pixel.x, 0), 0);
      vec4 affine = texelFetch(uCandidates, ivec2(pixel.x, 1), 0);
      vec2 offset = candidate.xy;
      vec2 invScale = 1.0 / max(vec2(0.85), candidate.zw);
      float rotation = affine.x;
      float c = cos(-rotation);
      float s = sin(-rotation);
      int tileIndex = pixel.y;
      ivec2 tile = ivec2(tileIndex % uTiles.x, tileIndex / uTiles.x);
      float stepValue = max(1.0, uStride);
      vec2 center = uSize * 0.5;
      float sumA = 0.0;
      float sumB = 0.0;
      float sumAA = 0.0;
      float sumBB = 0.0;
      float sumAB = 0.0;
      float directionSum = 0.0;
      float overlapSum = 0.0;
      float count = 0.0;

      for (int localY = 0; localY < TILE; localY++) {
        float y = 1.0 + (float(tile.y * TILE + localY) * stepValue);
        if (y >= uSize.y - 1.0) continue;
        if (y < uRegion.y || y >= uRegion.w) continue;
        float ly = y - center.y;
        for (int localX = 0; localX < TILE; localX++) {
          float x = 1.0 + (float(tile.x * TILE + localX) * stepValue);
          if (x >= uSize.x - 1.0) continue;
          if (x < uRegion.x || x >= uRegion.z) continue;
          float lx = x - center.x;
          vec2 rotated = vec2(lx * c - ly * s, lx * s + ly * c);
          vec2 sourcePixel = center + rotated * invScale + offset;
          if (sourcePixel.x < 1.0 || sourcePixel.x >= uSize.x - 1.0 || sourcePixel.y < 1.0 || sourcePixel.y >= uSize.y - 1.0) continue;
          vec4 sourceGrad = sourceGradAt(sourcePixel);
          vec4 referenceGrad = referenceGradAt(vec2(x, y));
          float a = sourceGrad.r;
          float b = referenceGrad.r;
          if (a < 8.0 && b < 8.0) continue;
          sumA += a;
          sumB += b;
          sumAA += a * a;
          sumBB += b * b;
          sumAB += a * b;
          float denom = max(0.001, a * b);
          float cosValue = ((sourceGrad.g * referenceGrad.g) + (sourceGrad.b * referenceGrad.b)) / denom;
          directionSum += clamp(cosValue, -1.0, 1.0);
          overlapSum += min(a, b) / max(1.0, max(a, b));
          count += 1.0;
        }
      }

      outMoments = vec4(sumA, sumB, sumAA, sumBB);
      outDirection = vec4(sumAB, count, directionSum, overlapSum);
    }
  `;

  // All candidate-tile values stay on the GPU. Each MRT pass halves the tile
  // axis for both moments and direction simultaneously using pooled FBOs.
  const REDUCE_PAIR_SHADER = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uInputA;
    uniform sampler2D uInputB;
    uniform ivec2 uInputSize;
    layout(location = 0) out vec4 outA;
    layout(location = 1) out vec4 outB;
    void main() {
      ivec2 pixel = ivec2(gl_FragCoord.xy);
      int y0 = pixel.y * 2;
      int row0 = min(y0, uInputSize.y - 1);
      vec4 a = texelFetch(uInputA, ivec2(pixel.x, row0), 0);
      vec4 b = texelFetch(uInputB, ivec2(pixel.x, row0), 0);
      if (y0 + 1 < uInputSize.y) {
        a += texelFetch(uInputA, ivec2(pixel.x, y0 + 1), 0);
        b += texelFetch(uInputB, ivec2(pixel.x, y0 + 1), 0);
      }
      outA = a;
      outB = b;
    }
  `;

  const CANDIDATE_SUMMARY_SHADER = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uMoments;
    uniform sampler2D uDirection;
    in vec2 vUv;
    out vec4 outColor;
    void main() {
      ivec2 pixel = ivec2(gl_FragCoord.xy);
      vec4 moments = texelFetch(uMoments, pixel, 0);
      vec4 direction = texelFetch(uDirection, pixel, 0);
      float count = direction.g;
      if (count < 64.0) { outColor = vec4(-1.0, count, 0.0, 0.0); return; }
      float numerator = direction.r - (moments.r * moments.g) / count;
      float denomA = moments.b - (moments.r * moments.r) / count;
      float denomB = moments.a - (moments.g * moments.g) / count;
      float ncc = numerator / sqrt(max(0.0001, denomA * denomB));
      float agreement = direction.b / count;
      float overlap = direction.a / count;
      outColor = vec4(ncc * 0.62 + agreement * 0.26 + overlap * 0.12, count, agreement, overlap);
    }
  `;

  const MASK_SHADER = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uSource;
    uniform sampler2D uReference;
    uniform sampler2D uSourceGrad;
    uniform sampler2D uReferenceGrad;
    uniform vec2 uSize;
    uniform vec4 uTransform;
    uniform float uRotation;
    uniform vec4 uTone;
    uniform vec3 uToneOffset;
    out vec4 outColor;
    float luma(vec3 color) { return dot(color, vec3(0.2126, 0.7152, 0.0722)); }
    void main() {
      ivec2 pixel = ivec2(gl_FragCoord.xy);
      vec2 center = uSize * 0.5;
      vec2 local = vec2(pixel) - center;
      float c = cos(-uRotation); float s = sin(-uRotation);
      vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
      vec2 sourcePoint = center + rotated / max(vec2(0.85), uTransform.zw) + uTransform.xy;
      if (sourcePoint.x < 1.0 || sourcePoint.y < 1.0 || sourcePoint.x >= uSize.x - 1.0 || sourcePoint.y >= uSize.y - 1.0) { outColor = vec4(0.0); return; }
      vec4 source = texelFetch(uSource, ivec2(floor(sourcePoint + 0.5)), 0);
      vec4 reference = texelFetch(uReference, pixel, 0);
      vec4 sourceGrad = texelFetch(uSourceGrad, ivec2(floor(sourcePoint + 0.5)), 0);
      vec4 referenceGrad = texelFetch(uReferenceGrad, pixel, 0);
      float alphaAgreement = min(source.a, reference.a) * (1.0 - abs(source.a - reference.a));
      float edge = max(sourceGrad.r, referenceGrad.r);
      float edgeAgreement = min(sourceGrad.r, referenceGrad.r) / max(1.0, edge);
      float direction = clamp((sourceGrad.g * referenceGrad.g + sourceGrad.b * referenceGrad.b) / max(0.001, sourceGrad.r * referenceGrad.r), -1.0, 1.0);
      float structural = smoothstep(5.0, 24.0, edge) * (0.25 + edgeAgreement * 0.45 + max(0.0, direction) * 0.3);
      vec3 normalizedSource = clamp(source.rgb * uTone.xyz + uToneOffset, 0.0, 1.0);
      float lumaResidual = abs(luma(normalizedSource) - luma(reference.rgb));
      vec2 sourceOpponent = vec2(normalizedSource.r - normalizedSource.g, normalizedSource.b - normalizedSource.g);
      vec2 referenceOpponent = vec2(reference.r - reference.g, reference.b - reference.g);
      float chromaResidual = length(sourceOpponent - referenceOpponent);
      float residualCue = max(smoothstep(0.045, 0.18, lumaResidual), smoothstep(0.06, 0.25, chromaResidual) * 0.86);
      float structuralMismatch = (1.0 - edgeAgreement) * smoothstep(5.0, 24.0, edge) + (1.0 - max(0.0, direction)) * 0.35;
      float alphaMismatch = smoothstep(0.08, 0.28, abs(source.a - reference.a));
      float changed = residualCue * max(alphaMismatch, smoothstep(0.18, 0.68, structuralMismatch));
      float shared = alphaAgreement * (1.0 - changed) * (0.3 + structural * 0.7);
      outColor = vec4(shared, changed, residualCue, alphaAgreement);
    }
  `;

  const MASK_SMOOTH_SHADER = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uMask;
    uniform ivec2 uSize;
    uniform int uRadius;
    uniform int uStep;
    out vec4 outColor;
    void main() {
      ivec2 pixel = ivec2(gl_FragCoord.xy);
      vec4 center = texelFetch(uMask, pixel, 0);
      vec4 sum = vec4(0.0); float count = 0.0; float changedSupport = 0.0;
      for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        if (abs(x) > uRadius || abs(y) > uRadius) continue;
        vec4 sampleValue = texelFetch(uMask, clamp(pixel + ivec2(x, y) * uStep, ivec2(0), uSize - ivec2(1)), 0);
        sum += sampleValue; changedSupport += sampleValue.g; count += 1.0;
      }
      vec4 averaged = sum / max(1.0, count);
      float neighbourhood = (changedSupport - center.g) / max(1.0, count - 1.0);
      float propagated = center.b > 0.22 ? center.b * smoothstep(0.025, 0.30, neighbourhood) : 0.0;
      float changed = max(center.g, propagated);
      float shared = center.a * (1.0 - smoothstep(0.16, 0.70, changed));
      // The final short-range blend keeps hair/skin texture from producing hard holes.
      shared = mix(shared, averaged.r, uStep == 1 ? 0.18 : 0.0);
      outColor = vec4(clamp(shared, 0.0, 1.0), changed, center.b, center.a);
    }
  `;

  const FULLSCREEN_TRIANGLE = new Float32Array([
    -1, -1,
     3, -1,
    -1,  3
  ]);

  function nowMs() {
    return typeof performance !== "undefined" && performance && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
  }

  function roundMs(value) {
    return Number((Number(value) || 0).toFixed(1));
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) || "Unknown shader compile error";
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  }

  function createProgram(gl, fragmentSource) {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) || "Unknown program link error";
      gl.deleteProgram(program);
      throw new Error(message);
    }
    return program;
  }

  function queryLocations(gl, program, names) {
    const out = {};
    names.forEach((name) => {
      out[name] = gl.getUniformLocation(program, name);
    });
    return out;
  }

  function createRgba8Texture(gl, width, height, data = null) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return texture;
  }

  function createFloatTexture(gl, width, height, data = null) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, data);
    return texture;
  }

  function createRenderTarget(gl, width, height, internalFormat = gl.RGBA32F, format = gl.RGBA) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, internalFormat === gl.RGBA8 ? gl.UNSIGNED_BYTE : gl.FLOAT, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      throw new Error("WebGL2 float framebuffer is incomplete");
    }
    return { width, height, texture, framebuffer, internalFormat, format };
  }

  function createPairRenderTarget(gl, width, height) {
    const texA = createFloatTexture(gl, width, height, null);
    const texB = createFloatTexture(gl, width, height, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texA, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, texB, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texA);
      gl.deleteTexture(texB);
      throw new Error("WebGL2 MRT float framebuffer is incomplete");
    }
    return { width, height, textureA: texA, textureB: texB, framebuffer };
  }

  function destroyPairTarget(gl, target) {
    if (!target) return;
    if (target.textureA) gl.deleteTexture(target.textureA);
    if (target.textureB) gl.deleteTexture(target.textureB);
    if (target.framebuffer) gl.deleteFramebuffer(target.framebuffer);
  }

  function destroyTarget(gl, target) {
    if (!target) return;
    if (target.texture) gl.deleteTexture(target.texture);
    if (target.framebuffer) gl.deleteFramebuffer(target.framebuffer);
  }

  function pickRepresentativeScales(scaleCandidates) {
    if (!Array.isArray(scaleCandidates) || scaleCandidates.length <= 3) {
      return Array.isArray(scaleCandidates) && scaleCandidates.length ? scaleCandidates : [1];
    }
    const sorted = scaleCandidates.slice().sort((a, b) => a - b);
    const minScale = sorted[0];
    const maxScale = sorted[sorted.length - 1];
    const midLow = 1 - (1 - minScale) * 0.55;
    const midHigh = 1 + (maxScale - 1) * 0.55;
    const nearest = (target) => sorted.reduce((best, cur) => (Math.abs(cur - target) < Math.abs(best - target) ? cur : best), 1);
    return Array.from(new Set([1, nearest(midLow), nearest(midHigh)])).sort((a, b) => Math.abs(a - 1) - Math.abs(b - 1));
  }

  function pickNeighborScales(scaleCandidates, centerScale, includeUnit = true) {
    if (!Array.isArray(scaleCandidates) || scaleCandidates.length <= 1) return [1];
    const sorted = scaleCandidates.slice().sort((a, b) => a - b);
    let nearestIdx = 0;
    let nearestDiff = Infinity;
    for (let i = 0; i < sorted.length; i += 1) {
      const diff = Math.abs(sorted[i] - centerScale);
      if (diff < nearestDiff) {
        nearestDiff = diff;
        nearestIdx = i;
      }
    }
    const picked = [sorted[nearestIdx]];
    if (nearestIdx > 0) picked.push(sorted[nearestIdx - 1]);
    if (nearestIdx + 1 < sorted.length) picked.push(sorted[nearestIdx + 1]);
    if (includeUnit && !picked.some((s) => Math.abs(s - 1) < 1e-6)) picked.push(1);
    return picked;
  }

  function buildScaleCandidates(maxScalePercent, enabled) {
    if (!enabled || !(maxScalePercent > 0)) return [1];
    const maxScale = Math.max(0, Math.min(4, Number(maxScalePercent) || 0));
    const out = [1];
    const unit = maxScale <= 1.25 ? 0.25 : 0.5;
    for (let step = unit; step <= maxScale + 0.001; step += unit) {
      out.push(1 - step / 100, 1 + step / 100);
    }
    if (Math.abs(maxScale % unit) > 0.001) {
      out.push(1 - maxScale / 100, 1 + maxScale / 100);
    }
    return out.sort((a, b) => Math.abs(a - 1) - Math.abs(b - 1));
  }

  function buildOffsetCandidates(maxOffset, step, center, radius = null) {
    const max = Math.max(0, Number(maxOffset) || 0);
    const stride = Math.max(1, Math.round(Number(step) || 1));
    const origin = Math.max(-max, Math.min(max, Math.round(Number(center) || 0)));
    const searchRadius = radius === null || radius === undefined
      ? max
      : Math.max(0, Math.min(max, Number(radius) || 0));
    const start = Math.max(-max, Math.round(origin - searchRadius));
    const end = Math.min(max, Math.round(origin + searchRadius));
    const values = [];
    for (let value = start; value <= end; value += stride) {
      values.push(Math.round(value));
    }
    values.push(start, origin, end);
    if (radius === null || radius === undefined) {
      values.push(-max, 0, max);
    }
    return Array.from(new Set(values)).sort((a, b) => {
      const da = Math.abs(a - origin);
      const db = Math.abs(b - origin);
      return da - db || a - b;
    });
  }

  function getLargeOffsetStep(sampleOffset) {
    const max = Math.max(1, Number(sampleOffset) || 1);
    if (max > 96) return 8;
    if (max > 48) return 6;
    if (max > 28) return 4;
    if (max > 16) return 2;
    return 1;
  }

  function normalizeSample(sample) {
    if (!sample || typeof sample !== "object") return null;
    const width = Math.max(1, Math.floor(Number(sample.width) || 0));
    const height = Math.max(1, Math.floor(Number(sample.height) || 0));
    let data = sample.data || sample.rgba || null;
    if (data && data.buffer instanceof ArrayBuffer && typeof data.length === "number") {
      data = new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength || data.length);
    } else if (Array.isArray(data)) {
      data = new Uint8Array(data);
    } else if (!data && sample.base64) {
      data = base64ToUint8Array(sample.base64);
    }
    if (!data || data.length < width * height * 4) return null;
    return {
      width,
      height,
      scaleX: Number(sample.scaleX) || 1,
      scaleY: Number(sample.scaleY) || 1,
      stats: sample.stats,
      data: data instanceof Uint8Array ? data : new Uint8Array(data)
    };
  }

  class BlendMatchWebglAlignmentEngine {
    constructor() {
      const initStart = nowMs();
      this.canvas = document.createElement("canvas");
      this.canvas.width = 1;
      this.canvas.height = 1;
      this.gl = modules.glowGpuCapabilities && typeof modules.glowGpuCapabilities.getWebgl2Context === "function"
        ? modules.glowGpuCapabilities.getWebgl2Context(this.canvas)
        : null;
      if (!this.gl) throw new Error("WebGL2 is unavailable");
      const gl = this.gl;
      const support = BlendMatchWebglAlignmentEngine.detectSupport();
      if (!support.webgl2 || !support.colorBufferFloat) {
        throw new Error(support.reason || "WebGL2 float render target is unavailable");
      }
      if (!gl.getExtension("EXT_color_buffer_float")) {
        throw new Error("EXT_color_buffer_float-unavailable");
      }
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      this.programs = {
        sobel: createProgram(gl, LUMA_SOBEL_SHADER),
        scoreCombined: createProgram(gl, SCORE_COMBINED_SHADER),
        reducePair: createProgram(gl, REDUCE_PAIR_SHADER),
        summary: createProgram(gl, CANDIDATE_SUMMARY_SHADER),
        mask: createProgram(gl, MASK_SHADER),
        maskSmooth: createProgram(gl, MASK_SMOOTH_SHADER)
      };
      this.locations = {
        sobel: queryLocations(gl, this.programs.sobel, ["uImage", "uSize"]),
        scoreCombined: queryLocations(gl, this.programs.scoreCombined, ["uSourceGrad", "uReferenceGrad", "uCandidates", "uSize", "uTiles", "uStride", "uRegion"]),
        reducePair: queryLocations(gl, this.programs.reducePair, ["uInputA", "uInputB", "uInputSize"]),
        summary: queryLocations(gl, this.programs.summary, ["uMoments", "uDirection"]),
        mask: queryLocations(gl, this.programs.mask, ["uSource", "uReference", "uSourceGrad", "uReferenceGrad", "uSize", "uTransform", "uRotation", "uTone", "uToneOffset"]),
        maskSmooth: queryLocations(gl, this.programs.maskSmooth, ["uMask", "uSize", "uRadius", "uStep"])
      };
      this.vertexBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, FULLSCREEN_TRIANGLE, gl.STATIC_DRAW);
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      this.sourceTexture = null;
      this.referenceTexture = null;
      this.sourceGradTarget = null;
      this.referenceGradTarget = null;
      this.scorePairTarget = null;
      this.reducePairLevels = [];
      this.summaryTarget = null;
      this.maskTarget = null;
      this.maskSmoothTarget = null;
      this.candidateTexture = null;
      this.maxBatchSize = 0;
      this.maskReadback = null;
      this.contextLostReason = "";
      this.canvas.addEventListener("webglcontextlost", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        this.contextLostReason = "webgl-context-lost";
      });
      this.size = { width: 0, height: 0, tilesX: 0, tilesY: 0 };
      this.initMs = roundMs(nowMs() - initStart);
    }

    static detectSupport() {
      const report = modules.glowGpuCapabilities && typeof modules.glowGpuCapabilities.getReport === "function"
        ? modules.glowGpuCapabilities.getReport()
        : { webgl2: false, reason: "webgl2-capability-module-missing" };
      if (!report || !report.webgl2) {
        return {
          ...(report || {}),
          supported: false,
          reason: report && report.reason ? report.reason : "webgl2-context-unavailable"
        };
      }
      if (!report.colorBufferFloat) {
        return {
          ...report,
          supported: false,
          reason: "EXT_color_buffer_float-unavailable"
        };
      }
      return {
        ...report,
        supported: true,
        reason: ""
      };
    }

    ensureSize(width, height, stride, batchSize = 1) {
      const safeWidth = Math.max(1, Math.floor(Number(width) || 1));
      const safeHeight = Math.max(1, Math.floor(Number(height) || 1));
      const safeStride = Math.max(1, Math.floor(Number(stride) || 1));
      const safeBatchSize = Math.max(1, Math.floor(Number(batchSize) || 1));
      const sampleWidth = Math.max(0, Math.ceil((safeWidth - 2) / safeStride));
      const sampleHeight = Math.max(0, Math.ceil((safeHeight - 2) / safeStride));
      const tilesX = Math.max(1, Math.ceil(sampleWidth / 16));
      const tilesY = Math.max(1, Math.ceil(sampleHeight / 16));
      const scoreHeight = Math.max(1, tilesX * tilesY);
      if (
        this.size.width === safeWidth &&
        this.size.height === safeHeight &&
        this.size.tilesX === tilesX &&
        this.size.tilesY === tilesY &&
        this.maxBatchSize >= safeBatchSize
      ) {
        return;
      }
      const gl = this.gl;
      const maxTextureSize = Math.max(1, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0);
      if (safeWidth > maxTextureSize || safeHeight > maxTextureSize || safeBatchSize > maxTextureSize) {
        throw new Error(`texture-size-exceeded/${safeWidth}x${safeHeight}/limit-${maxTextureSize}`);
      }
      this.canvas.width = Math.max(safeWidth, safeBatchSize);
      this.canvas.height = Math.max(safeHeight, scoreHeight);
      if (this.sourceTexture) gl.deleteTexture(this.sourceTexture);
      if (this.referenceTexture) gl.deleteTexture(this.referenceTexture);
      if (this.candidateTexture) gl.deleteTexture(this.candidateTexture);
      destroyTarget(gl, this.sourceGradTarget);
      destroyTarget(gl, this.referenceGradTarget);
      destroyPairTarget(gl, this.scorePairTarget);
      this.reducePairLevels.forEach((level) => destroyPairTarget(gl, level));
      this.reducePairLevels = [];
      destroyTarget(gl, this.summaryTarget);
      destroyTarget(gl, this.maskTarget);
      destroyTarget(gl, this.maskSmoothTarget);
      this.sourceTexture = null;
      this.referenceTexture = null;
      this.candidateTexture = null;
      this.sourceGradTarget = createRenderTarget(gl, safeWidth, safeHeight, gl.RGBA32F, gl.RGBA);
      this.referenceGradTarget = createRenderTarget(gl, safeWidth, safeHeight, gl.RGBA32F, gl.RGBA);
      this.scorePairTarget = createPairRenderTarget(gl, safeBatchSize, scoreHeight);
      let reduceHeight = scoreHeight;
      while (reduceHeight > 1) {
        reduceHeight = Math.max(1, Math.ceil(reduceHeight / 2));
        this.reducePairLevels.push(createPairRenderTarget(gl, safeBatchSize, reduceHeight));
      }
      this.summaryTarget = createRenderTarget(gl, safeBatchSize, 1, gl.RGBA32F, gl.RGBA);
      this.maskTarget = createRenderTarget(gl, safeWidth, safeHeight, gl.RGBA8, gl.RGBA);
      this.maskSmoothTarget = createRenderTarget(gl, safeWidth, safeHeight, gl.RGBA8, gl.RGBA);
      this.candidateTexture = createFloatTexture(gl, safeBatchSize, 2);
      this.maskReadback = new Uint8Array(safeWidth * safeHeight * 4);
      this.maxBatchSize = safeBatchSize;
      this.size = { width: safeWidth, height: safeHeight, tilesX, tilesY };
    }

    uploadSamples(sourceSample, referenceSample) {
      const gl = this.gl;
      if (this.sourceTexture) gl.deleteTexture(this.sourceTexture);
      if (this.referenceTexture) gl.deleteTexture(this.referenceTexture);
      this.sourceTexture = createRgba8Texture(gl, sourceSample.width, sourceSample.height, sourceSample.data);
      this.referenceTexture = createRgba8Texture(gl, referenceSample.width, referenceSample.height, referenceSample.data);
    }

    renderSobel(texture, target, width, height) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, width, height);
      gl.useProgram(this.programs.sobel);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(this.locations.sobel.uImage, 0);
      gl.uniform2i(this.locations.sobel.uSize, width, height);
      gl.bindVertexArray(this.vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    reduceVerticalPair(batchSize, height) {
      const gl = this.gl;
      let source = this.scorePairTarget;
      let sourceHeight = height;
      let levelIndex = 0;
      gl.useProgram(this.programs.reducePair);
      gl.uniform1i(this.locations.reducePair.uInputA, 0);
      gl.uniform1i(this.locations.reducePair.uInputB, 1);
      while (sourceHeight > 1 && levelIndex < this.reducePairLevels.length) {
        const next = this.reducePairLevels[levelIndex];
        const nextHeight = next.height;
        gl.bindFramebuffer(gl.FRAMEBUFFER, next.framebuffer);
        gl.viewport(0, 0, batchSize, nextHeight);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, source.textureA);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, source.textureB);
        gl.uniform2i(this.locations.reducePair.uInputSize, batchSize, sourceHeight);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        source = next;
        sourceHeight = nextHeight;
        levelIndex += 1;
      }
      return source;
    }

    scoreCandidateBatch(candidates, stride, region = null) {
      if (!Array.isArray(candidates) || !candidates.length) return [];
      if (this.contextLostReason) throw new Error(this.contextLostReason);
      const gl = this.gl;
      const { width, height, tilesX, tilesY } = this.size;
      const batchSize = Math.max(1, candidates.length);
      const scoreHeight = Math.max(1, tilesX * tilesY);
      const candidateData = new Float32Array(this.maxBatchSize * 8);
      candidates.forEach((candidate, index) => {
        const offset = index * 4;
        candidateData[offset] = Number(candidate.dx) || 0;
        candidateData[offset + 1] = Number(candidate.dy) || 0;
        candidateData[offset + 2] = Number(candidate.scaleX || candidate.scale) || 1;
        candidateData[offset + 3] = Number(candidate.scaleY || candidate.scale) || 1;
        candidateData[this.maxBatchSize * 4 + offset] = (Number(candidate.rotation) || 0) * Math.PI / 180;
      });
      gl.bindTexture(gl.TEXTURE_2D, this.candidateTexture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.maxBatchSize, 2, gl.RGBA, gl.FLOAT, candidateData);
      gl.bindVertexArray(this.vao);
      const activeRegion = region || { left: 0, top: 0, right: width, bottom: height };
      const scoreLocations = this.locations.scoreCombined;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scorePairTarget.framebuffer);
      gl.viewport(0, 0, batchSize, scoreHeight);
      gl.useProgram(this.programs.scoreCombined);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.sourceGradTarget.texture);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.referenceGradTarget.texture);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.candidateTexture);
      gl.uniform1i(scoreLocations.uSourceGrad, 0);
      gl.uniform1i(scoreLocations.uReferenceGrad, 1);
      gl.uniform1i(scoreLocations.uCandidates, 2);
      gl.uniform2f(scoreLocations.uSize, width, height);
      gl.uniform2i(scoreLocations.uTiles, tilesX, tilesY);
      gl.uniform1f(scoreLocations.uStride, stride);
      gl.uniform4f(scoreLocations.uRegion, activeRegion.left, activeRegion.top, activeRegion.right, activeRegion.bottom);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const reduced = this.reduceVerticalPair(batchSize, scoreHeight);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.summaryTarget.framebuffer);
      gl.viewport(0, 0, batchSize, 1);
      gl.useProgram(this.programs.summary);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, reduced.textureA);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, reduced.textureB);
      gl.uniform1i(this.locations.summary.uMoments, 0); gl.uniform1i(this.locations.summary.uDirection, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      // The GPU has already reduced every candidate to four floats (at most 1.5 KiB).
      // A single read retains the original index and unquantized direction/overlap.
      const values = new Float32Array(batchSize * 4);
      gl.readPixels(0, 0, batchSize, 1, gl.RGBA, gl.FLOAT, values);
      return candidates.map((candidate, i) => ({
        candidate, score: values[4 * i], sampleCount: values[4 * i + 1],
        directionAgreement: values[4 * i + 2], edgeOverlap: values[4 * i + 3]
      })).sort((a, b) => b.score - a.score).slice(0, 12);
    }

    searchGlobal(width, height, sampleOffset, scaleCandidates, stride, batchSize) {
      const coarseStep = getLargeOffsetStep(sampleOffset);
      const coarseStride = Math.max(1, Math.floor((Number(stride) || 1) * (coarseStep >= 6 ? 1.65 : coarseStep >= 4 ? 1.35 : 1)));
      let best = { dx: 0, dy: 0, scale: 1, score: -1 };
      let second = -1;
      let translationBase = { dx: 0, dy: 0, scale: 1, score: -1 };
      let translationSecond = -1;
      let scoreCalls = 0;
      const topCandidates = [];
      const competitorPool = [];
      const stages = [];
      const updateTopCandidates = (candidate) => {
        if (!candidate || !Number.isFinite(Number(candidate.score))) return;
        const entry = {
          dx: Number((Number(candidate.dx) || 0).toFixed(3)),
          dy: Number((Number(candidate.dy) || 0).toFixed(3)),
          scale: Number((Number(candidate.scale) || 1).toFixed(6)),
          score: Number((Number(candidate.score) || 0).toFixed(6)),
          sampleCount: Math.max(0, Math.round(Number(candidate.sampleCount) || 0)),
          directionAgreement: Number((Number(candidate.directionAgreement) || 0).toFixed(6)),
          edgeOverlap: Number((Number(candidate.edgeOverlap) || 0).toFixed(6)),
          stage: String(candidate.stage || "")
        };
        topCandidates.push(entry);
        topCandidates.sort((a, b) => Number(b.score) - Number(a.score));
        if (topCandidates.length > 8) topCandidates.length = 8;
        competitorPool.push(entry);
        if (competitorPool.length > 96) {
          competitorPool.sort((a, b) => Number(b.score) - Number(a.score));
          competitorPool.length = 64;
        }
      };
      const update = (dx, dy, scale, summary, stageName) => {
        scoreCalls += 1;
        const score = Number(summary && typeof summary === "object" ? summary.score : summary);
        updateTopCandidates({
          dx,
          dy,
          scale,
          score,
          sampleCount: summary && typeof summary === "object" ? summary.sampleCount : 0,
          directionAgreement: summary && typeof summary === "object" ? summary.directionAgreement : 0,
          edgeOverlap: summary && typeof summary === "object" ? summary.edgeOverlap : 0,
          stage: stageName
        });
        const sameBest = Math.abs(Number(dx) - Number(best.dx)) < 0.0001 && Math.abs(Number(dy) - Number(best.dy)) < 0.0001 && Math.abs(Number(scale) - Number(best.scale)) < 0.000001;
        const sameTranslation = Math.abs(Number(dx) - Number(translationBase.dx)) < 0.0001 && Math.abs(Number(dy) - Number(translationBase.dy)) < 0.0001;
        if (Math.abs(scale - 1) < 0.000001) {
          if (score > translationBase.score) {
            translationSecond = translationBase.score;
            translationBase = {
              dx,
              dy,
              scale: 1,
              score,
              sampleCount: summary && typeof summary === "object" ? summary.sampleCount : 0,
              directionAgreement: summary && typeof summary === "object" ? summary.directionAgreement : 0,
              edgeOverlap: summary && typeof summary === "object" ? summary.edgeOverlap : 0
            };
          } else if (!sameTranslation && score > translationSecond) {
            translationSecond = score;
          }
        }
        if (score > best.score) {
          second = best.score;
          best = {
            dx,
            dy,
            scale,
            score,
            sampleCount: summary && typeof summary === "object" ? summary.sampleCount : 0,
            directionAgreement: summary && typeof summary === "object" ? summary.directionAgreement : 0,
            edgeOverlap: summary && typeof summary === "object" ? summary.edgeOverlap : 0
          };
        } else if (!sameBest && score > second) {
          second = score;
        }
      };
      const runGrid = (stageName, maxOffset, step, centerDx, centerDy, activeStride, scales, radius = null) => {
        const dxValues = buildOffsetCandidates(maxOffset, step, centerDx, radius);
        const dyValues = buildOffsetCandidates(maxOffset, step, centerDy, radius);
        const stage = {
          name: String(stageName || "grid-search"),
          maxOffset,
          step,
          centerDx,
          centerDy,
          stride: activeStride,
          radius: radius === null || radius === undefined ? maxOffset : radius,
          dxCandidates: dxValues.length,
          dyCandidates: dyValues.length,
          scaleCandidates: scales.length,
          candidates: dxValues.length * dyValues.length * scales.length,
          bestBefore: { ...best },
          bestAfter: null
        };
        let pending = [];
        const flush = () => {
          if (!pending.length) return;
          const summaries = this.scoreCandidateBatch(pending, activeStride);
          summaries.forEach((summary) => {
            const candidate = summary.candidate;
            if (!candidate) return;
            update(candidate.dx, candidate.dy, candidate.scale || candidate.scaleX || 1, summary, stage.name);
          });
          pending = [];
        };
        scales.forEach((scale) => {
          dyValues.forEach((dy) => {
            dxValues.forEach((dx) => {
              pending.push({ dx, dy, scale });
              if (pending.length >= batchSize) flush();
            });
          });
        });
        flush();
        stage.bestAfter = { ...best };
        stages.push(stage);
      };
      const coarseScales = coarseStep > 1 ? pickRepresentativeScales(scaleCandidates) : scaleCandidates;
      runGrid("coarse-global-translation-scale", sampleOffset, coarseStep, 0, 0, coarseStride, coarseScales);
      if (scaleCandidates.length > coarseScales.length) {
        runGrid("coarse-scale-sweep", sampleOffset, 1, best.dx, best.dy, Math.max(1, stride), scaleCandidates, 0);
      }
      if (coarseStep > 1) {
        const refineRadius = Math.min(sampleOffset, Math.max(3, coarseStep * 2));
        const midScales = pickNeighborScales(scaleCandidates, best.scale, true);
        runGrid("mid-global-translation-scale-refine", sampleOffset, Math.max(1, Math.floor(coarseStep / 2)), best.dx, best.dy, Math.max(1, stride), midScales, refineRadius);
        if (scaleCandidates.length > midScales.length) {
          runGrid("mid-scale-sweep", sampleOffset, 1, best.dx, best.dy, Math.max(1, stride), scaleCandidates, 0);
        }
        const fineScales = pickNeighborScales(scaleCandidates, best.scale, true);
        runGrid("fine-global-translation-scale-refine", sampleOffset, 1, best.dx, best.dy, Math.max(1, stride), fineScales, Math.min(sampleOffset, 2));
      }
      // Exclude immediate same-peak neighbors (within +/-2px or coarseStep) when
      // measuring peak distinctiveness so smooth photos do not falsely fail scoreGap.
      const peakRadius = Math.max(2, coarseStep);
      let distinctSecond = -1;
      for (const entry of competitorPool) {
        const dist = Math.hypot(entry.dx - best.dx, entry.dy - best.dy);
        const scaleDiff = Math.abs(entry.scale - best.scale);
        if (dist > peakRadius || scaleDiff > 0.014) {
          if (entry.score > distinctSecond) distinctSecond = entry.score;
        }
      }
      const effectiveSecond = distinctSecond > -0.5 ? distinctSecond : second;
      const rankedTopCandidates = topCandidates.map((candidate, index) => {
        const next = topCandidates[index + 1] || null;
        const secondScore = index === 0 ? effectiveSecond : (next ? next.score : effectiveSecond);
        const scoreGap = Number(candidate.score) - Math.max(0, Number.isFinite(secondScore) ? secondScore : -1);
        return {
          ...candidate,
          secondScore: Number.isFinite(secondScore) ? Number(secondScore.toFixed(6)) : -1,
          scoreGap: Number.isFinite(scoreGap) ? Number(scoreGap.toFixed(6)) : -1
        };
      });
      const bestSecondScore = Math.max(0, Number(effectiveSecond) || -1);
      const bestScoreGap = Number(best.score) - bestSecondScore;
      const validationSummary = {
        schemaVersion: 1,
        backend: "gpu-webgl2-global-v1",
        compact: true,
        topK: rankedTopCandidates,
        best: {
          dx: Number((Number(best.dx) || 0).toFixed(3)),
          dy: Number((Number(best.dy) || 0).toFixed(3)),
          scale: Number((Number(best.scale) || 1).toFixed(6)),
          score: Number((Number(best.score) || 0).toFixed(6)),
          secondScore: Number((Number(bestSecondScore) || 0).toFixed(6)),
          scoreGap: Number((Number(bestScoreGap) || 0).toFixed(6)),
          sampleCount: Math.max(0, Math.round(Number(best.sampleCount) || 0)),
          directionAgreement: Number((Number(best.directionAgreement) || 0).toFixed(6)),
          edgeOverlap: Number((Number(best.edgeOverlap) || 0).toFixed(6))
        },
        sampleCount: Math.max(0, Math.round(Number(best.sampleCount) || 0)),
        score: Number((Number(best.score) || 0).toFixed(6)),
        secondScore: Number((Number(bestSecondScore) || 0).toFixed(6)),
        scoreGap: Number((Number(bestScoreGap) || 0).toFixed(6)),
        directionAgreement: Number((Number(best.directionAgreement) || 0).toFixed(6)),
        edgeOverlap: Number((Number(best.edgeOverlap) || 0).toFixed(6)),
        scoreCalls,
        scoreReadback: "gpu-batch-score-summary"
      };
      return {
        best,
        second: effectiveSecond,
        distinctSecond: effectiveSecond,
        translationBase,
        translationSecond,
        coarseStep,
        coarseStride,
        scoreCalls,
        topCandidates: rankedTopCandidates,
        validationSummary,
        stages
      };
    }

    refineAffine(globalBest, config, stride, batchSize) {
      const maxScale = config.alignmentScaleEnabled === false ? 0 : Math.max(0, Math.min(4, Number(config.alignmentMaxStretch ?? config.alignmentMaxScale) || 0));
      const maxRotation = Math.max(0, Math.min(3, Number(config.alignmentMaxRotation) || 0));
      const scaleDelta = maxScale > 0 ? Math.min(maxScale, maxScale <= 1 ? 0.35 : 0.65) / 100 : 0;
      const rotationValues = maxRotation > 0 ? [0, -maxRotation * 0.5, maxRotation * 0.5, -maxRotation, maxRotation] : [0];
      const scaleValues = scaleDelta > 0 ? [0, -scaleDelta, scaleDelta] : [0];
      const candidates = [];
      scaleValues.forEach((xDelta) => scaleValues.forEach((yDelta) => rotationValues.forEach((rotation) => {
        candidates.push({
          dx: globalBest.dx,
          dy: globalBest.dy,
          scale: globalBest.scale || 1,
          scaleX: Math.max(0.92, Math.min(1.08, (globalBest.scale || 1) + xDelta)),
          scaleY: Math.max(0.92, Math.min(1.08, (globalBest.scale || 1) + yDelta)),
          rotation
        });
      })));
      const ranked = [];
      for (let offset = 0; offset < candidates.length; offset += batchSize) {
        this.scoreCandidateBatch(candidates.slice(offset, offset + batchSize), stride).forEach((entry) => ranked.push(entry));
      }
      ranked.sort((left, right) => Number(right.score) - Number(left.score));
      const bestEntry = ranked[0] || null;
      const nextEntry = ranked[1] || null;
      const best = bestEntry && bestEntry.candidate
        ? { ...bestEntry.candidate, ...bestEntry }
        : { ...globalBest, scaleX: globalBest.scale || 1, scaleY: globalBest.scale || 1, rotation: 0 };
      const secondScore = Number(nextEntry && nextEntry.score);
      return {
        best,
        secondScore: Number.isFinite(secondScore) ? secondScore : Number(globalBest.score) || -1,
        scoreGain: Number(best.score || -1) - Number(globalBest.score || -1),
        topK: ranked.slice(0, 8).map((entry) => ({
          dx: Number(entry.candidate && entry.candidate.dx || 0),
          dy: Number(entry.candidate && entry.candidate.dy || 0),
          scaleX: Number(entry.candidate && entry.candidate.scaleX || 1),
          scaleY: Number(entry.candidate && entry.candidate.scaleY || 1),
          rotation: Number(entry.candidate && entry.candidate.rotation || 0),
          score: Number(entry.score || -1),
          sampleCount: Number(entry.sampleCount || 0),
          directionAgreement: Number(entry.directionAgreement || 0),
          edgeOverlap: Number(entry.edgeOverlap || 0)
        }))
      };
    }

    buildSharedContentMask(transform, sourceSample, referenceSample) {
      const gl = this.gl;
      const { width, height } = this.size;
      const sourceStats = sourceSample.stats || {};
      const referenceStats = referenceSample.stats || {};
      const sourceLuma = Math.max(1, Number(sourceStats.weightedMeanLuma || sourceStats.meanLuma) || 128);
      const referenceLuma = Math.max(1, Number(referenceStats.weightedMeanLuma || referenceStats.meanLuma) || 128);
      const gain = Math.max(0.72, Math.min(1.34, referenceLuma / sourceLuma));
      const sourceMeans = [sourceStats.weightedMeanR || sourceStats.meanR, sourceStats.weightedMeanG || sourceStats.meanG, sourceStats.weightedMeanB || sourceStats.meanB];
      const referenceMeans = [referenceStats.weightedMeanR || referenceStats.meanR, referenceStats.weightedMeanG || referenceStats.meanG, referenceStats.weightedMeanB || referenceStats.meanB];
      const toneOffsets = sourceMeans.map((value, channel) => Math.max(-36, Math.min(36, (Number(referenceMeans[channel]) || 0) - (Number(value) || 0) * gain)) / 255);
      gl.bindVertexArray(this.vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskTarget.framebuffer);
      gl.viewport(0, 0, width, height);
      gl.useProgram(this.programs.mask);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.referenceTexture);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.sourceGradTarget.texture);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.referenceGradTarget.texture);
      gl.uniform1i(this.locations.mask.uSource, 0); gl.uniform1i(this.locations.mask.uReference, 1);
      gl.uniform1i(this.locations.mask.uSourceGrad, 2); gl.uniform1i(this.locations.mask.uReferenceGrad, 3);
      gl.uniform2f(this.locations.mask.uSize, width, height);
      gl.uniform4f(this.locations.mask.uTransform, Number(transform.dx) || 0, Number(transform.dy) || 0, Number(transform.scaleX || transform.scale) || 1, Number(transform.scaleY || transform.scale) || 1);
      gl.uniform1f(this.locations.mask.uRotation, (Number(transform.rotation) || 0) * Math.PI / 180);
      gl.uniform4f(this.locations.mask.uTone, gain, gain, gain, 0);
      gl.uniform3f(this.locations.mask.uToneOffset, toneOffsets[0], toneOffsets[1], toneOffsets[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      let source = this.maskTarget;
      const growthSteps = [
        { radius: 2, step: 1 },
        { radius: 1, step: 2 },
        { radius: 1, step: 4 },
        { radius: 1, step: 8 },
        { radius: 1, step: 16 },
        { radius: 1, step: 32 },
        { radius: 1, step: 64 },
        { radius: 2, step: 1 }
      ].filter((entry) => entry.step <= Math.max(1, Math.floor(Math.max(width, height) / 3)));
      for (const { radius, step } of growthSteps) {
        const target = source === this.maskTarget ? this.maskSmoothTarget : this.maskTarget;
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer); gl.viewport(0, 0, width, height);
        gl.useProgram(this.programs.maskSmooth); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source.texture);
        gl.uniform1i(this.locations.maskSmooth.uMask, 0); gl.uniform2i(this.locations.maskSmooth.uSize, width, height); gl.uniform1i(this.locations.maskSmooth.uRadius, radius); gl.uniform1i(this.locations.maskSmooth.uStep, step);
        gl.drawArrays(gl.TRIANGLES, 0, 3); source = target;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, source.framebuffer);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this.maskReadback);
      gl.bindVertexArray(null);
      const bytes = new Uint8Array(width * height);
      let sharedWeight = 0;
      for (let index = 0; index < bytes.length; index += 1) { bytes[index] = this.maskReadback[index * 4]; sharedWeight += bytes[index] / 255; }
      let binary = "";
      const chunk = 0x8000;
      for (let index = 0; index < bytes.length; index += chunk) binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
      const base64 = global.btoa(binary);
      let hash = 2166136261;
      for (let index = 0; index < base64.length; index += 1) { hash ^= base64.charCodeAt(index); hash = Math.imul(hash, 16777619); }
      const sharedRatio = sharedWeight / Math.max(1, bytes.length);
      const exclusionReasons = [];
      if (1 - sharedRatio > 0.02) exclusionReasons.push("normalized-structural-residual");
      if (sharedRatio < 0.08) exclusionReasons.push("shared-region-too-small");
      else if (sharedRatio < 0.18) exclusionReasons.push("content-exclusion-high");
      return {
        width, height, base64, maskHash: `fnv1a-${(hash >>> 0).toString(16)}`,
        sharedRatio: Number(sharedRatio.toFixed(6)), excludedRatio: Number((1 - sharedRatio).toFixed(6)),
        effectiveWeight: Number(sharedWeight.toFixed(3)),
        exclusionReasons
      };
    }

    estimateGradientAlignmentGpu(sourceInput, referenceInput, config = {}) {
      const startedAt = nowMs();
      const timings = { init: this.initMs };
      if (this.contextLostReason) {
        return { applied: false, dx: 0, dy: 0, confidence: 0, score: -1, reason: this.contextLostReason, gpu: true, timings };
      }
      const sourceSample = normalizeSample(sourceInput);
      const referenceSample = normalizeSample(referenceInput);
      if (!sourceSample || !referenceSample || sourceSample.width !== referenceSample.width || sourceSample.height !== referenceSample.height) {
        return { applied: false, dx: 0, dy: 0, confidence: 0, score: -1, reason: "preview-size-mismatch", gpu: true, timings };
      }
      const width = sourceSample.width;
      const height = sourceSample.height;
      if (width < 32 || height < 32) {
        return { applied: false, dx: 0, dy: 0, confidence: 0, score: -1, reason: "too-small", gpu: true, timings };
      }
      const support = BlendMatchWebglAlignmentEngine.detectSupport();
      if (!support.supported) {
        return { applied: false, dx: 0, dy: 0, confidence: 0, score: -1, reason: support.reason, gpu: true, timings, support };
      }
      const sampleOffset = Math.max(
        1,
        Math.min(
          Math.floor(Math.min(width, height) * 0.45),
          Math.round(Number(config.alignmentMaxOffset) / Math.max(sourceSample.scaleX, sourceSample.scaleY))
        )
      );
      const stride = Math.max(1, Math.floor(Math.max(width, height) / 180));
      const scaleCandidates = buildScaleCandidates(Number(config.alignmentMaxScale) || 0, config.alignmentScaleEnabled !== false);
      const maxBatchSize = Math.max(8, Math.min(96, Math.floor((Number(support.maxTextureSize) || 4096) / 2)));
      try {
        this.ensureSize(width, height, stride, maxBatchSize);
      } catch (error) {
        return { applied: false, dx: 0, dy: 0, confidence: 0, score: -1, reason: String(error && error.message || error || "gpu-prepare-failed"), gpu: true, timings, support };
      }
      const preparedAt = nowMs();
      this.uploadSamples(sourceSample, referenceSample);
      timings.upload = roundMs(nowMs() - preparedAt);
      const sobelStartedAt = nowMs();
      this.renderSobel(this.sourceTexture, this.sourceGradTarget, width, height);
      this.renderSobel(this.referenceTexture, this.referenceGradTarget, width, height);
      this.gl.finish();
      timings.sobel = roundMs(nowMs() - sobelStartedAt);
      const searchStartedAt = nowMs();
      const globalSearch = this.searchGlobal(width, height, sampleOffset, scaleCandidates, stride, maxBatchSize);
      timings.globalSearch = roundMs(nowMs() - searchStartedAt);
      const affineStartedAt = nowMs();
      const affineRefine = this.refineAffine(globalSearch.best, config, stride, maxBatchSize);
      const best = affineRefine.best;
      timings.affineRefine = roundMs(nowMs() - affineStartedAt);
      const local = { enabled: false, applied: false, tiles: [], validTiles: 0, totalTiles: 0, reason: "host-residual-refinement" };
      const maskStartedAt = nowMs();
      const sharedMask = this.buildSharedContentMask(best, sourceSample, referenceSample);
      timings.mask = roundMs(nowMs() - maskStartedAt);
      timings.total = roundMs(nowMs() - startedAt);

      const second = Math.max(0, globalSearch.distinctSecond);
      const confidence = Math.max(0, Math.min(1, (best.score - second) * 3 + Math.max(0, best.score - 0.22)));
      const docDx = -best.dx * sourceSample.scaleX;
      const docDy = -best.dy * sourceSample.scaleY;
      const scaleXPercent = Number(((best.scaleX || best.scale || 1) * 100).toFixed(3));
      const scaleYPercent = Number(((best.scaleY || best.scale || 1) * 100).toFixed(3));
      const significant =
        Math.abs(docDx) >= 0.35 ||
        Math.abs(docDy) >= 0.35 ||
        Math.abs(scaleXPercent - 100) >= 0.08 ||
        Math.abs(scaleYPercent - 100) >= 0.08 ||
        Math.abs(Number(best.rotation) || 0) >= 0.03;
      return {
        applied: confidence >= 0.18 && significant && sharedMask.sharedRatio >= 0.08,
        dx: confidence >= 0.18 && significant ? Number(docDx.toFixed(2)) : 0,
        dy: confidence >= 0.18 && significant ? Number(docDy.toFixed(2)) : 0,
        scalePercent: confidence >= 0.18 && significant ? Number(((scaleXPercent + scaleYPercent) * 0.5).toFixed(3)) : 100,
        scaleXPercent: confidence >= 0.18 && significant ? scaleXPercent : 100,
        scaleYPercent: confidence >= 0.18 && significant ? scaleYPercent : 100,
        rotation: confidence >= 0.18 && significant ? Number((Number(best.rotation) || 0).toFixed(3)) : 0,
        confidence,
        score: best.score,
        secondScore: second,
        scoreGap: Number((Number(best.score) - second).toFixed(6)),
        sampleCount: Math.max(0, Math.round(Number(best.sampleCount) || 0)),
        gradientDirectionAgreement: Number((Number(best.directionAgreement) || 0).toFixed(6)),
        edgeOverlap: Number((Number(best.edgeOverlap) || 0).toFixed(6)),
        localGridImprovement: Number(local.localGridImprovement || 0),
        sampleDx: best.dx,
        sampleDy: best.dy,
        sampleScale: best.scale || (Number(best.scaleX) + Number(best.scaleY)) * 0.5 || 1,
        sampleScaleX: best.scaleX || best.scale || 1,
        sampleScaleY: best.scaleY || best.scale || 1,
        sampleRotation: Number(best.rotation) || 0,
        rawSampleDx: best.dx,
        rawSampleDy: best.dy,
        rawSampleScaleX: best.scaleX || best.scale || 1,
        rawSampleScaleY: best.scaleY || best.scale || 1,
        rawSampleRotation: Number(best.rotation) || 0,
        search: {
          sampleOffset,
          stride,
          scaleCandidates: scaleCandidates.length,
          scoreCalls: globalSearch.scoreCalls,
          batchSize: maxBatchSize,
          coarseStep: globalSearch.coarseStep,
          coarseStride: globalSearch.coarseStride,
          topCandidates: globalSearch.topCandidates,
          topCandidate: globalSearch.topCandidates && globalSearch.topCandidates[0] || null,
          globalValidation: globalSearch.validationSummary,
          refinedCandidate: {
            dx: Number((Number(best.dx) || 0).toFixed(3)),
            dy: Number((Number(best.dy) || 0).toFixed(3)),
            scale: Number((Number(best.scale) || 1).toFixed(6)),
            scaleX: Number((Number(best.scaleX) || best.scale || 1).toFixed(6)),
            scaleY: Number((Number(best.scaleY) || best.scale || 1).toFixed(6)),
            rotation: Number((Number(best.rotation) || 0).toFixed(4)),
            score: Number((Number(best.score) || 0).toFixed(6)),
            secondScore: Number((Number(second) || 0).toFixed(6)),
            scoreGap: Number((Number(best.score - second) || 0).toFixed(6)),
            sampleCount: Math.max(0, Math.round(Number(best.sampleCount) || 0)),
            directionAgreement: Number((Number(best.directionAgreement) || 0).toFixed(6)),
            edgeOverlap: Number((Number(best.edgeOverlap) || 0).toFixed(6))
          },
          translationCandidate: {
            dx: Number((Number(globalSearch.translationBase.dx) || 0).toFixed(3)),
            dy: Number((Number(globalSearch.translationBase.dy) || 0).toFixed(3)),
            scale: 1,
            score: Number((Number(globalSearch.translationBase.score) || 0).toFixed(6)),
            secondScore: Number((Number(globalSearch.translationSecond) || 0).toFixed(6)),
            scoreGap: Number((Number(globalSearch.translationBase.score - Math.max(0, globalSearch.translationSecond)) || 0).toFixed(6)),
            sampleCount: Math.max(0, Math.round(Number(globalSearch.translationBase.sampleCount) || 0)),
            directionAgreement: Number((Number(globalSearch.translationBase.directionAgreement) || 0).toFixed(6)),
            edgeOverlap: Number((Number(globalSearch.translationBase.edgeOverlap) || 0).toFixed(6))
          },
          stages: [
            { name: "sobel-magnitude", backend: "gpu-webgl2" },
            ...globalSearch.stages,
            { name: "affine-refine", candidates: affineRefine.topK.length },
            { name: "shared-content-mask", sharedRatio: sharedMask.sharedRatio }
          ],
          gpuStages: ["sobel-magnitude", "global-search", "affine-refine", "shared-content-mask"],
          topK: affineRefine.topK
        },
        local,
        localDeformation: Boolean(local.applied),
        sharedMask,
        backend: "webgl2",
        reason: confidence < 0.18 ? "gpu-low-confidence" : sharedMask.sharedRatio < 0.08 ? "gpu-shared-region-insufficient" : significant ? "gpu-webgl2-plan" : "already-aligned",
        gpu: true,
        timings,
        support
      };
    }

    dispose() {
      const gl = this.gl;
      if (!gl) return;
      destroyTarget(gl, this.sourceGradTarget);
      destroyTarget(gl, this.referenceGradTarget);
      destroyPairTarget(gl, this.scorePairTarget);
      this.reducePairLevels.forEach((level) => destroyPairTarget(gl, level));
      this.reducePairLevels = [];
      destroyTarget(gl, this.summaryTarget);
      destroyTarget(gl, this.maskTarget);
      destroyTarget(gl, this.maskSmoothTarget);
      if (this.sourceTexture) gl.deleteTexture(this.sourceTexture);
      if (this.referenceTexture) gl.deleteTexture(this.referenceTexture);
      if (this.candidateTexture) gl.deleteTexture(this.candidateTexture);
      if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer);
      if (this.vao) gl.deleteVertexArray(this.vao);
      Object.values(this.programs).forEach((program) => gl.deleteProgram(program));
      this.sourceTexture = null;
      this.referenceTexture = null;
      this.candidateTexture = null;
      this.sourceGradTarget = null;
      this.referenceGradTarget = null;
      this.scorePairTarget = null;
      this.summaryTarget = null;
      this.maskTarget = null;
      this.maskSmoothTarget = null;
      this.gl = null;
    }
  }

  modules.blendMatchWebglAlignment = {
    detectSupport: () => BlendMatchWebglAlignmentEngine.detectSupport(),
    createWebglAlignmentEngine: () => new BlendMatchWebglAlignmentEngine(),
    createEngine: () => new BlendMatchWebglAlignmentEngine()
  };
})(window);
