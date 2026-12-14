// Widths are relative to the long edge. Each pass paints into the preceding one.
export const OIL_STYLES = {
  frost:  { size: 1.13, length: 2.75, dry: 1.0, softness: 0.22, relief: 0.75, saturation: 0.62, warmth: -17, lift: 6, contrast: 1.06 },
  gold:   { size: 0.95, length: 1.3, dry: 0.38, softness: 0.13, relief: 1.50, saturation: 1.03, warmth: 11, lift: -5, contrast: 1.04 },
  linen:  { size: 1.06, length: 1.7, dry: 0.52, softness: 0.95, relief: 0.70, saturation: 0.69, warmth: 6, lift: 15, contrast: 0.90 },
  veil:   { size: 0.87, length: 2.0, dry: 0.30, softness: 0.72, relief: 0.42, saturation: 0.83, warmth: 5, lift: 5, contrast: 0.99 }
};

const unit = x => Math.min(1, Math.max(0, x));
const limit = (value, fallback) => Number.isFinite(value) ? unit(value / 100) : fallback;

function randomStream(seed) {
  return (reset) => {
    if (reset !== undefined) seed = reset || 1;
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

// A bounded summed-area table gives alpha-weighted pigment samples at any brush
// scale. Hidden RGB must never leak into the edge of transparent artwork.
async function colorSampler({ width, height, data }, style, due, pause) {
  const scale = Math.max(1, Math.max(width, height) / 1152);
  const w = Math.ceil(width / scale), h = Math.ceil(height / scale);
  const stride = (w + 1) * 4;
  const sums = new Float64Array((h + 1) * stride);
  for (let y = 0; y < height; y++) {
    if (y % 32 === 0 && due()) await pause(0.04 * y / height);
    const row = (1 + Math.floor(y / scale)) * stride;
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
      const i = row + (1 + Math.floor(x / scale)) * 4;
      const a = data[p + 3];
      sums[i] += a * data[p];
      sums[i + 1] += a * data[p + 1];
      sums[i + 2] += a * data[p + 2];
      sums[i + 3] += a;
    }
  }
  for (let i = stride + 4; i < sums.length; i++) {
    if (i % stride >= 4) sums[i] += sums[i - 4] + sums[i - stride] - sums[i - stride - 4];
  }
  return (x, y, radius, rgb) => {
    // Pixel coordinates refer to centres, integral indices to cell boundaries.
    x += 0.5;
    y += 0.5;
    const x0 = Math.max(0, Math.floor((x - radius) / scale)) * 4;
    const x1 = Math.min(w, Math.ceil((x + radius) / scale)) * 4;
    const y0 = Math.max(0, Math.floor((y - radius) / scale)) * stride;
    const y1 = Math.min(h, Math.ceil((y + radius) / scale)) * stride;
    if (x0 >= x1 || y0 >= y1) return false;
    const sum = c => sums[y1 + x1 + c] - sums[y0 + x1 + c] - sums[y1 + x0 + c] + sums[y0 + x0 + c];
    const a = sum(3);
    if (!a) return false;
    const r = sum(0) / a, g = sum(1) / a, b = sum(2) / a;
    const luma = r * 0.27 + g * 0.63 + b * 0.10;
    const value = (luma - 128) * style.contrast + 128 + style.lift;
    const warm = style.warmth * (style.warmth < 0 ? 1.2 - luma / 255 : 0.25 + luma / 255);
    const midtone = unit(luma * (255 - luma) / 16256);
    const rose = midtone * Math.min(5, Math.max(0, style.warmth));
    rgb[0] = value + (r - luma) * style.saturation + warm + rose;
    rgb[1] = value + (g - luma) * style.saturation + warm * 0.15 + midtone * Math.max(0, -style.warmth) * 0.45;
    rgb[2] = value + (b - luma) * style.saturation - warm + rose * 0.85;
    return true;
  };
}

// Encode the tangent as a doubled angle so opposite directions agree. RGB
// derivatives also detect edges between petals of equal luminance.
function gradient(sample, x, y, step, blur, out, i, colors) {
  const [a, b, c, d] = colors;
  if (!sample(x - step, y, blur, a) || !sample(x + step, y, blur, b) ||
      !sample(x, y - step, blur, c) || !sample(x, y + step, blur, d)) {
    out[i] = out[i + 1] = out[i + 2] = 0;
    return;
  }
  let xx = 0, xy = 0, yy = 0;
  for (let channel = 0; channel < 3; channel++) {
    const dx = b[channel] - a[channel], dy = d[channel] - c[channel];
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  out[i] = yy - xx;
  out[i + 1] = -2 * xy;
  out[i + 2] = xx + yy;
}

// A low-resolution tensor field keeps neighbouring strokes aligned. Its trace
// measures local contrast even where multiple contours meet (e.g. eye corners).
async function buildGuide(sample, width, height, due, pause) {
  const step = Math.max(1, Math.max(width, height) / 320);
  const stride = (Math.ceil(width / step) + 1) * 3;
  const rows = Math.ceil(height / step) + 1;
  const grid = new Float32Array(rows * stride);
  const colors = [[], [], [], []];
  for (let row = 0; row < rows; row++) {
    if (due()) await pause(0.04 + 0.04 * row / rows);
    for (let col = 0; col < stride / 3; col++) {
      gradient(sample, col * step, row * step, step, step * 0.65, grid, row * stride + col * 3, colors);
    }
  }
  const local = [], guide = [];
  return (x, y, radius, target) => {
    const gx = x / step, gy = y / step;
    const i = Math.floor(gy) * stride + Math.floor(gx) * 3;
    const u = gx - Math.floor(gx), v = gy - Math.floor(gy);
    for (let c = 0; c < 3; c++) {
      const j = i + c;
      guide[c] = (1 - v) * ((1 - u) * grid[j] + u * grid[j + 3]) +
        v * ((1 - u) * grid[j + stride] + u * grid[j + stride + 3]);
    }
    gradient(sample, x, y, radius * 0.75, radius * 0.4, local, 0, colors);
    const weight = Math.min(0.8, step / radius) * (local[2] + 360) / (guide[2] + 360);
    const tx = local[0] + weight * guide[0], ty = local[1] + weight * guide[1];
    const energy = local[2] + weight * guide[2];
    const coherence = Math.sqrt(tx * tx + ty * ty) / (energy + 160);
    target.structure = unit(Math.sqrt(energy) / 85);
    target.focus = unit((Math.sqrt(guide[2]) - 8) / 54);
    // In flat paint, let broad sweeps continue across nearby dabs.
    const flow = 1.1 + 0.77 * Math.sin(gx * 0.061 + gy * 0.033) + 0.48 * Math.cos(gy * 0.072 - gx * 0.02);
    const bias = (1 - coherence) * (energy + 160);
    return 0.5 * Math.atan2(ty + bias * Math.sin(flow * 2), tx + bias * Math.cos(flow * 2)) +
      (target.random() - 0.5) * (0.16 + 0.75 * (1 - coherence));
  };
}

// Rasterize a curved ribbon in brush-local coordinates. A bristle carries its
// pigment along the entire stroke. Only the canvas tooth varies per pixel.
function paintStroke(target, x, y, r, angle, color, opacity) {
  const { width, height, pixels, relief, random, style, texture } = target;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const focus = target.focus;
  const length = r * style.length * (0.90 + random() * 0.72) * (1 - 0.38 * focus);
  const bend = (random() - 0.5) * (0.84 - 0.56 * focus);
  const slant = (random() - 0.5) * 0.45;
  r *= 1 - 0.24 * focus;
  const rx = Math.abs(cos) * length + Math.abs(sin) * r * 1.7;
  const ry = Math.abs(sin) * length + Math.abs(cos) * r * 1.7;
  const x0 = Math.max(0, Math.floor(x - rx)), x1 = Math.min(width - 1, Math.ceil(x + rx));
  const y0 = Math.max(0, Math.floor(y - ry)), y1 = Math.min(height - 1, Math.ceil(y + ry));
  // Small accents tint the underlying paint without cutting pits into it.
  const body = unit(r / (target.pixelScale * 4));
  const { hairs, tufts } = target;
  const count = Math.min(hairs.length - 1, Math.ceil(r * 1.8) + 2);
  // Correlate groups of bristles, keeping fine grooves inside each tuft.
  const groups = Math.ceil(Math.sqrt(count));
  for (let i = 0; i <= groups; i++) tufts[i] = random() - 0.5;
  for (let i = 0; i <= count; i++) {
    const f = i * groups / count, j = Math.min(groups - 1, Math.floor(f));
    hairs[i] = (random() - 0.5) * 0.8 + (tufts[j] + (tufts[j + 1] - tufts[j]) * (f - j)) * 0.6;
  }
  const tint = (random() - 0.5) * 12, warmth = (random() - 0.5) * 9;
  const dry = style.dry * texture * (0.5 + 0.5 * body);
  const softness = style.softness;
  const load = (0.55 + random() * 0.45) * (0.52 + unit(color[1] / 255)) * (0.32 + target.structure);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0, i = py * width + x0; px <= x1; px++, i++) {
      const u = ((px - x) * cos + (py - y) * sin) / length;
      if (Math.abs(u) >= 1 || !pixels[i * 4 + 3]) continue;
      const v = ((py - y) * cos - (px - x) * sin) / r - bend * u * u;
      if (Math.abs(v) >= 1) continue;
      const f = (v + 1) * 0.5 * count, j = Math.floor(f);
      const hair = hairs[j] + (hairs[j + 1] - hairs[j]) * (f - j);
      const tip = Math.abs(u) + slant * u * v - dry * hair * 0.18;
      const edge = 1 - v * v * (softness + (1 - softness) * v * v) - tip * tip * tip * tip;
      if (edge <= 0) continue;
      let noise = Math.imul(i + 1, 0x9e3779b1);
      noise ^= noise >>> 16;
      const tooth = (Math.imul(noise, 0x85ebca6b) >>> 0) / 4294967296 - 0.5;
      const bristles = dry * (hair * 1.65 + tooth * 0.6 - 0.5);
      const cover = opacity * unit(edge * (2.7 - softness * 1.6) + bristles) *
        unit(1 - dry * (0.5 - hair) * (0.42 + style.dry * 0.14));
      const light = (tint + texture * (hair * 17 + tooth * 4) * (0.6 + target.structure)) * (0.38 + 0.62 * body);
      const p = i * 4;
      pixels[p] += (color[0] + light + warmth - pixels[p]) * cover;
      pixels[p + 1] += (color[1] + light - pixels[p + 1]) * cover;
      pixels[p + 2] += (color[2] + light - warmth - pixels[p + 2]) * cover;
      const ridge = 0.52 + hair * 0.51 + 0.42 * unit(1 - Math.abs(edge - 0.28) * 4);
      relief[i] += (load * ridge * 130 - relief[i] * 0.76) * cover * body;
    }
  }
}

async function shade(target, source, amount, due, pause) {
  const { width, height, pixels, relief, style, texture } = target;
  const gain = style.relief * texture * 0.22;
  for (let i = 0; i < width * height; i++) {
    if (i % 65536 === 0 && due()) await pause(0.96 + 0.04 * i / (width * height));
    const p = i * 4;
    if (!pixels[p + 3]) continue;
    const left = i % width && pixels[p - 1] ? relief[i - 1] : relief[i];
    const up = i >= width && pixels[p - width * 4 + 3] ? relief[i - width] : relief[i];
    const light = (2 * relief[i] - left - up) * gain;
    for (let c = p; c < p + 3; c++) pixels[c] = source[c] + (pixels[c] + light - source[c]) * amount;
  }
}

export async function renderOilPainting(source, params = {}, checkpoint) {
  const { width, height, data } = source;
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1 || data.length !== width * height * 4) {
    throw new Error("Invalid RGBA image");
  }
  const pixels = new Uint8ClampedArray(data);
  const result = { width, height, data: pixels };
  const amount = limit(params.amount, 1);
  if (!amount) return result;
  const style = Object.prototype.hasOwnProperty.call(OIL_STYLES, params.style) ? OIL_STYLES[params.style] : OIL_STYLES.veil;
  const shuffle = randomStream(17381);
  const random = randomStream(1);
  let lastYield = Date.now();
  const due = () => checkpoint && Date.now() - lastYield >= 24;
  async function pause(progress) {
    await checkpoint(progress);
    lastYield = Date.now();
  }
  const sample = await colorSampler(source, style, due, pause);
  const tangent = await buildGuide(sample, width, height, due, pause);
  const target = {
    width, height, pixels, style, random, structure: 0, focus: 0,
    tufts: new Float32Array(32), hairs: new Float32Array(512),
    relief: new Uint8ClampedArray(width * height),
    pixelScale: Math.max(width, height) / 1100,
    texture: limit(params.texture, 0.65) * 1.5
  };
  const scale = target.pixelScale * style.size * (0.55 + limit(params.size, 0.5) * 0.9);
  const detail = limit(params.detail, 0.5);
  const radii = [38, 18, 8.5, 4, 1.85, 0.92];
  const rgb = [];
  for (let pass = 0; pass < radii.length; pass++) {
    const radius = Math.max(0.92, radii[pass] * scale);
    const spacing = Math.max(1, radius * (pass < 2 ? 1.18 : 1.05));
    const cols = Math.ceil(width / spacing), rows = Math.ceil(height / spacing);
    const order = new Uint32Array(cols * rows);
    for (let i = 0; i < order.length; i++) {
      const j = Math.floor(shuffle() * (i + 1));
      order[i] = order[j];
      order[j] = i;
    }
    const threshold = pass < 2 ? 0 : (pass - 1) * (6 - detail * 5);
    // Bound work between clock checks by brush area, especially on 4K canvases.
    const batch = Math.max(1, Math.min(256, Math.floor(65536 / (radius * radius))));
    for (let k = 0; k < order.length; k++) {
      if (k % batch === 0 && due()) {
        await pause(0.08 + 0.88 * (pass + k / order.length) / radii.length);
      }
      const id = order[k];
      // A changed bristle count or skipped stroke must not move later dabs.
      const seed = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(pass + 1, 0x85ebca6b);
      const x = Math.min(width - 1, Math.floor((id % cols + random(seed)) * spacing));
      const y = Math.min(height - 1, Math.floor((Math.floor(id / cols) + random()) * spacing));
      const p = (y * width + x) * 4;
      if (!pixels[p + 3] || !sample(x, y, radius * 0.31, rgb)) continue;
      const error = (Math.abs(rgb[0] - pixels[p]) + Math.abs(rgb[1] - pixels[p + 1]) + Math.abs(rgb[2] - pixels[p + 2])) / 3;
      if (error < threshold) continue;
      const angle = tangent(x, y, radius, target);
      const focus = target.focus;
      if (pass >= 2 && error < threshold + (1 - focus) * (pass - 1) * (9 - 6 * detail)) continue;
      const accent = pass < 3 ? 1 : 0.32 + 0.68 * unit(focus + detail * 0.3);
      const opacity = pass < 2 ? 0.87 : accent * (0.52 + 0.41 * unit(error / 45 + focus * 0.5));
      paintStroke(target, x, y, radius * (0.74 + random() * 0.52), angle, rgb, opacity);
    }
    if (radius <= 0.92) break;
  }
  await shade(target, data, amount, due, pause);
  return result;
}
