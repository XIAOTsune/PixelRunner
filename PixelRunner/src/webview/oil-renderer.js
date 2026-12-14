// Widths are relative to the long edge. Each pass paints into the preceding one.
export const OIL_STYLES = {
  frost:  { size: 1.13, length: 2.3, dry: 0.83, relief: 0.65, saturation: 0.70, warmth: -7, lift: 6, contrast: 1.06 },
  gold:   { size: 0.95, length: 1.3, dry: 0.46, relief: 1.35, saturation: 1.03, warmth: 11, lift: -5, contrast: 1.04 },
  linen:  { size: 1.06, length: 1.7, dry: 0.48, relief: 0.80, saturation: 0.69, warmth: 6, lift: 15, contrast: 0.90 },
  veil:   { size: 0.87, length: 2.0, dry: 0.30, relief: 0.42, saturation: 0.78, warmth: 6, lift: 4, contrast: 0.96 }
};

const unit = x => Math.min(1, Math.max(0, x));
const limit = (value, fallback) => Number.isFinite(value) ? unit(value / 100) : fallback;

function randomStream(seed) {
  return () => {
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
    const x0 = Math.max(0, Math.floor((x - radius) / scale)) * 4;
    const x1 = Math.min(w, Math.floor((x + radius) / scale) + 1) * 4;
    const y0 = Math.max(0, Math.floor((y - radius) / scale)) * stride;
    const y1 = Math.min(h, Math.floor((y + radius) / scale) + 1) * stride;
    if (x0 >= x1 || y0 >= y1) return false;
    const sum = c => sums[y1 + x1 + c] - sums[y0 + x1 + c] - sums[y1 + x0 + c] + sums[y0 + x0 + c];
    const a = sum(3);
    if (!a) return false;
    const r = sum(0) / a, g = sum(1) / a, b = sum(2) / a;
    const luma = r * 0.27 + g * 0.63 + b * 0.10;
    const value = (luma - 128) * style.contrast + 128 + style.lift;
    const warm = style.warmth * (style.warmth < 0 ? 1.2 - luma / 255 : 0.25 + luma / 255);
    rgb[0] = value + (r - luma) * style.saturation + warm;
    rgb[1] = value + (g - luma) * style.saturation + warm * 0.15;
    rgb[2] = value + (b - luma) * style.saturation - warm;
    return true;
  };
}

// Estimate the local tangent from colour differences across the stroke. Using
// all three channels keeps petal boundaries with equal luminance visible.
function tangent(sample, x, y, radius, random, stroke) {
  const a = [], b = [], c = [], d = [];
  const step = radius * 0.64, blur = radius * 0.46;
  if (!sample(x - step, y, blur, a) || !sample(x + step, y, blur, b) ||
      !sample(x, y - step, blur, c) || !sample(x, y + step, blur, d)) return random() * Math.PI;
  let xx = 0, xy = 0, yy = 0;
  for (let i = 0; i < 3; i++) {
    const dx = b[i] - a[i], dy = d[i] - c[i];
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  stroke.structure = unit(Math.sqrt(xx + yy) / 75);
  const jitter = 0.13 + 2.8 / (1 + (xx + yy) / 140);
  return 0.5 * Math.atan2(-2 * xy, yy - xx) + (random() - 0.5) * jitter;
}

// Rasterize a curved ribbon in brush-local coordinates. A bristle carries its
// pigment along the entire stroke. Only the canvas tooth varies per pixel.
function paintStroke(target, x, y, r, angle, color, opacity) {
  const { width, height, pixels, relief, random, style, texture } = target;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const length = r * style.length * (0.74 + random() * 0.66);
  const bend = (random() - 0.5) * 1.3;
  const rx = Math.abs(cos) * length + Math.abs(sin) * r * 1.7;
  const ry = Math.abs(sin) * length + Math.abs(cos) * r * 1.7;
  const x0 = Math.max(0, Math.floor(x - rx)), x1 = Math.min(width - 1, Math.ceil(x + rx));
  const y0 = Math.max(0, Math.floor(y - ry)), y1 = Math.min(height - 1, Math.ceil(y + ry));
  const hairs = target.hairs;
  const count = Math.min(hairs.length - 1, Math.ceil(r * 1.8) + 2);
  for (let i = 0; i <= count; i++) hairs[i] = random() - 0.5;
  const tint = (random() - 0.5) * 12, warmth = (random() - 0.5) * 9;
  const dry = style.dry * texture;
  const load = (0.55 + random() * 0.45) * (0.52 + unit(color[1] / 255)) * (0.32 + target.structure);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0, i = py * width + x0; px <= x1; px++, i++) {
      const u = ((px - x) * cos + (py - y) * sin) / length;
      if (Math.abs(u) >= 1 || !pixels[i * 4 + 3]) continue;
      const v = ((py - y) * cos - (px - x) * sin) / r - bend * u * u;
      const edge = 1 - v * v - u * u * u * u;
      if (edge <= 0) continue;
      const f = (v + 1) * 0.5 * count, j = Math.floor(f);
      const hair = hairs[j] + (hairs[j + 1] - hairs[j]) * (f - j);
      let noise = Math.imul(i + 1, 0x9e3779b1);
      noise ^= noise >>> 16;
      const tooth = (Math.imul(noise, 0x85ebca6b) >>> 0) / 4294967296 - 0.5;
      const cover = opacity * unit(edge * 2.45 + dry * (hair + tooth * 0.72 - 0.28)) * (1 - dry * (0.5 - hair) * 0.37);
      const light = tint + texture * (hair * 16 + tooth * 5) * (0.6 + target.structure);
      const p = i * 4;
      pixels[p] += (color[0] + light + warmth - pixels[p]) * cover;
      pixels[p + 1] += (color[1] + light - pixels[p + 1]) * cover;
      pixels[p + 2] += (color[2] + light - warmth - pixels[p + 2]) * cover;
      const ridge = 0.52 + hair * 0.51 + (edge < 0.38 ? 0.29 : 0);
      relief[i] += (load * ridge * 130 - relief[i] * 0.76) * cover;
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
  const random = randomStream(17381);
  let lastYield = Date.now();
  const due = () => checkpoint && Date.now() - lastYield >= 24;
  async function pause(progress) {
    await checkpoint(progress);
    lastYield = Date.now();
  }
  const sample = await colorSampler(source, style, due, pause);
  const target = { width, height, pixels, style, random, relief: new Uint8ClampedArray(width * height),
    texture: limit(params.texture, 0.65) * 1.5, hairs: new Float32Array(512) };
  const scale = Math.max(width, height) / 1100 * style.size * (0.55 + limit(params.size, 0.5) * 0.9);
  const detail = limit(params.detail, 0.5);
  const radii = [38, 18, 8.5, 4, 1.85, 0.92];
  const rgb = [];
  for (let pass = 0; pass < radii.length; pass++) {
    const radius = Math.max(0.92, radii[pass] * scale);
    const spacing = Math.max(1, radius * (pass < 2 ? 1.18 : 1.05));
    const cols = Math.ceil(width / spacing), rows = Math.ceil(height / spacing);
    const order = new Uint32Array(cols * rows);
    for (let i = 0; i < order.length; i++) {
      const j = Math.floor(random() * (i + 1));
      order[i] = order[j];
      order[j] = i;
    }
    const threshold = pass < 2 ? 0 : (pass - 1) * (9 - detail * 7);
    // Bound work between clock checks by brush area, especially on 4K canvases.
    const batch = Math.max(1, Math.min(256, Math.floor(65536 / (radius * radius))));
    for (let k = 0; k < order.length; k++) {
      if (k % batch === 0 && due()) {
        await pause(0.04 + 0.92 * (pass + k / order.length) / radii.length);
      }
      const id = order[k];
      const x = Math.min(width - 1, Math.floor((id % cols + random()) * spacing));
      const y = Math.min(height - 1, Math.floor((Math.floor(id / cols) + random()) * spacing));
      const p = (y * width + x) * 4;
      if (!pixels[p + 3] || !sample(x, y, radius * 0.37, rgb)) continue;
      const error = (Math.abs(rgb[0] - pixels[p]) + Math.abs(rgb[1] - pixels[p + 1]) + Math.abs(rgb[2] - pixels[p + 2])) / 3;
      if (error < threshold) continue;
      target.structure = 0.5;
      const angle = tangent(sample, x, y, radius, random, target);
      if (pass > 2 && error < threshold + (1 - target.structure) * 17) continue;
      const opacity = pass < 2 ? 0.86 : 0.45 + 0.43 * unit((error - threshold) / 40);
      paintStroke(target, x, y, radius * (0.74 + random() * 0.52), angle, rgb, opacity);
    }
    if (radius <= 0.92) break;
  }
  await shade(target, data, amount, due, pause);
  return result;
}
