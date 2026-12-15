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
export function glazeDefaults() {
  const pearl = (threshold, strength) => ({
    threshold,
    enabled: true, mode: "pearl", preset: "pearl", colors: [...palettes.pearl], method: "balanced",
    strength, richness: 70, size: 72, softness: 72, protect: 100, sparkle: 16
  });
  return { manual: false, skinGuard: 80, whiteGuard: 0, shadow: pearl(42, 56), light: pearl(58, 72) };
}

export function normalizeGlaze(input) {
  const settings = glazeDefaults();
  settings.manual = input?.manual === true;
  for (const field of ["skinGuard", "whiteGuard"]) {
    if (Number.isFinite(input?.[field])) settings[field] = Math.max(0, Math.min(100, input[field]));
  }
  for (const key of tones) {
    const src = input?.[key] || {};
    const tone = settings[key];
    tone.enabled = src.enabled !== false;
    if (["paint", "pearl"].includes(src.mode)) tone.mode = src.mode;
    if (methods.includes(src.method)) tone.method = src.method;
    for (const field of ["threshold", "strength", "richness", "size", "softness", "protect", "sparkle"]) {
      if (Number.isFinite(src[field])) tone[field] = Math.max(0, Math.min(100, src[field]));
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
  return tone.strength / 100;
}

export function glazeLayers(settings) {
  const layers = [];
  for (const key of tones) {
    const tone = settings[key];
    if (!activeStrength(settings, key)) continue;
    layers.push({ key, sparkle: false });
    if (tone.mode === "pearl" && tone.sparkle && tone.protect < 100) layers.push({ key, sparkle: true });
  }
  return layers;
}

const clamp = v => Math.max(0, Math.min(1, v));
const ease = v => v * v * (3 - 2 * v);
const mix = (a, b, t) => a + (b - a) * t;
const luma = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

const smooth = (low, high, v) => ease(clamp((v - low) / (high - low)));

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
  const skin = settings.skinGuard / 100, white = settings.whiteGuard / 100;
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
    // A soft warm-color window, including pink and tan. Fade out in deep
    // shadows, saturated colors and neutrals. This is not a face detector.
    if (skin && r > g && r > b) {
      const warmth = smooth(0, 16, r - g) * smooth(0, 20, r - b);
      const hue = 1 - smooth(0.4, 0.85, Math.abs(g - b) / spread);
      amount *= 1 - skin * warmth * hue * smooth(0.14, 0.36, value) * (1 - smooth(85, 155, spread));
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
  const local = Math.min(96, Math.max(1, Math.round(edge * 2 ** (tone.size / 24) / 900)));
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
function average(data, width, height, components, radius) {
  const columns = new Float64Array(width * 4);
  const result = new Float32Array(width * height * 4);
  function addRow(y, sign) {
    for (let i = y * width * components, x = 0; x < columns.length; x += 4, i += components) {
      const a = sign * (components === 4 ? data[i + 3] : 255);
      columns[x] += a * data[i];
      columns[x + 1] += a * data[i + 1];
      columns[x + 2] += a * data[i + 2];
      columns[x + 3] += a;
    }
  }
  for (let y = 0; y < Math.min(radius, height); y++) addRow(y, 1);
  for (let y = 0, i = 0; y < height; y++) {
    if (y + radius < height) addRow(y + radius, 1);
    if (y > radius) addRow(y - radius - 1, -1);
    let r = 0, g = 0, b = 0, a = 0;
    for (let x = -radius; x < width; x++) {
      if (x + radius < width) {
        const p = (x + radius) * 4;
        r += columns[p]; g += columns[p + 1]; b += columns[p + 2]; a += columns[p + 3];
      }
      if (x < 0) continue;
      if (x > radius) {
        const p = (x - radius - 1) * 4;
        r -= columns[p]; g -= columns[p + 1]; b -= columns[p + 2]; a -= columns[p + 3];
      }
      const inv = a ? 1 / a : 0;
      result[i++] = r * inv;
      result[i++] = g * inv;
      result[i++] = b * inv;
      result[i++] = components === 4 ? data[(y * width + x) * 4 + 3] : 255;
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

function colorChanges(source, mean, tone, key) {
  const { data, components } = source;
  const changes = new Float32Array(mean.length);
  const palette = tone.colors.map(paletteVector);
  const pearl = tone.mode === "pearl";
  const richness = tone.richness / 100;
  // A palette clustered around one hue carries a stronger color choice.
  // Derive this from the actual swatches so preview and host always agree.
  const biasU = palette.reduce((sum, color) => sum + color[0], 0) / palette.length;
  const biasV = palette.reduce((sum, color) => sum + color[1], 0) / palette.length;
  const ambient = 1 - 0.8 * smooth(0.35, 0.9, Math.sqrt(biasU * biasU + biasV * biasV));
  const contrast = tone.method === "turns" ? 1 : tone.method === "curves" ? 0 : 0.55;
  const isLight = key === "light";
  const curveBase = tone.method === "curves" ? 0.1 : 0;
  for (let i = 0, p = 0; p < mean.length; i += components, p += 4) {
    const alpha = components === 4 ? data[i + 3] : 255;
    if (!alpha) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const y = luma(r, g, b), u = b - y, v = r - y;
    const dr = r - mean[p], dg = g - mean[p + 1], db = b - mean[p + 2];
    const dy = luma(dr, dg, db);
    const gapU = db - dy, gapV = dr - dy;
    const residual = Math.abs(dy) + 0.55 * Math.max(Math.abs(gapU), Math.abs(gapV));
    const turn = 0.5 * smooth(3, 16, residual) + 0.5 * smooth(8, 40, residual);
    const shade = 1 - smooth(35, 135, y);
    changes[p + 2] = dy;
    changes[p + 3] = alpha;
    // Give pale highlights a base glaze even on smooth surfaces. Fade it
    // out on colored backgrounds so a sky gradient does not pick up bands.
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    const highlight = isLight ? smooth(126, 240, y) : 0;
    const base = highlight * (1 - smooth(20, 48, spread));
    if (!turn && !shade && !curveBase && !base) continue;
    const vivid = smooth(55, 112, spread);
    const edge = smooth(32, 76, residual);
    const energy = (curveBase + 0.34 * shade + 0.42 * base + turn * (1.15 - 0.26 * shade + 0.3 * highlight)) *
      (0.2 + richness * 1.1) * (1 - 0.92 * vivid) * (1 - 0.5 * edge);
    // A softened Hard Mix with the inverted neighborhood. At 14% opacity
    // its signed contribution is about +/-18 levels per channel.
    const hr = hardMix(dr), hg = hardMix(dg), hb = hardMix(db);
    const hy = luma(hr, hg, hb), cy = luma(curve[r], curve[g], curve[b]);
    const du = mix(curve[b] - cy, hb - hy, contrast);
    const dv = mix(curve[r] - cy, hr - hy, contrast);
    const wave = mix(cy, hy, contrast);
    const phase = (isLight ? 0.18 : 0.78) + 0.31 * wave + (v - u) / 310;
    const pos = (phase - Math.floor(phase)) * palette.length;
    const index = Math.floor(pos), t = ease(pos - index);
    const a = palette[index], c = palette[(index + 1) % palette.length];
    const pu = mix(a[0], c[0], t), pv = mix(a[1], c[1], t);
    // Rotate and extend the sampled color. Let the palette steer the turn
    // and supply a small amount of chroma when the source has little hue.
    const chroma = Math.sqrt(u * u + v * v);
    const steer = ((pv + dv) * u - (pu + du) * v) / (chroma + 16);
    // Shift the two sides of a fold in opposite directions. Keep the sign of
    // the turn separate from the RGB curve so pale highlights retain color.
    const tilt = (0.54 - 0.48 * shade) * contrast * hardMix(dy);
    const angle = energy * (pearl ? 0.86 : 0.52) * (0.64 * steer + 0.68 * wave + tilt);
    const boost = 1 + energy * (0.26 + 0.18 * shade) * (1 - smooth(50, 150, chroma));
    const cos = Math.cos(angle) * boost, sin = Math.sin(angle) * boost;
    const tint = (pearl ? 32 : 19) * (1 - smooth(8, 64, chroma));
    changes[p] = u * (cos - 1) - v * sin + energy * (18 * du + tint * pu);
    changes[p + 1] = v * (cos - 1) + u * sin + energy * (18 * dv + tint * pv);

    // Borrow reflected color for grays, fading out across silhouettes or
    // large chroma jumps. The local mean already excludes transparent RGB.
    if (chroma >= 24 && y >= 130) continue;
    const nearU = u - gapU, nearV = v - gapV;
    const nearby = Math.sqrt(nearU * nearU + nearV * nearV);
    const trust = smooth(3, 18, nearby) * (1 - smooth(24, 54, Math.sqrt(gapU * gapU + gapV * gapV)));
    if (chroma < 24 && trust && edge < 1) {
      const reflect = ambient * trust * (1 - edge) * (1 - smooth(4, 24, chroma)) * 0.78;
      const scale = energy * (pearl ? 24 : 15) / Math.max(14, nearby);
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
  return changes;
}

// The source includes the halo. crop is relative to its top-left corner.
// Store the color-mode result directly, so normal layers and preview agree.
export function renderGlazeTile({ data, width, height, components = 4, fullWidth = width, fullHeight = height,
  crop = { x: 0, y: 0, width, height } }, settings) {
  const output = [];
  let mean, lastRadius;
  for (const key of tones) {
    const tone = settings[key];
    if (!activeStrength(settings, key)) continue;
    const { local, blur } = radii(Math.max(fullWidth, fullHeight), tone);
    if (lastRadius !== local) {
      mean = average(data, width, height, components, local);
      lastRadius = local;
    }
    const raw = colorChanges({ data, components }, mean, tone, key);
    let changes = raw;
    if (blur) for (let n = 0; n < 2; n++) changes = average(changes, width, height, 4, blur);
    const layer = new Uint8Array(crop.width * crop.height * 4);
    output.push(layer);
    const free = 1 - tone.protect / 100;
    const glints = tone.mode === "pearl" && tone.sparkle && free ? new Uint8Array(layer.length) : null;
    if (glints) output.push(glints);
    const coverage = selection(settings, key);
    for (let y = 0, o = 0; y < crop.height; y++) {
      for (let x = 0; x < crop.width; x++, o += 4) {
        const offset = (crop.y + y) * width + crop.x + x, i = offset * components, p = offset * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2], lum = luma(r, g, b);
        const weight = coverage(r, g, b, lum / 255) * changes[p + 3] * tone.strength / 100;
        if (weight < 0.5) continue;
        const target = Math.min(255, Math.max(0, lum + free * changes[p + 2] * 0.18));
        const u = b - lum, v = r - lum, square = u * u + v * v;
        // When the blur crosses a fold or silhouette, its signed lightness
        // residual diverges from the center. Restore local color on that edge.
        const detail = smooth(3, 28, Math.abs(raw[p + 2] - changes[p + 2]));
        const du = mix(changes[p], raw[p], detail), dv = mix(changes[p + 1], raw[p + 1], detail);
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
          const glint = smooth(62 - tone.sparkle * 0.54, 96, changes[p + 2]);
          glints[o] = glints[o + 1] = glints[o + 2] = 255;
          glints[o + 3] = Math.round(weight * free * glint * 0.6);
        }
      }
    }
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
