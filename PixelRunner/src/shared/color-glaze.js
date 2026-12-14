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
export const textures = ["soft", "block", "stroke", "grain"];
export function glazeDefaults() {
  return {
    seed: 1937, manual: false,
    shadow: { enabled: true, mode: "paint", preset: "dusk", colors: [...palettes.dusk], texture: "soft",
      strength: 22, richness: 48, size: 58, softness: 72, protect: 100, sparkle: 12 },
    light: { enabled: true, mode: "pearl", preset: "pearl", colors: [...palettes.pearl], texture: "soft",
      strength: 26, richness: 60, size: 64, softness: 72, protect: 88, sparkle: 16 }
  };
}

export function normalizeGlaze(input) {
  const settings = glazeDefaults();
  settings.manual = input?.manual === true;
  if (Number.isInteger(input?.seed)) settings.seed = input.seed | 0;
  for (const key of tones) {
    const src = input?.[key] || {};
    const tone = settings[key];
    tone.enabled = src.enabled !== false;
    if (["paint", "pearl"].includes(src.mode)) tone.mode = src.mode;
    if (textures.includes(src.texture)) tone.texture = src.texture;
    for (const field of ["strength", "richness", "size", "softness", "protect", "sparkle"]) {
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

export function glazeLayers(settings) {
  const layers = [];
  for (const key of tones) {
    const tone = settings[key];
    if (!tone.enabled || !tone.strength) continue;
    layers.push({ key, sparkle: false });
    if (tone.mode === "pearl" && tone.sparkle && tone.protect < 100) layers.push({ key, sparkle: true });
  }
  return layers;
}

const clamp = v => Math.max(0, Math.min(1, v));
const ease = v => v * v * (3 - 2 * v);
const mix = (a, b, t) => a + (b - a) * t;
const luma = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

// Hash absolute lattice coordinates, so tile boundaries and preview scale do not reseed the field.
function hash(x, y, seed) {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, seed) {
  const i = Math.floor(x), j = Math.floor(y), f = ease(x - i);
  return mix(mix(hash(i, j, seed), hash(i + 1, j, seed), f),
    mix(hash(i, j + 1, seed), hash(i + 1, j + 1, seed), f), ease(y - j));
}

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

// Each output is an unpremultiplied normal-blend layer. The tone envelope lives in its alpha.
export function renderGlazeTile({ data, width, height, components = 4, left = 0, top = 0,
  fullWidth = width, fullHeight = height }, settings) {
  const output = [];
  const edge = Math.max(fullWidth, fullHeight);
  for (const key of tones) {
    const tone = settings[key];
    if (!tone.enabled || !tone.strength) continue;
    const layer = new Uint8Array(width * height * 4);
    output.push(layer);
    const pearl = tone.mode === "pearl";
    const glints = pearl && tone.sparkle && tone.protect < 100 ? new Uint8Array(layer.length) : null;
    if (glints) output.push(glints);
    const seed = settings.seed ^ (key === "shadow" ? 0x611c0b : 0x258f23);
    const palette = tone.colors.map(rgb);
    const freq = 160 / (edge * 2 ** (tone.size / 20));
    const richness = tone.richness / 100, soft = tone.softness / 100;
    const free = 1 - tone.protect / 100;
    const feather = 0.06 + soft * 0.29;
    for (let y = 0, p = 0; y < height; y++) {
      for (let x = 0; x < width; x++, p++) {
        const i = p * components, o = p * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const alpha = components === 4 ? data[i + 3] : 255;
        const lum = luma(r, g, b), value = lum / 255;
        const light = ease(clamp(0.5 + (value - 0.5) / (2 * feather)));
        const weight = (key === "light" ? light : 1 - light) * alpha * (tone.strength / 100);
        if (weight < 0.5) continue;
        const px = left + x + 0.5, py = top + y + 0.5;
        // Warp with the original light and color transitions to break up flat, screen-aligned patches.
        const u = px * freq + value * 1.7, v = py * freq + (r - b) / 290;
        const field = noise(u, v, seed);
        const fine = noise(2.7 * u + field, 2.7 * v - field, seed + 17);
        let pattern = mix(field, fine, 0.36 - soft * 0.26);
        if (tone.texture === "soft") {
          // Keep the wash broad. Let tonal variation, rather than the noise, carry the pearl bands.
          const wash = noise(0.19 * u + 0.12 * v, 0.19 * v - 0.12 * u, seed + 9);
          pattern = mix(pattern, wash, 0.5 + soft * 0.37);
        } else if (tone.texture === "block") {
          const cell = hash(Math.floor(u * 2 + fine), Math.floor(v * 2 + field), seed + 3);
          pattern = mix(cell, pattern, soft * 0.85);
        } else if (tone.texture === "stroke") {
          const brush = noise(2 * u + v, (v - 0.45 * u + field * 0.45) * 13, seed + 3);
          pattern = mix(brush, pattern, soft * 0.65);
        } else if (tone.texture === "grain") {
          const grain = hash(Math.floor(u * 28), Math.floor(v * 28), seed + 3);
          pattern = mix(grain, pattern, soft * 0.75);
        }
        // A continuous iridescent cycle bends with the original tonal contours.
        const phase = pearl
          ? 0.5 + (pattern - 0.5) * (1 - soft * 0.7) + value * (0.9 + richness) + (fine - 0.5) * 0.15 * (1 - soft)
          : pattern;
        const pos = pearl ? (phase - Math.floor(phase)) * palette.length
          : clamp(0.5 + (phase - 0.5) * (1.3 + richness * 1.8) * (1 - soft * 0.52)) * (palette.length - 1);
        const index = Math.floor(pos), a = palette[index], c = palette[(index + 1) % palette.length];
        const t = mix(ease(pos - index), pos - index, soft);
        const cr = mix(a[0], c[0], t), cg = mix(a[1], c[1], t), cb = mix(a[2], c[2], t);
        const base = luma(cr, cg, cb);
        const target = Math.min(255, Math.max(0, mix(lum, base, free * 0.55) + (pearl ? (0.5 - fine) * 42 * free : 0)));
        const retain = 0.82, chroma = 0.32 + richness * 1.1;
        const dr = (r - lum) * retain + (cr - base) * chroma;
        const dg = (g - lum) * retain + (cg - base) * chroma;
        const db = (b - lum) * retain + (cb - base) * chroma;
        // Compress all channels together at the gamut boundary, preserving luma and hue.
        const gain = Math.min(1, target / Math.max(0.001, -dr, -dg, -db),
          (255 - target) / Math.max(0.001, dr, dg, db));
        layer[o] = Math.round(target + dr * gain);
        layer[o + 1] = Math.round(target + dg * gain);
        layer[o + 2] = Math.round(target + db * gain);
        layer[o + 3] = Math.round(weight * (1 - (1 - fine) * (0.52 - soft * 0.36)));
        if (glints) {
          const dot = hash(Math.floor(px * 880 / edge), Math.floor(py * 880 / edge), seed + 41);
          if (dot > 1 - tone.sparkle * 0.00075) {
            glints[o] = 164 + cr * 0.35;
            glints[o + 1] = 164 + cg * 0.35;
            glints[o + 2] = 164 + cb * 0.35;
            glints[o + 3] = Math.round(weight * Math.sqrt(free) * (0.45 + field * 0.55));
          }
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
