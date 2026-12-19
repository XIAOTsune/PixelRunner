// Widths are relative to the long edge. Each pass paints into the preceding one.
export const OIL_STYLES = {
  frost:  { size: 1.13, length: 2.75, dry: 1.0, softness: 0.22, relief: 0.75, saturation: 0.62, warmth: -17, lift: 6, contrast: 1.06 },
  gold:   { size: 0.95, length: 1.3, dry: 0.38, softness: 0.13, relief: 1.50, saturation: 1.03, warmth: 11, lift: -5, contrast: 1.04 },
  linen:  { size: 1.06, length: 1.7, dry: 0.52, softness: 0.95, relief: 0.70, saturation: 0.69, warmth: 6, lift: 15, contrast: 0.90 },
  veil:   { size: 0.87, length: 2.0, dry: 0.30, softness: 0.72, relief: 0.42, saturation: 0.83, warmth: 5, lift: 5, contrast: 0.99 },
  nocturne: { size: 1.20, length: 2.45, dry: 0.47, softness: 0.13, relief: 1.24 }
};

const unit = x => Math.min(1, Math.max(0, x));
const limit = (value, fallback) => Number.isFinite(value) ? unit(value / 100) : fallback;

const lerp = (a, b, t) => t === 1 ? b : a + (b - a) * t;

// A gentle shared palette. Keep whites neutral and temper saturated paint
// without losing the hue of the sampled pigment.
const naturalPalette = { contrast: 0.94, lift: 2, saturation: 0.86, warmth: 4 };

function randomStream(seed) {
  return (reset) => {
    if (reset !== undefined) seed = reset || 1;
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

// Keep a low key even on bright sources. Anchoring the white point partly to
// absolute luminance avoids stretching a nearly uniform image into black/white.
function nocturnePalette(histogram) {
  const total = histogram.reduce((sum, a) => sum + a, 0);
  function percentile(fraction) {
    let count = 0;
    for (let i = 0; i < histogram.length; i++) {
      count += histogram[i];
      if (count >= total * fraction) return i;
    }
    return 255;
  }
  const black = percentile(0.45) * 0.36;
  const white = 100 + percentile(0.99) * 0.57;
  const lut = new Float32Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = unit((i - black) / (white - black));
    const ice = unit(t * 3) * unit((0.86 - t) * 4);
    const gold = unit((t - 0.65) * 6) * unit((1 - t) * 6);
    const value = 14 + 19 * i / 255 + 220 * t ** 2.24;
    lut[i * 4] = value + 3 - ice * 9 + gold * 31;
    lut[i * 4 + 1] = value + ice * 2 + gold * 5;
    lut[i * 4 + 2] = value - 3 + ice * 9 - gold * 41;
    lut[i * 4 + 3] = 0.05 + 0.17 * ice + 0.12 * gold;
  }
  return lut;
}

// A bounded summed-area table gives alpha-weighted pigment samples at any brush
// scale. Hidden RGB must never leak into the edge of transparent artwork.
async function colorSampler({ width, height, data }, style, strength, pixels, due, pause) {
  const scale = Math.max(1, Math.max(width, height) / 1152);
  const w = Math.ceil(width / scale), h = Math.ceil(height / scale);
  const stride = (w + 1) * 4;
  const histogram = strength && style === OIL_STYLES.nocturne ? new Float64Array(256) : null;
  const sums = new Float64Array((h + 1) * stride);
  for (let y = 0; y < height; y++) {
    if (y % 32 === 0 && due()) await pause(0.04 * y / height);
    const row = (1 + Math.floor(y / scale)) * stride;
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
      const i = row + (1 + Math.floor(x / scale)) * 4;
      const a = data[p + 3];
      if (histogram) histogram[Math.round(data[p] * 0.27 + data[p + 1] * 0.63 + data[p + 2] * 0.10)] += a;
      sums[i] += a * data[p];
      sums[i + 1] += a * data[p + 1];
      sums[i + 2] += a * data[p + 2];
      sums[i + 3] += a;
    }
  }
  for (let row = stride; row < sums.length; row += stride) {
    for (let i = row + 4; i < row + stride; i++) {
      sums[i] += sums[i - 4] + sums[i - stride] - sums[i - stride - 4];
    }
  }
  const palette = histogram && nocturnePalette(histogram);
  if (palette) {
    // Tint the ground too, so sparse cutouts keep their brightness even when
    // no stroke lands on them. Leave hidden colour and alpha unchanged.
    for (let p = 0; p < pixels.length; p += 4) {
      if (p % 262144 === 0 && due()) await pause(0.04);
      if (!pixels[p + 3]) continue;
      const j = Math.round(data[p] * 0.27 + data[p + 1] * 0.63 + data[p + 2] * 0.10) * 4;
      for (let c = 0; c < 3; c++) pixels[p + c] = lerp(data[p + c], palette[j + c], strength);
    }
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
    // Single-cell dabs in the final pass can read the original byte values.
    if (!strength && scale === 1 && x1 - x0 === 4 && y1 - y0 === stride) {
      const p = y0 / stride * width * 4 + x0;
      if (!data[p + 3]) return false;
      rgb[0] = data[p]; rgb[1] = data[p + 1]; rgb[2] = data[p + 2];
      return true;
    }
    // A tangent samples four rectangles per dab. Compute the corners once
    // without allocating a channel closure on each sample.
    const br = y1 + x1, tr = y0 + x1, bl = y1 + x0, tl = y0 + x0;
    const a = sums[br + 3] - sums[tr + 3] - sums[bl + 3] + sums[tl + 3];
    if (!a) return false;
    const r = (sums[br] - sums[tr] - sums[bl] + sums[tl]) / a;
    const g = (sums[br + 1] - sums[tr + 1] - sums[bl + 1] + sums[tl + 1]) / a;
    const b = (sums[br + 2] - sums[tr + 2] - sums[bl + 2] + sums[tl + 2]) / a;
    // Grade the pigment before painting. Even at zero strength the brush
    // still mixes neighbouring colours, deposits relief and catches light.
    if (!strength) {
      rgb[0] = r;
      rgb[1] = g;
      rgb[2] = b;
      return true;
    }
    const luma = r * 0.27 + g * 0.63 + b * 0.10;
    if (palette) {
      const j = Math.round(luma) * 4, chroma = palette[j + 3];
      rgb[0] = palette[j] + (r - luma) * chroma;
      rgb[1] = palette[j + 1] + (g - luma) * chroma;
      rgb[2] = palette[j + 2] + (b - luma) * chroma;
    } else {
      const value = (luma - 128) * style.contrast + 128 + style.lift;
      const midtone = unit(luma * (255 - luma) / 16256);
      const warm = style.warmth * (style === naturalPalette ? midtone : style.warmth < 0 ? 1.2 - luma / 255 : 0.25 + luma / 255);
      const rose = midtone * Math.min(5, Math.max(0, style.warmth));
      rgb[0] = value + (r - luma) * style.saturation + warm + rose;
      rgb[1] = value + (g - luma) * style.saturation + warm * 0.15 + midtone * Math.max(0, -style.warmth) * 0.45;
      rgb[2] = value + (b - luma) * style.saturation - warm + rose * 0.85;
    }
    if (strength < 1) {
      rgb[0] = lerp(r, rgb[0], strength);
      rgb[1] = lerp(g, rgb[1], strength);
      rgb[2] = lerp(b, rgb[2], strength);
    }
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

// Dense fine contours (fabric, foliage) compete with isolated lines. Measure
// their neighbourhood on the small guide, independently of canvas resolution.
function brushFields(grid, cols, rows, detail) {
  const stride = cols + 1;
  const sums = new Float64Array(stride * (rows + 1));
  for (let y = 0; y < rows; y++) {
    let sum = 0;
    for (let x = 0; x < cols; x++) {
      sum += unit((Math.sqrt(grid[3 * (y * cols + x) + 2]) - 24) / 72);
      sums[(y + 1) * stride + x + 1] = sum + sums[y * stride + x + 1];
    }
  }
  const density = new Float32Array(cols * rows);
  const scale = new Float32Array(cols * rows);
  function mean(x, y, radius) {
    const top = Math.max(0, y - radius), bottom = Math.min(rows, y + radius + 1);
    const left = Math.max(0, x - radius), right = Math.min(cols, x + radius + 1);
    const mass = sums[bottom * stride + right] - sums[bottom * stride + left] -
      sums[top * stride + right] + sums[top * stride + left];
    return mass / ((right - left) * (bottom - top));
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      density[i] = unit((mean(x, y, 10) - 0.26) / 0.36);
      // A narrow feature can lie between two strong gradients. Include its
      // neighbours, but group repeated marks unless fine detail is requested.
      const edge = unit((Math.sqrt(grid[i * 3 + 2]) - 7) / 52);
      const fine = unit(edge * 0.6 + mean(x, y, 1) * 1.55);
      const priority = fine * (1 - density[i] * (1 - detail));
      scale[i] = 1.16 - priority * (0.38 + 0.34 * detail);
    }
  }
  return { density, scale };
}

// A broader derivative follows changes in shading even when an individual
// stroke sees almost no contrast. Limit each vote before smoothing so a bright
// rim cannot dictate the direction on both sides of a fold.
function smoothFlow(field, cols, rows) {
  const flow = new Float32Array(field.length);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let tx = 0, ty = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(rows - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(cols - 1, x + 1); u++) {
          const j = (v * cols + u) * 2;
          const weight = (x === u ? 2 : 1) * (y === v ? 2 : 1);
          tx += field[j] * weight;
          ty += field[j + 1] * weight;
        }
      }
      const i = (y * cols + x) * 2;
      flow[i] = tx / 16;
      flow[i + 1] = ty / 16;
    }
  }
  return flow;
}

// A low-resolution tensor field keeps neighbouring strokes aligned. Its trace
// measures local contrast even where multiple contours meet (e.g. eye corners).
async function buildGuide(sample, width, height, detail, follow, due, pause) {
  const step = Math.max(1, Math.max(width, height) / 320);
  const stride = (Math.ceil(width / step) + 1) * 3;
  const rows = Math.ceil(height / step) + 1;
  const grid = new Float32Array(rows * stride);
  const cols = stride / 3;
  const votes = follow ? new Float32Array(rows * cols * 2) : null;
  const broad = [];
  const colors = [[], [], [], []];
  for (let row = 0; row < rows; row++) {
    if (due()) await pause(0.04 + 0.04 * row / rows);
    for (let col = 0; col < cols; col++) {
      const x = col * step, y = row * step, i = row * cols + col;
      gradient(sample, x, y, step, step * 0.65, grid, i * 3, colors);
      if (votes) {
        gradient(sample, x, y, step * 3.5, step * 2, broad, 0, colors);
        for (let c = 0; c < 2; c++) {
          votes[i * 2 + c] = 0.72 * broad[c] / (broad[2] + 80) + 0.28 * grid[i * 3 + c] / (grid[i * 3 + 2] + 100);
        }
      }
    }
  }
  const flow = votes && smoothFlow(votes, cols, rows);
  const { density, scale } = brushFields(grid, cols, rows, detail);
  function brushSize(x, y) {
    const gx = x / step, gy = y / step;
    const i = Math.floor(gy) * cols + Math.floor(gx);
    const u = gx - Math.floor(gx), v = gy - Math.floor(gy);
    return lerp(lerp(scale[i], scale[i + 1], u), lerp(scale[i + cols], scale[i + cols + 1], u), v);
  }
  // Project the tangent at each end onto the stroke normal. Doubled angles
  // make the signed turn continuous when the tangent wraps through 180°.
  function turn(x, y, dx, dy) {
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    const j = (Math.round(y / step) * cols + Math.round(x / step)) * 2;
    const tx = flow[j], ty = flow[j + 1];
    return (ty * dx - tx * dy) * unit(0.5 + tx * dx + ty * dy);
  }
  function curve(x, y, cos, sin, length, radius, bend) {
    if (!flow || length < step) return bend;
    const dx = cos * cos - sin * sin, dy = 2 * cos * sin;
    const u = cos * length * 0.65, v = sin * length * 0.65;
    const change = turn(x + u, y + v, dx, dy) - turn(x - u, y - v, dx, dy);
    const arc = Math.max(-0.46, Math.min(0.46, change * length / (5.2 * radius)));
    return lerp(bend, arc, follow * unit(length / step - 1) * 0.83);
  }
  const local = [], guide = [];
  function tangent(x, y, radius, target, knife = false) {
    const gx = x / step, gy = y / step;
    const i = Math.floor(gy) * stride + Math.floor(gx) * 3;
    const u = gx - Math.floor(gx), v = gy - Math.floor(gy);
    for (let c = 0; c < 3; c++) {
      const j = i + c;
      guide[c] = (1 - v) * ((1 - u) * grid[j] + u * grid[j + 3]) +
        v * ((1 - u) * grid[j + stride] + u * grid[j + stride + 3]);
    }
    // A blade spans several brush strokes. Average their doubled angles so
    // fine texture cannot turn a long stroke across the main contour.
    if (knife) {
      const cx = Math.round(gx), cy = Math.round(gy);
      let n = 1;
      for (let row = Math.max(0, cy - 2); row <= Math.min(rows - 1, cy + 2); row++) {
        for (let col = Math.max(0, cx - 2); col <= Math.min(stride / 3 - 1, cx + 2); col++) {
          const j = row * stride + col * 3;
          for (let c = 0; c < 3; c++) guide[c] += grid[j + c];
          n++;
        }
      }
      for (let c = 0; c < 3; c++) guide[c] /= n;
    }
    gradient(sample, x, y, radius * 0.75, radius * 0.4, local, 0, colors);
    const weight = (knife ? 2.2 : Math.min(0.8, step / radius)) * (local[2] + 360) / (guide[2] + 360);
    const tx = local[0] + weight * guide[0], ty = local[1] + weight * guide[1];
    const energy = local[2] + weight * guide[2];
    const coherence = Math.sqrt(tx * tx + ty * ty) / (energy + 160);
    target.coherence = coherence;
    target.structure = unit(Math.sqrt(energy) / 85);
    target.density = density[i / 3];
    target.focus = unit((Math.sqrt(guide[2]) - 8) / 54);
    // In flat paint, let broad sweeps continue across nearby dabs.
    const sweep = 1.1 + 0.77 * Math.sin(gx * 0.061 + gy * 0.033) + 0.48 * Math.cos(gy * 0.072 - gx * 0.02);
    const bias = (1 - coherence) * (energy + 160);
    let ax = Math.cos(sweep * 2), ay = Math.sin(sweep * 2);
    let lock = 0;
    if (flow) {
      const j = i / 3 * 2, k = j + cols * 2;
      const fx = lerp(lerp(flow[j], flow[j + 2], u), lerp(flow[k], flow[k + 2], u), v);
      const fy = lerp(lerp(flow[j + 1], flow[j + 3], u), lerp(flow[k + 1], flow[k + 3], u), v);
      lock = follow * unit(Math.sqrt(fx * fx + fy * fy) * 1.75);
      ax = ax * (1 - lock) + follow * fx * 2;
      ay = ay * (1 - lock) + follow * fy * 2;
    }
    target.alignment = Math.max(lock, coherence * target.structure);
    return 0.5 * Math.atan2(ty + bias * ay, tx + bias * ax) +
      (target.random() - 0.5) * (0.16 + 0.75 * (1 - coherence)) * (1 - 0.69 * lock);
  }
  return { tangent, brushSize, curve };
}

// Break contours in patches spanning several dabs. Keep small lights on dark
// ground and junctions, where several edges compete for the brush direction.
function lostEdge(target, x, y, light, scale, broad) {
  const lamp = unit((light - 90) / 85) * unit((75 - broad) / 45);
  const corner = target.focus * (1 - target.coherence) * (1 - target.density);
  const u = x / scale, v = y / scale;
  const patch = 0.52 + 0.44 * Math.sin(0.068 * u + 0.037 * v) +
    0.38 * Math.sin(0.085 * v - 0.029 * u) + 0.22 * Math.cos(0.14 * u - 0.1 * v);
  return unit(patch + 0.64 * target.density) * (1 - lamp) * (1 - corner);
}

// Rasterize a curved ribbon in brush-local coordinates. A bristle carries its
// pigment along the entire stroke. Only the canvas tooth varies per pixel.
function paintStroke(target, x, y, r, angle, color, opacity, accent) {
  const { width, height, pixels, relief, random, style, texture } = target;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const focus = target.focus;
  // Pull a fine point along continuous lines instead of stamping separate
  // flecks on rims, eyelashes and strands of hair.
  const pull = accent * target.coherence ** 2 * target.structure;
  const length = (1 + pull * 0.88) * r * style.length * (0.90 + random() * 0.72) * (1 - 0.38 * focus);
  const bend = target.curve(x, y, cos, sin, length, r, (random() - 0.5) * (0.84 - 0.56 * focus));
  const slant = (random() - 0.5) * 0.45;
  r *= (1 - 0.24 * focus) * (1 - 0.16 * pull);
  // For |u| < 1 and |v| < 1 the across distance is at most r * (1 + |bend|).
  // Round inward to the first/last pixel centers inside that bound.
  const span = r * (1 + Math.abs(bend));
  const rx = Math.abs(cos) * length + Math.abs(sin) * span;
  const ry = Math.abs(sin) * length + Math.abs(cos) * span;
  const x0 = Math.max(0, Math.ceil(x - rx)), x1 = Math.min(width - 1, Math.floor(x + rx));
  const y0 = Math.max(0, Math.ceil(y - ry)), y1 = Math.min(height - 1, Math.floor(y + ry));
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
  // Load some of the existing paint at the heel. Carry it along the tufts,
  // fading towards the tip. Never pick up invisible RGB at a cutout edge.
  const heelX = Math.round(x - cos * length * 0.62), heelY = Math.round(y - sin * length * 0.62);
  const heel = (heelY * width + heelX) * 4;
  const mix = heelX < 0 || heelX >= width || heelY < 0 || heelY >= height ? 0 :
    body * pixels[heel + 3] / 255 * (0.46 - 0.24 * focus);
  const red = mix ? (pixels[heel] - color[0]) * mix : 0;
  const green = mix ? (pixels[heel + 1] - color[1]) * mix : 0;
  const blue = mix ? (pixels[heel + 2] - color[2]) * mix : 0;
  const visibility = style === OIL_STYLES.nocturne ? 0.24 + 0.76 * unit(color[1] / 87) : 1;
  const tint = (random() - 0.5) * 12, warmth = (random() - 0.5) * 9;
  const dry = style.dry * texture * (0.5 + 0.5 * body);
  const softness = style.softness;
  // In dark passages let the rim of the broad underpainting catch the light
  // without brightening the pigment or adding fine grains across the surface.
  const rim = (1 - visibility) * unit(r / (12 * target.pixelScale));
  // A tilted brush pushes a bank of wet paint towards one shoulder. The
  // smallest accents only tint the surface, leaving the broad relief intact.
  const side = slant < 0 ? -1 : 1;
  const pressure = target.paste * body * (1 - 0.72 * focus) * visibility;
  const load = (0.55 + random() * 0.45) * (0.52 + unit(color[1] / 255)) * (0.32 + target.structure);
  const edgeGain = 2.7 - softness * 1.6, dryGain = 0.42 + style.dry * 0.14;
  const structure = 0.6 + target.structure, lightGain = 0.38 + 0.62 * body;
  const pigment = body * texture, tintStrength = target.tintStrength;
  if (target.kernel) return target.kernel.paint(
    pixels.byteOffset, target.relief.byteOffset, hairs.byteOffset, width, x0, x1, y0, y1, x, y, cos, sin,
    length, r, bend, span, count, slant, dry, softness, opacity, edgeGain, dryGain, tint, texture, structure,
    lightGain, visibility, warmth, pigment, tintStrength, color[0], color[1], color[2], red, green, blue,
    rim, target.thickness, load, pressure, side, body);
  for (let py = y0; py <= y1; py++) {
    const along = (py - y) * sin, across = (py - y) * cos;
    for (let px = x0, i = py * width + x0; px <= x1; px++, i++) {
      const u = ((px - x) * cos + along) / length;
      if (Math.abs(u) >= 1) continue;
      const v = (across - (px - x) * sin) / r - bend * u * u;
      if (Math.abs(v) >= 1 || !pixels[i * 4 + 3]) continue;
      const f = (v + 1) * 0.5 * count, j = Math.floor(f);
      const hair = hairs[j] + (hairs[j + 1] - hairs[j]) * (f - j);
      const tip = Math.abs(u) + slant * u * v - dry * hair * 0.18;
      const taper = tip * tip * tip * tip;
      const edge = 1 - v * v * (softness + (1 - softness) * v * v) - taper;
      if (edge <= 0) continue;
      let noise = Math.imul(i + 1, 0x9e3779b1);
      noise ^= noise >>> 16;
      const tooth = (Math.imul(noise, 0x85ebca6b) >>> 0) / 4294967296 - 0.5;
      const bristles = dry * (hair * 1.65 + tooth * 0.6 - 0.5);
      const cover = opacity * unit(edge * edgeGain + bristles) * unit(1 - dry * (0.5 - hair) * dryGain);
      if (!cover) continue;
      const light = (tint + texture * (hair * 17 + tooth * 4) * structure) * lightGain * visibility;
      const p = i * 4;
      const drag = (1 - u) * (0.36 + hair * 0.36);
      const tone = (warmth + pigment * (hair * 12 + v * 6)) * visibility * tintStrength;
      pixels[p] += (color[0] + light + tone + drag * red - pixels[p]) * cover;
      pixels[p + 1] += (color[1] + light + drag * green - pixels[p + 1]) * cover;
      pixels[p + 2] += (color[2] + light - tone + drag * blue - pixels[p + 2]) * cover;
      const ridge = 0.52 + hair * 0.51 + 0.42 * unit(1 - Math.abs(edge - 0.28) * 4);
      let lip = 0;
      if (rim) {
        lip = 85 * rim * unit(1 - Math.abs(edge - 0.38 - hair * 0.08) * 5.5);
        if (target.thickness) {
          const raised = 128 * rim * unit(1 - Math.abs(edge - 0.38 - hair * 0.15) * 6.5) *
            unit(1.05 + hair + u * bend * 4 - taper);
          lip = lerp(lip, raised, target.thickness);
        }
      }
      let deposit = load * ridge * 130 + lip - relief[i] * 0.76;
      if (pressure) {
        // The heel retains some of the previous layer. Leave a smaller bead
        // where the tufts lift, with less pigment towards the tip.
        const shoulder = unit(1 - Math.abs(side * v - 0.74 + u * 0.09 + bend * u * 0.21) * 6);
        const heel = unit(1 - Math.abs(tip - 0.79) * 9) * (0.68 - 0.32 * u);
        const bank = Math.max(shoulder, heel) * (1 - u * 0.36);
        deposit += pressure * (16 + 18 * hair + bank * (88 + 0.38 * relief[i]) - 0.13 * relief[i]);
      }
      relief[i] += deposit * cover * body;
    }
  }
}

// Sweep a lightly loaded flat brush over the blocked-in forms. Each tuft
// samples its own colour across the brush, then parts into finer dry strands.
async function dryBrushPass(target, sample, tangent, brushSize, detail, due, pause) {
  const { width, height, pixels, brushScale, random } = target;
  const pigment = target.pigment || new Float32Array(32 * 4);
  const rgb = [];
  for (let pass = 0; pass < 2; pass++) {
    const radius = brushScale * (pass ? 7.5 : 16);
    const step = radius * (pass ? 1.92 : 1.60);
    const batch = Math.max(1, Math.min(32, Math.floor(32768 / (radius * radius))));
    let id = 0;
    for (let row = 0; row < height; row += step) {
      for (let col = 0; col < width; col += step) {
        if (id % batch === 0 && due()) await pause(0.84 + 0.06 * (pass + row / height));
        const seed = Math.imul(++id, 0x9e3779b1) ^ (pass ? 1361 : 3571);
        const x = Math.floor(col + random(seed) * step), y = Math.floor(row + random() * step);
        if (x >= width || y >= height || !pixels[(y * width + x) * 4 + 3]) continue;
        const brush = radius * brushSize(x, y);
        let angle = tangent(x, y, brush * 0.54, target);
        if (pass) angle += (random() < 0.5 ? 1 : -1) * (1 - target.alignment) * 0.64;
        if (random() < 0.5) angle += Math.PI;
        sweepBrush(target, sample, x, y, brush, angle, detail, pigment, rgb);
      }
    }
  }
}

function sweepBrush(target, sample, x, y, radius, angle, detail, pigment, rgb) {
  const { width, height, pixels, pixelScale, random, hairs, texture } = target;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const focus = target.focus * (1 - target.density) * detail;
  const r = radius * (0.72 + random() * 0.56) * (1 - 0.52 * focus);
  const length = r * (0.92 + random() * 1.14);
  const bend = target.curve(x, y, cos, sin, length, r, (random() - 0.5) * 0.65);
  const skew = (random() - 0.5) * 0.32;
  const pressure = (0.32 + target.thickness) * (1 - focus);
  const opacity = texture * (0.29 + 0.31 * random()) * (1 - 0.55 * focus);
  const count = Math.min(hairs.length - 1, Math.ceil(2.25 * r / Math.max(1, pixelScale * 0.41)));
  const groups = Math.min(pigment.length / 4 - 1, Math.ceil(count / 6));
  for (let j = 0; j <= count; j++) hairs[j] = random() - 0.5;
  for (let j = 0; j <= groups; j++) {
    const offset = (2 * j / groups - 1) * r;
    const wet = sample(x - sin * offset, y + cos * offset, r * 0.2, rgb);
    const p = j * 4;
    for (let c = 0; c < 3; c++) pigment[p + c] = wet ? rgb[c] : 0;
    // A negative load marks an empty tuft at a cutout or canvas boundary.
    pigment[p + 3] = wet ? random() : -1;
  }
  // The bristles fan out under pressure, then lift in separate bundles.
  const spread = 0.1 + random() * 0.16;
  // Across distance is bounded by the spread plus the bend at either u² = 0 or 1.
  // Round inward to the first/last pixel centers inside that bound.
  const span = r * (1 + 0.46 * spread + Math.max(0, Math.abs(bend) - spread));
  const rx = Math.abs(cos) * length + Math.abs(sin) * span;
  const ry = Math.abs(sin) * length + Math.abs(cos) * span;
  const x0 = Math.max(0, Math.ceil(x - rx)), x1 = Math.min(width - 1, Math.floor(x + rx));
  const y0 = Math.max(0, Math.ceil(y - ry)), y1 = Math.min(height - 1, Math.floor(y + ry));
  if (target.kernel) return target.kernel.sweep(
    pixels.byteOffset, target.relief.byteOffset, hairs.byteOffset, width, x0, x1, y0, y1, x, y, cos, sin,
    length, r, bend, span, count, spread, groups, pigment.byteOffset, skew, opacity, detail, pressure);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0, p = (py * width + x0) * 4; px <= x1; px++, p += 4) {
      const u = ((px - x) * cos + (py - y) * sin) / length;
      if (Math.abs(u) >= 1 || !pixels[p + 3]) continue;
      const v = (((py - y) * cos - (px - x) * sin) / r - bend * u * u) / (1 + spread * (0.46 - u * u));
      if (Math.abs(v) >= 1) continue;
      const g = (v + 1) * 0.5 * groups, k = Math.floor(g) * 4, t = g - Math.floor(g);
      if (pigment[k + 3] < 0 || pigment[k + 7] < 0) continue;
      const tuft = lerp(pigment[k + 3], pigment[k + 7], t) - 0.5;
      const f = unit((v + 1) * 0.5 + tuft * u * 0.08) * count, j = Math.min(count - 1, Math.floor(f));
      const strand = hairs[j] + (hairs[j + 1] - hairs[j]) * (f - j);
      const end = 0.81 - Math.abs(u + skew * v) + strand * 0.41 + tuft * 0.55;
      const mask = unit(end * 5) * unit((1 - Math.abs(v)) * 7) * unit(0.64 + tuft * 1.2 + strand - u * 0.38);
      if (!mask) continue;
      const red = lerp(pigment[k], pigment[k + 4], t) - pixels[p];
      const green = lerp(pigment[k + 1], pigment[k + 5], t) - pixels[p + 1];
      const blue = lerp(pigment[k + 2], pigment[k + 6], t) - pixels[p + 2];
      const distance = Math.max(Math.abs(red), Math.abs(green), Math.abs(blue));
      // Let contrasting paint show through, especially at high detail.
      const cover = opacity * mask * unit(1.25 - distance / (90 - detail * 55));
      const light = (strand * 54 + tuft * 14 - 6.5) * (0.22 + 0.78 * unit(pixels[p + 1] / 170));
      pixels[p] += (red + light) * cover;
      pixels[p + 1] += (green + light) * cover;
      pixels[p + 2] += (blue + light) * cover;
      // Separate tufts run out of paint at different points. Leave ridges
      // along the loaded bundles, not a uniform emboss on every thin hair.
      const i = p / 4;
      const bundle = unit(0.4 + tuft * 1.6 - u * 0.35);
      target.relief[i] += pressure * cover * (bundle * 108 + 21 * strand - 0.34 * target.relief[i]);
    }
  }
}

// The gilded palette can use green as a lightness proxy. With original
// colours, include red and blue so a blade respects saturated edges too.
function pigmentDistance(target, rgb, buffer, p) {
  const green = Math.abs(buffer[p + 1] - rgb[1]);
  const distance = Math.max(green, Math.abs(buffer[p] - rgb[0]), Math.abs(buffer[p + 2] - rgb[2]));
  return lerp(distance, green, target.gilding);
}

// Sample before levelling the paint. Carry some excess down the stroke so
// the raised lip thickens as the blade runs over previous knife marks.
function loadBlade(target, x, y, cos, sin, radius, length, bend, side) {
  const { width, height, pixels, relief, bank, pixelScale } = target;
  const sections = Math.min(bank.length - 1, Math.ceil(length / (3 * pixelScale)));
  let carried = 0;
  for (let j = 0; j <= sections; j++) {
    const u = j / sections, along = (u - 0.25) * length;
    const offset = (bend * u * u + side * 0.38) * radius;
    const px = Math.round(x + cos * along - sin * offset), py = Math.round(y + sin * along + cos * offset);
    const i = py * width + px;
    const wet = px >= 0 && px < width && py >= 0 && py < height && pixels[i * 4 + 3];
    carried = wet ? carried * 0.63 + Math.max(0, relief[i] - 52) * 0.68 : 0;
    bank[j] = unit(carried / 105);
  }
  return sections;
}

// The blade slides across existing relief. Its flat face levels the paint,
// pushing a bead up one side. As the load runs out only high spots take colour.
function dragKnife(target, x, y, angle, radius, length, rgb, opacity, broken = false) {
  const { width, height, pixels, relief, random, hairs, bank, style } = target;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  if (target.guard) {
    // Narrow light marks and turns need short blades. On broad patches of
    // light, leave room for a sweeping pull along a coherent contour.
    const turn = unit(target.focus + 0.6 * (1 - target.coherence));
    const guard = target.guard * turn * (1 - 0.65 * target.density);
    length *= 1 - 0.85 * guard;
    radius *= 1 - 0.55 * guard;
    opacity *= 1 - unit(1.23 * guard);
  }
  const bend = (random() - 0.5) * (broken ? 2.1 : 1.3), skew = (random() - 0.5) * 0.24;
  const side = random() < 0.5 ? -1 : 1;
  const load = 0.82 + random() * 0.22;
  const night = style === OIL_STYLES.nocturne;
  const warmth = (night ? 2 + random() * 21 : 4) * target.tintStrength;
  const lift = night ? 7 + random() * 13 : 6;
  // Fixed grooves in the blade leave parallel streaks of different lengths.
  const count = Math.min(hairs.length - 1, Math.ceil(radius * 2 / target.pixelScale));
  for (let j = 0; j <= count; j++) hairs[j] = random() - 0.5;
  const sections = target.thickness && radius > 3 * target.pixelScale ? loadBlade(target, x, y, cos, sin, radius, length, bend, side) : 0;
  const margin = radius * (1 + Math.abs(bend));
  const dx = cos * length, dy = sin * length;
  const x0 = Math.max(0, Math.floor(x + Math.min(-0.25 * dx, 0.75 * dx) - margin));
  const x1 = Math.min(width - 1, Math.ceil(x + Math.max(-0.25 * dx, 0.75 * dx) + margin));
  const y0 = Math.max(0, Math.floor(y + Math.min(-0.25 * dy, 0.75 * dy) - margin));
  const y1 = Math.min(height - 1, Math.ceil(y + Math.max(-0.25 * dy, 0.75 * dy) + margin));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0, i = py * width + x0; px <= x1; px++, i++) {
      const u = ((px - x) * cos + (py - y) * sin) / length + 0.25;
      if (u <= 0 || u >= 1 || !pixels[i * 4 + 3]) continue;
      const v = ((py - y) * cos - (px - x) * sin) / radius - bend * u * u;
      if (Math.abs(v) >= 1) continue;
      const f = (v + 1) * 0.5 * count, j = Math.floor(f);
      const groove = hairs[j] + (hairs[j + 1] - hairs[j]) * (f - j);
      const grain = random() - 0.5;
      const ripple = Math.sin(21 * u + 4 * v) * 0.06 + Math.sin(39 * u - 3 * v) * 0.035;
      const edge = 0.96 - Math.abs(v) - u * 0.16 + grain * 0.17 + ripple;
      const heel = u - 0.13 + skew * v - 0.06 * v * v;
      let contact = load - 1.24 * u + groove * 0.55 + grain * 0.3 + ripple + (relief[i] - 82) / 185;
      if (broken) contact += 0.21 + groove * 0.38 + grain * 0.22 - 0.36 * Math.abs(v) - 0.25 * u;
      const mask = unit(edge * 8) * unit(heel * 24) * unit(contact * 5 + 0.45);
      if (!mask) continue;
      const p = i * 4;
      const distance = pigmentDistance(target, rgb, pixels, p);
      const transfer = broken ? 0.93 - u * 0.72 : 0.30 + 0.70 * unit(1 - distance / 148);
      const protect = (1 - target.gilding) * unit((distance - 35 + 24 * target.guard) / (85 - 55 * target.guard));
      const cover = opacity * mask * transfer * (1 - protect);
      const bead = unit(1 - Math.abs(edge - 0.16) * 5) * (0.7 + 0.3 * side * v);
      const light = lift + groove * 24 + grain * 7 + bead * 20 - 22 * u;
      pixels[p] += (rgb[0] + light + warmth - pixels[p]) * cover;
      pixels[p + 1] += (rgb[1] + light - pixels[p + 1]) * cover;
      pixels[p + 2] += (rgb[2] + light - warmth * 0.65 - pixels[p + 2]) * cover;
      const face = 135 * (load - u * 0.55) + 27 * groove + 18 * side * v;
      let deposit = face + bead * 188 - relief[i] * 0.86;
      if (sections) {
        const t = u * sections, k = Math.floor(t);
        const wet = bank[k] + (bank[k + 1] - bank[k]) * (t - k);
        const rim = unit(1 - Math.abs(side * v - 0.73 + 0.14 * wet - ripple) * (6 - wet * 3));
        const lip = unit(1 - Math.abs(heel - 0.08 + ripple * 0.33) * 14);
        const pile = Math.max(rim, lip * 0.8) * (78 + 155 * wet);
        deposit = lerp(deposit, face * 0.8 + pile + bead * 55 - relief[i], target.thickness);
      }
      relief[i] += deposit * opacity * mask * (1 - protect);
    }
  }
}

// Pull loose strands of pigment off a broad light mass. Neighbouring pulls
// share a sweep, turned slightly by the local tangent. Check both sides so
// a single lamp or a fine line never supplies a long blade of white paint.
function pullLight(target, sample, x, y, angle, detail, rgb, probe) {
  const { random, texture, brushScale: scale } = target;
  if (!sample(x, y, scale * 12, probe) || probe[1] < 72) return;
  const loss = lostEdge(target, x, y, rgb[1], scale, probe[1]);
  const sweep = 0.26 * Math.sin((x + 2 * y) / (scale * 136)) + 0.32 * Math.sin(2 * angle) + (random() - 0.5) * 0.18;
  const dx = Math.cos(sweep), dy = Math.sin(sweep);
  const distance = scale * 14;
  if (!sample(x - dx * distance, y - dy * distance, scale * 7, probe)) return;
  const left = probe[1];
  if (!sample(x + dx * distance, y + dy * distance, scale * 7, probe)) return;
  const right = probe[1];
  const bright = Math.max(left, right);
  const support = unit((bright - 105) / 100);
  const contrast = unit((Math.min(rgb[1], bright) - Math.min(left, right) - 35) / 90);
  // Straight edges keep most of their tangential knife marks.
  const chance = 0.08 + 0.32 * unit((1 - target.coherence) * 8);
  if (random() >= contrast * support * chance) return;
  // Look beyond both sides to reject sky behind a dark silhouette, then
  // check the path for another bright shape before dragging across it.
  const sign = left > right ? 1 : -1;
  const back = sign * scale * 98, front = sign * scale * 42;
  if (!sample(x - dx * back, y - dy * back, scale * 32, probe) || probe[1] > 94) return;
  if (!sample(x + dx * front, y + dy * front, scale * 36, probe) || probe[1] > 100) return;
  const radius = scale * (6 + random() * 11);
  const length = scale * (70 + 85 * random()) * (0.5 + 0.5 * support);
  for (const t of [0.35, 0.68]) {
    const d = sign * t * length;
    if (!sample(x + dx * d, y + dy * d, radius, probe) || probe[1] > rgb[1] * 0.76) return;
  }
  const opacity = unit(texture * (1 - detail) * 1.4) * (0.22 + 0.78 * loss);
  dragKnife(target, x, y, left > right ? sweep : sweep + Math.PI, radius, length, rgb, opacity, true);
}

// Lay a wide blade inside a bright shape only when a larger neighbourhood
// is darker. This leaves flat white backgrounds and pin lights alone.
function layHighlight(target, sample, x, y, angle, scale, size, detail, rgb, probe) {
  if (!sample(x, y, scale * 40, probe)) return;
  const contrast = unit((rgb[1] - probe[1] - 8) / 48);
  const radius = scale * (7 + 11 * target.random()) * (0.6 + size * 0.8);
  if (!contrast || !sample(x, y, radius, probe) || probe[1] <= rgb[1] * 0.78) return;
  const direction = angle + (target.random() < 0.5 ? Math.PI : 0);
  const length = radius * (3 + target.random() * 4);
  const opacity = unit(target.texture * contrast * (1 - detail * 0.48)) * target.thickness;
  dragKnife(target, x, y, direction, radius, length, rgb, opacity);
}

// Sample on the light side of a contour. Long pulls need a consistent tangent,
// while a cluster of small highlights gets short, narrow marks instead.
async function knifePass(target, sample, tangent, size, detail, due, pause) {
  const { width, height, pixels, pixelScale, texture, style, random } = target;
  const night = style === OIL_STYLES.nocturne;
  const scale = Math.max(0.55, pixelScale);
  const step = scale * 5, rgb = [], ahead = [];
  let cell = 0;
  for (let row = 0; row < height; row += step) {
    for (let col = 0; col < width; col += step) {
      if (cell % 32 === 0 && due()) await pause(0.91 + 0.05 * row / height);
      const seed = Math.imul(++cell, 0x9e3779b1) ^ 6203;
      const x = Math.floor(col + random(seed) * step), y = Math.floor(row + random() * step);
      if (x >= width || y >= height || !pixels[(y * width + x) * 4 + 3]) continue;
      if (!sample(x, y, scale * 0.75, rgb)) continue;
      const light = night ? rgb[1] : Math.max(...rgb);
      if (light < 65) continue;
      const angle = tangent(x, y, 4.5 * scale, target, true);
      const intensity = unit((light - 65) / 108) * unit((target.structure - 0.35) * 1.75);
      if (random() >= intensity * (night ? 0.58 : 0.38)) {
        if (target.thickness && light > 162 && random() < 0.042) {
          layHighlight(target, sample, x, y, angle, scale, size, detail, rgb, ahead);
        }
        continue;
      }
      const direction = angle + (random() < 0.5 ? Math.PI : 0);
      const span = scale * (0.6 + size * 0.8) * (1 - target.density * detail * 0.65);
      const radius = span * (2.1 + 7.7 * random() ** 2);
      const length = (span * 13 + radius * 5) * (0.6 + random() * 0.8) * (0.65 + 1.55 * target.coherence ** 2);
      const tx = x + Math.cos(direction) * length * 0.36, ty = y + Math.sin(direction) * length * 0.36;
      const support = sample(tx, ty, radius * 0.7, ahead) ? unit(1 - pigmentDistance(target, rgb, ahead, 0) / 108) : 0;
      const opacity = unit(texture * (0.62 + 0.36 * random())) * Math.sqrt(intensity);
      dragKnife(target, x, y, direction, radius * (0.65 + 0.35 * support),
        length * (0.5 + 0.5 * support), rgb, opacity);
      if (night && detail < 1 && light > 130) {
        random(seed ^ 0x85ebca6b);
        pullLight(target, sample, x, y, angle, detail, rgb, ahead);
      }
    }
  }
}

async function shade(target, source, amount, due, pause) {
  const { width, height, pixels, relief, style, texture } = target;
  const reach = Math.max(1, Math.round(target.pixelScale));
  const row = reach * width;
  const gain = style.relief * texture * 0.22 * (target.useKnife ? 1 : 1.35 + target.thickness * 0.85);
  for (let i = 0; i < width * height; i++) {
    if (i % 65536 === 0 && due()) await pause(0.96 + 0.04 * i / (width * height));
    const p = i * 4;
    if (!pixels[p + 3]) continue;
    const x = i % width;
    const left = x >= reach && pixels[p - reach * 4 + 3] ? relief[i - reach] : relief[i];
    const up = i >= row && pixels[p - row * 4 + 3] ? relief[i - row] : relief[i];
    // Keep the light footprint proportional to the stroke at full resolution.
    // Only raised slopes facing the light get a specular highlight.
    const right = x + reach < width && pixels[p + reach * 4 + 3] ? relief[i + reach] : relief[i];
    const down = i + row < relief.length && pixels[p + row * 4 + 3] ? relief[i + row] : relief[i];
    const slope = (right - left) * 0.64 + down - up;
    const glint = unit((slope - 30) / 90) * unit(relief[i] / 110);
    let light = (slope + 90 * glint * glint) * gain * (0.66 + 0.34 * unit(pixels[p + 1] / 124));
    if (target.thickness) {
      // Oblique light from the top left. A high bank casts a short shadow
      // even on white paint where the highlight itself would clip.
      const far = i - 2 * row - reach;
      const blocker = x >= reach && i >= 2 * row && pixels[far * 4 + 3] ? relief[far] : relief[i];
      const shadow = Math.max(0, (blocker + up) * 0.5 - relief[i] - 26, (up + left) * 0.5 - relief[i] - 14);
      const value = unit(pixels[p + 1] / 185);
      let raised = gain * ((slope + 120 * glint * glint) * (0.76 + 0.29 * value) - shadow * value * 1.23);
      // Roll off strong glints in the dark ground, especially at full texture.
      raised /= 1 + Math.abs(raised) * (1 - value) / 65;
      light = lerp(light, raised, target.thickness);
    }
    for (let c = p; c < p + 3; c++) pixels[c] = source[c] + (pixels[c] + light - source[c]) * amount;
  }
}

export async function renderOilPainting(source, params = {}, checkpoint, cache = null, trace = null, workspace = null) {
  const { width, height, data } = source;
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1 || data.length !== width * height * 4) {
    throw new Error("Invalid RGBA image");
  }
  // Amount is applied only in shade(). Cache one unshaded preview, never the
  // rounded final frame or the large sampling/guide closures.
  const key = cache && JSON.stringify([params.style, params.colorMode, params.colorStrength,
    params.detail, params.size, params.thickness, params.texture]);
  const hit = cache && cache.source === source && cache.key === key;
  const amount = limit(params.amount, 1);
  const pixels = workspace ? workspace.pixels : new Uint8ClampedArray(hit && amount ? cache.paint.pixels : data);
  if (workspace) pixels.set(data);
  trace?.mark("initialize");
  const result = { width, height, data: pixels };
  if (!amount) return result;
  const style = Object.prototype.hasOwnProperty.call(OIL_STYLES, params.style) ? OIL_STYLES[params.style] : OIL_STYLES.veil;
  const night = style === OIL_STYLES.nocturne;
  const useKnife = night || style === OIL_STYLES.gold;
  const shuffle = randomStream(17381);
  const random = randomStream(1);
  let lastYield = Date.now();
  const due = () => checkpoint && Date.now() - lastYield >= 24;
  async function pause(progress) {
    await checkpoint(progress);
    lastYield = Date.now();
  }
  if (hit) {
    await shade({ ...cache.paint, pixels }, data, amount, due, pause);
    return result;
  }
  // Calls without colour options retain the original preset grading.
  const strength = params.colorMode === "original" ? 0 : limit(params.colorStrength, 1);
  const palette = params.colorMode === "natural" ? naturalPalette : style;
  const sample = await colorSampler(source, palette, strength, pixels, due, pause);
  trace?.mark("sampler");
  const detail = limit(params.detail, 0.5);
  const gilding = palette === OIL_STYLES.nocturne ? strength : 0;
  const { tangent, brushSize, curve } = await buildGuide(sample, width, height, detail, 1 - gilding, due, pause);
  trace?.mark("guide");
  const size = limit(params.size, 0.5);
  const pixelScale = Math.max(width, height) / 1100;
  const scale = pixelScale * style.size * (0.55 + size * 0.9);
  const thickness = limit(params.thickness, 0);
  const target = {
    width, height, pixels, style, random, useKnife, curve, kernel: workspace?.kernel, pigment: workspace?.pigment,
    alignment: 0, coherence: 0, structure: 0, focus: 0, density: 0,
    tufts: new Float32Array(32), hairs: workspace?.hairs || new Float32Array(512), bank: new Float32Array(32),
    relief: workspace?.relief || new Uint8ClampedArray(width * height),
    pixelScale, brushScale: scale,
    tintStrength: palette === naturalPalette ? strength * 0.2 : strength,
    gilding, guard: useKnife ? (1 - gilding) * (0.38 + 0.62 * detail) : 0,
    thickness, paste: (1 - gilding) * (useKnife ? thickness * 0.55 : 0.42 + thickness),
    texture: limit(params.texture, 0.65) * 1.5
  };
  // Keep the fully graded nocturne brush sequence intact. With gentler
  // palettes the last pass can resolve small features on a full-length portrait.
  const portrait = style === OIL_STYLES.veil ? 1 : night ? 1 - target.gilding : 0;
  const dryBrush = style === OIL_STYLES.veil && target.texture > 0 && scale > 0.12;
  // Radius and local size influence per pass. Keep a continuous ground and
  // full coverage from the final point, adapting the modelling passes most.
  const passes = [[38, 0], [18, 0.55], [8.5, 1], [4, 1], [1.85, 0.65], [0.92, 0]];
  let strokes = 0;
  const rgb = [], broad = [];
  for (let pass = 0; pass < passes.length; pass++) {
    const [baseRadius, influence] = passes[pass];
    const adapt = (1 - gilding) * influence;
    const finish = pass === passes.length - 1 ? portrait : 0;
    const radius = Math.max(0.92, lerp(baseRadius * scale, pixelScale * (0.94 + 0.22 * size - 0.36 * detail), finish));
    const spacing = Math.max(1, radius * (pass < 2 ? 1.18 : 1.05));
    const cols = Math.ceil(width / spacing), rows = Math.ceil(height / spacing);
    const order = new Uint32Array(cols * rows);
    for (let i = 0; i < order.length; i++) {
      const j = Math.floor(shuffle() * (i + 1));
      order[i] = order[j];
      order[j] = i;
    }
    const threshold = pass < 2 ? 0 : (pass - 1) * (6 - detail * 5) * (1 - 0.72 * finish);
    // Bound work between clock checks by brush area, especially on 4K canvases.
    const batch = Math.max(1, Math.min(256, Math.floor(65536 / (radius * radius))));
    for (let k = 0; k < order.length; k++) {
      if (k % batch === 0 && due()) {
        await pause(0.08 + (useKnife ? 0.83 : dryBrush ? 0.76 : 0.88) * (pass + k / order.length) / passes.length);
      }
      const id = order[k];
      // A changed bristle count or skipped stroke must not move later dabs.
      const seed = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(pass + 1, 0x85ebca6b);
      const x = Math.min(width - 1, Math.floor((id % cols + random(seed)) * spacing));
      const y = Math.min(height - 1, Math.floor((Math.floor(id / cols) + random()) * spacing));
      const p = (y * width + x) * 4;
      if (!pixels[p + 3]) continue;
      const brush = adapt ? Math.max(0.92, radius * lerp(1, brushSize(x, y), adapt)) : radius;
      if (!sample(x, y, brush * (0.31 - 0.24 * finish), rgb)) continue;
      const error = (Math.abs(rgb[0] - pixels[p]) + Math.abs(rgb[1] - pixels[p + 1]) + Math.abs(rgb[2] - pixels[p + 2])) / 3;
      if (error < threshold) continue;
      const angle = tangent(x, y, brush * (1 + 0.48 * finish), target);
      const busy = target.density * (1 - detail) * (style === OIL_STYLES.veil ? 1.75 : 0.92);
      const shadow = night ? 1 - unit((rgb[1] - 28) / 125) : 0;
      // Keep isolated contrasts even in shadow. Repeated fine texture still
      // belongs to the larger masses unless detail is explicitly turned up.
      const accentWeight = portrait * unit(detail * 2) * unit((pass - 2) / 2) *
        (1 - target.density * (1 - detail)) * unit(target.structure * 1.8 + target.focus);
      const simplify = unit(busy + shadow * (1 - detail)) * (1 - accentWeight);
      target.focus += (1 - target.focus) * accentWeight;
      target.focus *= 1 - simplify * 0.75;
      const focus = target.focus;
      if (pass >= 3 && error < threshold + (pass - 2) * simplify * 28) continue;
      if (pass >= 2 && error < threshold + (1 - focus) * (pass - 1) * (9 - 6 * detail)) continue;
      const accent = pass < 3 ? 1 : (0.32 + 0.68 * unit(focus + detail * 0.3)) *
        (1 - simplify * unit((pass - 2) * 0.4));
      let opacity = pass < 2 ? 0.87 : accent * (0.52 + 0.41 * unit(error / 45 + focus * 0.5));
      if (night && pass >= 3 && detail < 1 && sample(x, y, scale * 12, broad)) {
        const loss = lostEdge(target, x, y, rgb[1], scale, broad[1]) * (0.55 + 0.45 * target.gilding);
        opacity *= 1 - unit(loss * (1 - detail) * (pass - 2) * 1.75) * (1 - accentWeight);
        if (opacity < 0.04) continue;
      }
      const sampleTime = trace && (++strokes % 64 === 0);
      const start = sampleTime ? trace.total() : 0;
      paintStroke(target, x, y, brush * (0.74 + random() * 0.52), angle, rgb, opacity, accentWeight);
      if (sampleTime) trace.add("paintStrokeSample64", trace.total() - start);
    }
    trace?.mark(`pass${pass + 1}`);
    if (radius <= 0.92) break;
  }
  if (trace) trace.values.strokes = strokes;
  if (dryBrush) await dryBrushPass(target, sample, tangent, brushSize, detail, due, pause);
  trace?.mark("dryBrush");
  if (useKnife && target.texture) await knifePass(target, sample, tangent, size, detail, due, pause);
  trace?.mark("knife");
  if (cache) {
    cache.source = source;
    cache.key = key;
    cache.paint = { width, height, pixels: pixels.slice(), relief: target.relief, style,
      texture: target.texture, thickness, pixelScale, useKnife };
  }
  await shade(target, data, amount, due, pause);
  trace?.mark("shade");
  return result;
}
