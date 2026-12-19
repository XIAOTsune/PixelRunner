// Shared by the WebView preview and the full-resolution Photoshop tile writer.
export const palettes = {
  dusk: ["#545da8", "#329587", "#9e496b", "#8055b1"],
  skin: ["#ec966f", "#bf7496", "#92b8bb", "#f3c774"],
  pleinAir: ["#5284c8", "#ea9662", "#80bf8c", "#bc75bd", "#f3da7b"],
  pearl: ["#fb9fc7", "#90dadd", "#ffe099", "#c3a2f5"],
  shell: ["#5ddbdd", "#a078f5", "#ff80b6", "#ffca70", "#6adbb2"],
  champagne: ["#f6bb5d", "#ff9985", "#ec9fc8", "#ffdb95"],
  midnight: ["#492877", "#235091", "#118d83", "#a13261"]
};
export const tones = ["shadow", "light"];
export const methods = ["balanced", "turns", "curves"];
export const maxGlazeStrength = 300;
export function glazeDefaults() {
  return {
    manual: false, whiteGuard: 0,
    shadow: {
      enabled: true, mode: "pearl", preset: "pearl", colors: [...palettes.pearl], method: "balanced",
      threshold: 42, strength: 80, richness: 70, size: 72, softness: 72, sparkle: 0
    },
    light: {
      enabled: true, mode: "pearl", preset: "shell", colors: [...palettes.shell], method: "curves",
      threshold: 9, strength: 100, richness: 80, size: 57, softness: 72, sparkle: 16
    }
  };
}

export function normalizeGlaze(input) {
  const settings = glazeDefaults();
  settings.manual = input?.manual === true;
  if (Number.isFinite(input?.whiteGuard)) settings.whiteGuard = Math.max(0, Math.min(100, input.whiteGuard));
  for (const key of tones) {
    const src = input?.[key] || {};
    const tone = settings[key];
    tone.enabled = src.enabled !== false;
    if (["paint", "pearl"].includes(src.mode)) tone.mode = src.mode;
    if (methods.includes(src.method)) tone.method = src.method;
    for (const field of ["threshold", "strength", "richness", "size", "softness", "sparkle"]) {
      if (Number.isFinite(src[field])) tone[field] = Math.max(0, Math.min(field === "strength" ? maxGlazeStrength : 100, src[field]));
    }
    if (Array.isArray(src.colors) && src.colors.length >= 2 && src.colors.length <= 6 &&
        src.colors.every(color => typeof color === "string" && /^#[\da-f]{6}$/i.test(color))) {
      tone.colors = [...src.colors];
      tone.preset = Object.keys(palettes).find(id => palettes[id].join() === tone.colors.join()) || "custom";
    }
  }
  return settings;
}

function activeStrength(settings, key) {
  const tone = settings[key];
  if (!tone.enabled || tone.threshold === (key === "shadow" ? 0 : 100)) return 0;
  return Math.min(1, tone.strength / 100);
}

export function glazeLayers(settings) {
  const layers = [];
  for (const key of tones) {
    const tone = settings[key];
    if (!activeStrength(settings, key)) continue;
    layers.push({ key, sparkle: false });
    if (tone.mode === "pearl" && tone.sparkle) layers.push({ key, sparkle: true });
  }
  return layers;
}

const clamp = v => Math.max(0, Math.min(1, v));
const ease = v => v * v * (3 - 2 * v);
const mix = (a, b, t) => a + (b - a) * t;
const luma = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

function smooth(low, high, v) {
  const t = (v - low) / (high - low);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

// The threshold is the 50% point. Narrow the feather near black and white so
// even a small selected range can reach full coverage at the corresponding end.
function toneRamp(tone) {
  const center = tone.threshold / 100;
  if (center === 0 || center === 1) return () => 1 - center;
  const radius = Math.min(center, 1 - center, 0.04 + tone.softness * 0.0022);
  return value => smooth(center - radius, center + radius, value);
}

// Shared selection before strength and method modulation, including the glints.
function selection(settings, key) {
  const dark = activeStrength(settings, "shadow"), light = activeStrength(settings, "light");
  const peak = Math.max(dark, light);
  const shadows = toneRamp(settings.shadow), lights = toneRamp(settings.light);
  const white = settings.whiteGuard / 100;
  const isShadow = key === "shadow";
  if (!(isShadow ? dark : light)) return () => 0;
  return (r, g, b, value) => {
    const d = dark ? 1 - shadows(value) : 0, l = light ? lights(value) : 0;
    let amount = isShadow ? d : l;
    if (!amount) return 0;
    // Limit overlapping ranges to the stronger tone's opacity budget.
    amount *= peak / Math.max(peak, d * dark + l * light);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    if (white && value > 0.52) {
      amount *= 1 - white * smooth(0.52, 0.78, value) * (1 - smooth(12, 45, spread));
    }
    return amount;
  };
}

export function renderGlazeMask({ data, width, height, components = 4 }, settings, key) {
  const coverage = selection(settings, key);
  const mask = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, o = 0; o < mask.length; i += components, o += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const alpha = components === 4 ? data[i + 3] : 255;
    mask[o] = mask[o + 1] = mask[o + 2] = alpha * coverage(r, g, b, luma(r, g, b) / 255);
    mask[o + 3] = 255;
  }
  return mask;
}

// Both callers read this extra border and write only the requested crop. The
// tent filter reaches two blur radii beyond the local mean along each axis.
function radii(edge, tone) {
  const local = Math.min(96, Math.max(1, Math.round(edge * 2 ** (tone.size / 24) / 600)));
  const blur = Math.min(8, Math.round(edge * tone.softness / 90000));
  return { local, blur };
}

export function glazePadding(width, height, settings) {
  let padding = 0;
  for (const key of tones) {
    if (!activeStrength(settings, key)) continue;
    const { local, blur } = radii(Math.max(width, height), settings[key]);
    padding = Math.max(padding, local + 2 * blur);
  }
  return padding;
}

// Sliding column sums, then a moving horizontal window. Keep alpha weights
// separate so RGB hidden in transparent pixels can never tint their neighbors.
// On the outer source pass, store luma variance in the spare fourth channel.
// The two smoothing passes instead need the unchanged center alpha.
function average(data, width, height, components, radius, variance = false, reuse) {
  const squares = variance ? new Float64Array(width) : null;
  const columns = new Float64Array(width * 4);
  const result = reuse || new Float32Array(width * height * 4);
  function addRow(y, sign) {
    for (let i = y * width * components, x = 0; x < columns.length; x += 4, i += components) {
      const a = sign * (components === 4 ? data[i + 3] : 255);
      columns[x] += a * data[i];
      columns[x + 1] += a * data[i + 1];
      columns[x + 2] += a * data[i + 2];
      columns[x + 3] += a;
      if (squares) {
        const lum = luma(data[i], data[i + 1], data[i + 2]);
        squares[x >> 2] += a * lum * lum;
      }
    }
  }
  for (let y = 0; y < Math.min(radius, height); y++) addRow(y, 1);
  for (let y = 0, i = 0; y < height; y++) {
    if (y + radius < height) addRow(y + radius, 1);
    if (y > radius) addRow(y - radius - 1, -1);
    let r = 0, g = 0, b = 0, a = 0, sumSq = 0;
    for (let x = -radius; x < width; x++) {
      if (x + radius < width) {
        const p = (x + radius) * 4;
        r += columns[p]; g += columns[p + 1]; b += columns[p + 2]; a += columns[p + 3];
        if (squares) sumSq += squares[x + radius];
      }
      if (x < 0) continue;
      if (x > radius) {
        const p = (x - radius - 1) * 4;
        r -= columns[p]; g -= columns[p + 1]; b -= columns[p + 2]; a -= columns[p + 3];
        if (squares) sumSq -= squares[x - radius - 1];
      }
      const inv = a ? 1 / a : 0;
      result[i++] = r * inv;
      result[i++] = g * inv;
      result[i++] = b * inv;
      if (squares) {
        const avg = luma(r, g, b) * inv;
        result[i++] = Math.max(0, sumSq * inv - avg * avg);
      } else {
        result[i++] = components === 4 ? data[(y * width + x) * 4 + 3] : 255;
      }
    }
  }
  return result;
}

// Estimate visual emphasis once, on the entire preview. Use cell averages
// instead of point samples so individual flecks cannot dominate the map.
const attentionEdge = 80;
export function buildGlazeAttention({ data, width, height, components = 4 }) {
  const scale = Math.min(1, attentionEdge / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const cells = new Float32Array(w * h * 4);
  for (let y = 0, p = 0; y < h; y++) {
    const top = Math.round(y * height / h), bottom = Math.round((y + 1) * height / h);
    for (let x = 0; x < w; x++, p += 4) {
      const left = Math.round(x * width / w), right = Math.round((x + 1) * width / w);
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = top; j < bottom; j++) {
        const end = (j * width + right) * components;
        for (let i = (j * width + left) * components; i < end; i += components) {
          const alpha = components === 4 ? data[i + 3] : 255;
          r += data[i] * alpha; g += data[i + 1] * alpha; b += data[i + 2] * alpha; a += alpha;
        }
      }
      if (!a) continue;
      cells[p] = r / a; cells[p + 1] = g / a; cells[p + 2] = b / a;
      cells[p + 3] = a / ((right - left) * (bottom - top));
    }
  }
  const near = average(cells, w, h, 4, 2), far = average(cells, w, h, 4, 6, true);
  function contrast(a, b, p) {
    const r = a[p] - b[p], blue = a[p + 2] - b[p + 2];
    const y = luma(r, a[p + 1] - b[p + 1], blue);
    return Math.abs(y) + 0.75 * Math.max(Math.abs(r - y), Math.abs(blue - y));
  }
  // Cap both bands before pooling. Several neighboring transitions carry
  // more weight than a single high-contrast silhouette.
  for (let p = 0; p < cells.length; p += 4) {
    const fine = smooth(1, 17, contrast(cells, near, p));
    const broad = smooth(2, 34, contrast(near, far, p));
    const light = luma(cells[p], cells[p + 1], cells[p + 2]);
    const busy = smooth(24, 70, Math.sqrt(far[p + 3]));
    cells[p] = (0.8 * fine + 0.2 * broad) * smooth(5, 64, light) * (1 - 0.42 * busy);
  }
  const pooled = average(average(cells, w, h, 4, 2), w, h, 4, 1);
  const context = average(cells, w, h, 4, 7);
  // Prefer groups of details that stand out against calmer surroundings.
  // Measure spread before applying a mild edge falloff, so framing alone
  // cannot create a focus in an evenly textured image.
  const scores = [];
  for (let p = 0; p < pooled.length; p += 4) {
    pooled[p] *= 1 - 0.6 * context[p];
    if (cells[p + 3]) scores.push(pooled[p]);
  }
  if (!scores.length) return null;
  scores.sort((a, b) => a - b);
  const percentile = fraction => scores[Math.floor(scores.length * fraction)];
  const low = percentile(0.12), high = Math.max(percentile(0.98), 0.73 * scores[scores.length - 1]);
  const range = high - low;
  const confidence = smooth(0.04, 0.18, range);
  if (!confidence) return null;
  // If much of the image is busy, reserve the strongest gains for its peaks.
  const density = (percentile(0.6) - low) / range;
  const exponent = 1.35 + 2 * smooth(0.68, 0.91, density);
  // Integer percentages keep the WebView -> Photoshop payload compact.
  const gains = Array.from({ length: w * h }, (_, i) => {
    const x = (i % w + 0.5) / w, y = (Math.floor(i / w) + 0.5) / h;
    const margin = Math.min(x, y, 1 - x, 1 - y);
    const framing = 0.76 + 0.24 * smooth(0, 0.23, margin);
    const score = clamp((pooled[i * 4] * framing - low) / range);
    return Math.round(mix(100, mix(67, 150, score ** exponent), confidence));
  });
  return { width: w, height: h, gains };
}

// Sample at document pixel centers, including the halo around each crop.
function attentionForTile(map, width, height, fullWidth, fullHeight, originX, originY) {
  if (!map) return null;
  const { width: w, height: h, gains } = map;
  if (![w, h].every(n => Number.isInteger(n) && n > 0 && n <= attentionEdge) ||
      !Array.isArray(gains) || gains.length !== w * h) return null;
  for (const gain of gains) if (!Number.isInteger(gain) || gain < 60 || gain > 150) return null;
  const result = new Float32Array(width * height);
  for (let y = 0, i = 0; y < height; y++) {
    const v = Math.max(0, (originY + y + 0.5) * h / fullHeight - 0.5);
    const top = Math.floor(v), bottom = Math.min(h - 1, top + 1);
    for (let x = 0; x < width; x++, i++) {
      const u = Math.max(0, (originX + x + 0.5) * w / fullWidth - 0.5);
      const left = Math.floor(u), right = Math.min(w - 1, left + 1);
      result[i] = mix(mix(gains[top * w + left], gains[top * w + right], u - left),
        mix(gains[bottom * w + left], gains[bottom * w + right], u - left), v - top) / 100;
    }
  }
  return result;
}

// Equal-luma color plane: U = B - Y, V = R - Y. A common channel curve
// contributes no chroma to neutral grays, even at a peak or valley.
const curve = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * Math.PI / 46));
const hardMix = delta => 2 * smooth(-18, 18, delta) - 1;
function paletteVector(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const y = luma(r, g, b), u = b - y, v = r - y;
  const scale = 1 / Math.max(36, Math.sqrt(u * u + v * v));
  return [u * scale, v * scale];
}

// Average each side of the palette, weighting by red-blue separation.
// A single-temperature palette must not acquire an invented complement.
function temperature(palette, sign, bias = 0) {
  let sumU = 0, sumV = 0, weight = 0;
  for (const [u, v] of palette) {
    const magenta = 2 * smooth(-0.5, 1.1, u + v) - 1;
    const w = Math.max(0, sign * (v - u)) * (1 + bias * magenta);
    sumU += u * w;
    sumV += v * w;
    weight += w;
  }
  return weight ? [sumU / weight, sumV / weight] : null;
}

function colorChanges(source, mean, center, tone, key, blur, reuse) {
  const { data, components, emphasis, width, height, crop } = source;
  const changes = reuse ? reuse.fill(0) : new Float32Array(mean.length);
  const palette = tone.colors.map(paletteVector);
  const warm = temperature(palette, 1), cool = temperature(palette, -1);
  const pearl = tone.mode === "pearl";
  // Separate the green and magenta sides of the palette for pearlescent
  // highlights. These names describe their roles in the default palette.
  const rose = temperature(palette, 1, 0.9), aqua = temperature(palette, -1, -0.9);
  const violet = temperature(palette, -1, 0.9);
  const richness = tone.richness / 100;
  // A palette clustered around one hue carries a stronger color choice.
  // Derive this from the actual swatches so preview and host always agree.
  const biasU = palette.reduce((sum, color) => sum + color[0], 0) / palette.length;
  const biasV = palette.reduce((sum, color) => sum + color[1], 0) / palette.length;
  const ambient = 1 - 0.8 * smooth(0.35, 0.9, Math.sqrt(biasU * biasU + biasV * biasV));
  const contrast = tone.method === "turns" ? 1 : tone.method === "curves" ? 0 : 0.55;
  const isLight = key === "light";
  const accentStrength = (pearl ? 0.92 : 0.75) * Math.sqrt(contrast);
  const curveBase = tone.method === "curves" ? 0.1 : 0;
  // The outer halo is needed for the means, not for the color transform.
  // Only two blur passes can carry a displacement back into the crop.
  const left = Math.max(0, crop.x - 2 * blur), right = Math.min(width, crop.x + crop.width + 2 * blur);
  const bottom = Math.min(height, crop.y + crop.height + 2 * blur);
  for (let row = Math.max(0, crop.y - 2 * blur); row < bottom; row++) {
    const end = row * width + right;
    for (let offset = row * width + left; offset < end; offset++) {
      const i = offset * components, p = offset * 4;
      const alpha = components === 4 ? data[i + 3] : 255;
      if (!alpha) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const y = luma(r, g, b), u = b - y, v = r - y;
      const dr = r - mean[p], dg = g - mean[p + 1], db = b - mean[p + 2];
      const dy = luma(dr, dg, db);
      const gapU = db - dy, gapV = dr - dy;
      const residual = Math.abs(dy) + 0.55 * Math.max(Math.abs(gapU), Math.abs(gapV));
      // A small patch that stands out from its surround is a better place
      // for an accent than isolated grain. Compare both light and color so
      // a fold can still read when its two sides have the same luma.
      const patchR = center[p] - mean[p], patchB = center[p + 2] - mean[p + 2];
      const patchY = luma(patchR, center[p + 1] - mean[p + 1], patchB);
      const structure = Math.abs(patchY) + 0.65 * Math.max(Math.abs(patchB - patchY), Math.abs(patchR - patchY));
      // Suppress isolated glints in shadows and on pale surfaces. For pearl
      // accents require both the pixel and its patch to be light, so a dark
      // contour cannot inherit the sheen of the background.
      const patchLuma = y - dy + patchY;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      const pale = pearl ? smooth(124, 202, Math.min(y, patchLuma)) * (1 - smooth(16, 40, spread)) : 0;
      const grain = smooth(4, 20, Math.abs(dy - patchY)) * (1 - smooth(32, 75, patchLuma) + 0.72 * pale);
      const focus = smooth(1.5, 12 - 4 * pale, structure) * smooth(2, 9 - 4 * pale, residual) * (1 - grain);
      const fine = 0.45 * smooth(6, 22, residual) + 0.55 * smooth(12, 40, residual);
      const turn = mix(fine * (1 - 0.8 * grain), 1, focus);
      const shade = 1 - smooth(35, 135, y);
      changes[p + 2] = dy;
      changes[p + 3] = alpha;
      // Give pale highlights a base glaze even on smooth surfaces. Fade it
      // out on colored backgrounds so a sky gradient does not pick up bands.
      const highlight = isLight ? smooth(126, 240, y) : 0;
      const base = highlight * (1 - smooth(20, 48, spread));
      if (!turn && !shade && !curveBase && !base) continue;
      const vivid = smooth(66, 135, spread);
      const edge = smooth(32, 76, residual);
      // Farther from a silhouette, the residual can look like a soft fold.
      // High local standard deviation still reveals the boundary there.
      const boundary = center === mean ? 0 : smooth(13 * 13, 32 * 32, mean[p + 3]);
      // Give continuous shapes priority over grain, especially near black.
      const reliefGain = (0.85 + 1.35 * focus) * (1 - 0.26 * pale) *
        (1 - 0.88 * boundary) * mix(0.22, 1, smooth(12, 60, patchLuma));
      const strength = emphasis ? emphasis[p / 4] : 1;
      const energy = strength * (curveBase + 0.29 * shade + 0.39 * base + turn * reliefGain) *
        (0.2 + richness * 1.1) * smooth(0, 40, y) * (1 - 0.94 * vivid) * (1 - 0.72 * edge);
      // A softened Hard Mix with the inverted neighborhood. At 14% opacity
      // its signed contribution is about +/-18 levels per channel.
      const cy = luma(curve[r], curve[g], curve[b]);
      let du = curve[b] - cy, dv = curve[r] - cy, wave = cy, relief = 0, turnWave = 0;
      if (contrast) {
        const hr = hardMix(dr), hg = hardMix(dg), hb = hardMix(db);
        const hy = luma(hr, hg, hb);
        du = mix(du, hb - hy, contrast);
        dv = mix(dv, hr - hy, contrast);
        relief = mix(dy, patchY, 0.35 * focus + 0.58 * pale);
        turnWave = hardMix(relief);
        wave = mix(cy, mix(hy, turnWave, pale), contrast);
      }
      const phase = (isLight ? 0.18 : 0.78) + 0.31 * wave + (v - u) / 310;
      const pos = (phase - Math.floor(phase)) * palette.length;
      const index = Math.floor(pos), t = ease(pos - index);
      const a = palette[index], c = palette[(index + 1) % palette.length];
      // Keep the two tone layers in phase on a fold, even in the midtones
      // where both masks taper off. Soft surfaces retain the palette cycle.
      const accent = accentStrength * smooth(5 - 3 * focus, 14 - 5 * focus, Math.abs(relief));
      const direction = relief > 0 ? warm : cool;
      let pu = mix(a[0], c[0], t), pv = mix(a[1], c[1], t);
      if (direction && accent) {
        let su = direction[0], sv = direction[1];
        if (pale && warm && cool) {
          // Let broad reflected light tint a whole ridge consistently.
          const coolLight = smooth(-12, 12, (mean[p + 2] - mean[p]) * (1 - boundary));
          const from = relief > 0 ? rose : aqua;
          const to = relief > 0 ? aqua : violet;
          const blend = relief > 0 ? 0.65 * coolLight : 0.22 + 0.72 * coolLight;
          su = mix(su, mix(from[0], to[0], blend), pale);
          sv = mix(sv, mix(from[1], to[1], blend), pale);
        }
        pu = mix(pu, su, accent);
        pv = mix(pv, sv, accent);
      }
      // Rotate and extend the sampled color. Let the palette steer the turn
      // and supply a small amount of chroma when the source has little hue.
      const chroma = Math.sqrt(u * u + v * v);
      const steer = ((pv + dv) * u - (pu + du) * v) / (chroma + 16);
      // Shift the two sides of a fold in opposite directions. Keep the sign of
      // the turn separate from the RGB curve so pale highlights retain color.
      const tilt = (0.54 - 0.48 * shade) * contrast * turnWave;
      const swing = energy * (pearl ? 0.86 : 0.52) * (0.64 * steer + 0.68 * wave + tilt);
      // Soft-limit the rotation to one radian, even at maximum richness.
      const angle = swing / Math.sqrt(1 + swing * swing);
      const boost = 1 + energy * (0.34 + 0.16 * shade) * (1 - smooth(50, 150, chroma));
      const cos = Math.cos(angle) * boost, sin = Math.sin(angle) * boost;
      const tint = (pearl ? 42 : 30) * (1 - smooth(8, 64, chroma));
      changes[p] = u * (cos - 1) - v * sin + energy * (18 * du + tint * pu);
      changes[p + 1] = v * (cos - 1) + u * sin + energy * (18 * dv + tint * pv);

      // Keep strong pearl accents translucent on light neutrals. Ease only
      // large chroma excursions and preserve the chosen hue direction.
      if (pale) {
        const squared = (changes[p] ** 2 + changes[p + 1] ** 2) / (40 * 40);
        const soften = mix(1, 1 / Math.sqrt(Math.sqrt(1 + squared * squared)), pale);
        changes[p] *= soften;
        changes[p + 1] *= soften;
      }

      // Borrow reflected color for grays, fading out across silhouettes or
      // large chroma jumps. The local mean already excludes transparent RGB.
      if (chroma >= 24 && y >= 130) continue;
      // At a boundary use more of the smaller patch's reflected hue to
      // keep the far side of the edge from dyeing neutral surfaces.
      const nearU = u - gapU + boundary * (patchB - patchY);
      const nearV = v - gapV + boundary * (patchR - patchY);
      const nearby = Math.sqrt(nearU * nearU + nearV * nearV);
      const trust = smooth(3, 18, nearby) * (1 - smooth(24, 54, Math.sqrt(gapU * gapU + gapV * gapV)));
      if (chroma < 24 && trust && edge < 1) {
        const reflect = ambient * trust * (1 - edge) * (1 - smooth(4, 24, chroma)) * 0.78;
        const scale = energy * (pearl ? 34 : 24) / Math.max(14, nearby);
        changes[p] = mix(changes[p], scale * nearU, reflect);
        changes[p + 1] = mix(changes[p + 1], scale * nearV, reflect);
      }
      // When a dark surface and its surroundings agree in hue, retain the
      // saturation gain but ease the component perpendicular to its own hue.
      if (y >= 130 || chroma <= 4) continue;
      const alignment = (u * nearU + v * nearV) / Math.max(1, chroma * nearby);
      const match = trust * smooth(0.4, 0.94, alignment);
      const anchor = ambient * smooth(4, 16, chroma) * (1 - smooth(65, 130, y));
      const tangent = (u * changes[p + 1] - v * changes[p]) / (chroma * chroma);
      // Soft-limit big swings without flattening slight warm/cool variations.
      const limit = mix(0.44, 0.17, Math.max(match, edge));
      const correct = anchor * tangent * (1 - limit / Math.sqrt(limit * limit + tangent * tangent));
      changes[p] += correct * v;
      changes[p + 1] -= correct * u;
    }
  }
  return changes;
}

// The source includes the halo. crop is relative to its top-left corner.
// Store the color-mode result directly, so normal layers and preview agree.
export function renderGlazeTile({ data, width, height, components = 4, fullWidth = width, fullHeight = height,
  originX = 0, originY = 0, attention, crop = { x: 0, y: 0, width, height } }, settings, cache = null, trace = null) {
  const output = [];
  // Work planes belong to this tile, never to the preview cache. Reuse
  // both blur destinations and the two fully overwritten source filters.
  let emphasis, mean, center, lastRadius, raw, intermediate, blurred;
  for (const key of tones) {
    const tone = settings[key];
    if (!activeStrength(settings, key)) continue;
    const { local, blur } = radii(Math.max(fullWidth, fullHeight), tone);
    // Preview owns a cache per immutable source strip. Mask, sparkle and
    // opacity controls change the composite but not the color displacement.
    const signature = cache && JSON.stringify([tone.mode, tone.method, tone.colors, tone.richness, local, blur]);
    const hit = cache && cache[key]?.signature === signature;
    let changes;
    if (!hit) {
      if (emphasis === undefined) emphasis = attentionForTile(attention, width, height, fullWidth, fullHeight, originX, originY);
      trace?.mark("attention");
      if (lastRadius !== local) {
        mean = average(data, width, height, components, local, true, mean);
        // Both filters read the original pixels, so only the outer one
        // contributes to tile padding. Reuse them across matching tones.
        center = local === 1 ? mean : average(data, width, height, components, Math.round(local / 4), false, center === mean ? null : center);
        lastRadius = local;
      }
      trace?.mark("meansVariance");
      raw = colorChanges({ data, components, emphasis, width, height, crop }, mean, center, tone, key, blur, raw);
      trace?.mark(`${key}Color`);
      changes = raw;
      if (blur) {
        intermediate = average(raw, width, height, 4, blur, false, intermediate);
        blurred = average(intermediate, width, height, 4, blur, false, blurred);
        changes = blurred;
      }
      trace?.mark("blur");
      if (cache) {
        // Retain only the crop, at the precision used by the final mix.
        const count = crop.width * crop.height;
        cache[key] = { signature, uv: new Float64Array(count * 2), delta: new Float32Array(count) };
      }
    }
    const saved = cache?.[key];
    const layer = new Uint8Array(crop.width * crop.height * 4);
    output.push(layer);
    // Keep the selection and source alpha intact. Beyond full opacity,
    // extend the color displacement before fitting it into the RGB gamut.
    const opacity = Math.min(1, tone.strength / 100);
    const boost = Math.max(1, tone.strength / 100);
    const glints = tone.mode === "pearl" && tone.sparkle ? new Uint8Array(layer.length) : null;
    if (glints) output.push(glints);
    const coverage = selection(settings, key);
    for (let y = 0, o = 0; y < crop.height; y++) {
      for (let x = 0; x < crop.width; x++, o += 4) {
        const offset = (crop.y + y) * width + crop.x + x, i = offset * components, p = offset * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2], lum = luma(r, g, b);
        const weight = coverage(r, g, b, lum / 255) * (components === 4 ? data[i + 3] : 255) * opacity;
        if (weight < 0.5 && (!saved || hit)) continue;
        let delta, shiftU, shiftV;
        if (hit) {
          delta = saved.delta[o / 4];
          shiftU = saved.uv[o / 2];
          shiftV = saved.uv[o / 2 + 1];
        } else {
          delta = changes[p + 2];
          // Restore local color where the blur crosses a fold or silhouette.
          const detail = smooth(3, 28, Math.abs(raw[p + 2] - delta));
          shiftU = mix(changes[p], raw[p], detail);
          shiftV = mix(changes[p + 1], raw[p + 1], detail);
          if (saved) {
            saved.delta[o / 4] = delta;
            saved.uv[o / 2] = shiftU;
            saved.uv[o / 2 + 1] = shiftV;
            if (weight < 0.5) continue;
          }
        }
        const target = Math.min(255, Math.max(0, lum + delta * 0.18));
        const u = b - lum, v = r - lum, square = u * u + v * v;
        const du = boost * shiftU, dv = boost * shiftV;
        // A complementary tint can cancel the sampled color. Limit the inward
        // component after smoothing, leaving the hue rotation free to vary.
        const radial = (u * du + v * dv) / Math.max(1, square);
        const restore = smooth(4, 144, square) * Math.max(0, -radial);
        const dr = v * (1 + restore) + dv, db = u * (1 + restore) + du;
        const dg = -(0.299 * dr + 0.114 * db) / 0.587;
        const gain = Math.min(1, target / Math.max(0.001, -dr, -dg, -db),
          (255 - target) / Math.max(0.001, dr, dg, db));
        layer[o] = Math.round(target + dr * gain);
        layer[o + 1] = Math.round(target + dg * gain);
        layer[o + 2] = Math.round(target + db * gain);
        layer[o + 3] = Math.round(weight);
        if (glints) {
          const glint = smooth(62 - tone.sparkle * 0.54, 96, delta);
          glints[o] = glints[o + 1] = glints[o + 2] = 255;
          glints[o + 3] = Math.round(weight * glint * 0.6);
        }
      }
    }
    trace?.mark(`${key}MaskGlintsOutput`);
  }
  return output;
}

export function compositeGlaze(source, layers) {
  const data = new Uint8ClampedArray(source);
  for (const layer of layers) {
    for (let i = 0; i < data.length; i += 4) {
      const a = layer[i + 3] / 255;
      if (!a) continue;
      const alpha = a + (1 - a) * data[i + 3] / 255;
      for (let j = i; j < i + 3; j++) data[j] = mix(data[j], layer[j], a / alpha);
      data[i + 3] = alpha * 255;
    }
  }
  return data;
}
