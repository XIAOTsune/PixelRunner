import { clamp, lerp, sampleAirflow, sampleFieldBilinear } from "./space-warp.js";

// Equally spaced stations in the same coordinates for a pinned or drawn gust.
// Average the tangent over a brush footprint so corners don't fan out into spikes.
function flowAxis({ segments, totalLength }, radius) {
  const count = Math.max(8, Math.ceil(totalLength / 3));
  const points = [];
  let index = 0;
  for (let i = 0; i <= count; i++) {
    const distance = i / count * totalLength;
    while (index + 1 < segments.length && segments[index + 1].startLength < distance) index++;
    const { ax, ay, vx, vy, startLength, length } = segments[index];
    const t = (distance - startLength) / length;
    points.push({ x: ax + vx * t, y: ay + vy * t });
  }
  const span = Math.max(1, Math.round(radius * 0.12));
  return points.map(({ x, y }, i) => {
    const a = points[Math.max(0, i - span)], b = points[Math.min(count, i + span)];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x, y, nx: (a.y - b.y) / length, ny: (b.x - a.x) / length };
  });
}

// Integrate a compact pressure profile (1 - r²)^4 along a streamline. Its
// analytic gradient bends the background, its leading shoulder catches light,
// and its density scatters it. Crossings add continuously, without a nearest-
// segment seam or screen-aligned texture stamps.
function deposit({ data, width, height }, cx, cy, nx, ny, radius, weight) {
  // Thin wakes catch the light but must not fold the image back on itself.
  const bend = Math.min(1, radius / 26);
  const scatter = Math.min(3.6, 0.32 + 38 / radius);
  const left = Math.max(0, Math.ceil(cx - radius)), right = Math.min(width - 1, Math.floor(cx + radius));
  const top = Math.max(0, Math.ceil(cy - radius)), bottom = Math.min(height - 1, Math.floor(cy + radius));
  for (let y = top; y <= bottom; y++) {
    const v = (y - cy) / radius;
    for (let x = left; x <= right; x++) {
      const u = (x - cx) / radius;
      const q = 1 - u * u - v * v;
      if (q <= 0) continue;
      const k = weight * q * q * q;
      const i = (y * width + x) * 4;
      const shoulder = Math.max(0, 1 - ((u * nx + v * ny - 0.29) * 5) ** 2);
      data[i] += k * u * bend;
      data[i + 1] += k * v * bend;
      data[i + 2] += k * shoulder * shoulder * scatter;
      data[i + 3] += k * q;
    }
  }
}

// Broad pressure front, sheared wakes, then thin filaments. Offsets and
// wavelengths are in flow coordinates, not tied to the canvas orientation.
const streams = [
  // offset, swing, frequency, phase, radius, pressure
  [0, 0.10, 8, 0.4, 0.90, 0.85],
  [-0.34, 0.31, 10, 1.7, 0.40, 0.57],
  [0.32, 0.35, 8, 3.6, 0.32, 0.47],
  [-0.04, 0.40, 13, 2.9, 0.21, 0.32],
  [0.69, 0.25, 12, 0.9, 0.17, 0.23],
  [-0.66, 0.28, 11, 4.4, 0.12, 0.20],
  [0.16, 0.48, 9, 1.6, 0.09, 0.15]
];

export function buildAirflowField({ width, height, scale, centerX, centerY, dirX, dirY }, params, path) {
  const field = { width, height, data: new Float32Array(width * height * 4) };
  const intensity = clamp(params.intensity, 0, 100) / 100;
  const feather = clamp(params.feather, 0, 100) / 100;
  const detail = clamp(params.detail, 0, 100) / 100;
  if (!path?.segments.length) {
    const length = 220 + 10 * clamp(params.range, 10, 100);
    const vx = dirX * length, vy = dirY * length;
    const ax = centerX * (width - 1) - vx / 2, ay = centerY * (height - 1) - vy / 2;
    path = { totalLength: length, segments: [{ ax, ay, vx, vy, length, startLength: 0 }] };
  }
  const radius = Math.min(14 + 1.22 * clamp(params.brush, 8, 120), path.totalLength * 0.32);
  const axis = flowAxis(path, radius);
  const last = axis.length - 1;
  for (const [offset, swing, frequency, phase, spread, pressure] of streams) {
    if (spread < 0.3 && !detail) continue;
    let prevX, prevY, prevGain;
    const stride = Math.max(1, Math.floor(radius * spread / 26));
    for (let i = 0; ; i = Math.min(last, i + stride)) {
      const { x, y, nx, ny } = axis[i];
      const t = i / last;
      const fade = Math.pow(4 * t * (1 - t), 0.38 + feather * 0.95);
      const widthAt = radius * (0.38 + 0.85 * t) * (0.65 + fade * 0.35);
      const drift = 0.22 * Math.sin(8.2 * t + 0.7) - 0.09 * Math.sin(16.7 * t);
      const wave = t * frequency + phase + detail * 0.7 * Math.sin(17 * t + phase);
      const curl = Math.sin(wave) + 0.35 * detail * Math.sin(2.7 * wave + phase);
      const shift = widthAt * (drift + offset + swing * curl * (0.45 + detail));
      const cx = x + shift * nx, cy = y + shift * ny;
      const gain = pressure * fade * (0.80 + 0.2 * Math.sin(wave * 1.9)) * (spread < 0.3 ? detail * 1.6 : 1);
      if (i) {
        const r = Math.max(6, widthAt * spread * (1.3 - detail * 0.65 + 0.24 * Math.cos(wave * 1.6)));
        const distance = Math.hypot(cx - prevX, cy - prevY);
        const steps = Math.max(1, Math.ceil(distance / (r * 0.24)));
        // Normalize by arc length and kernel radius, not pointer event count.
        const weight = (prevGain + gain) * 0.5 * 5 * distance / (steps * r);
        for (let j = 0; j < steps; j++) {
          const u = (j + 0.5) / steps;
          deposit(field, lerp(prevX, cx, u), lerp(prevY, cy, u), nx, ny, r, weight);
        }
      }
      if (i === last) break;
      prevX = cx;
      prevY = cy;
      prevGain = gain;
    }
  }
  const data = field.data;
  const strength = intensity * scale * Math.min(22, radius * 0.26);
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const power = data[i] ** 2 + data[i + 1] ** 2;
    const limit = 1 / Math.sqrt(1 + power);
    const rim = data[i + 2] * 0.27;
    data[i] *= strength * limit;
    data[i + 1] *= strength * limit;
    data[i + 2] = rim / (1 + rim) + 0.32 * power * limit * limit;
    data[i + 3] = Math.min(1, data[i + 3] * 0.16);
  }
  return field;
}

// An alpha-weighted RMS average approximates light energy without picking up
// invisible RGB or individual ink lines. Only the small grid is interpolated.
// Retain just the grid and, for transparent documents, a single-channel matte
// so the full RGBA capture can be released before encoding the Photoshop layers.
function collectEnvironment({ data, width, height }, useColor) {
  const scale = Math.min(1, 32 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const grid = useColor ? new Float32Array(w * h * 4) : null;
  let matte = null;
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y * h / height) * w;
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x, i = pixel * 4;
      if (data[i + 3] !== 255) {
        if (!matte) matte = new Uint8Array(width * height).fill(255);
        matte[pixel] = data[i + 3];
      }
      if (!grid) continue;
      const j = (row + Math.floor(x * w / width)) * 4, alpha = data[i + 3] / 255;
      for (let c = 0; c < 3; c++) grid[j + c] += alpha * data[i + c] ** 2;
      grid[j + 3] += alpha;
    }
  }
  return { matte, environment: grid && { width: w, height: h, data: grid } };
}

export function createAirflowLight(source, params, tint) {
  const amount = params.glowColorEnabled === true ? clamp(params.glowColor, 0, 100) / 100 : 0;
  const glow = clamp(params.glow, 0, 100) / 100;
  if (!glow) return null;
  const mist = glow * clamp(params.intensity, 0, 100) / 100;
  return { tint, amount, glow, mist, ...collectEnvironment(source, amount < 1) };
}

// Both the preview and the full-resolution PNG strips sample the pressure
// field *before* applying color and alpha. No enlargement of a colored bitmap.
export function renderAirflowRows({ field, width, height }, style, mode, top, rows, source = null, map = null) {
  const imageData = new ImageData(width, rows);
  const dst = imageData.data;
  const base = mode === "warp" || mode === "composite";
  const { tint, amount, glow, mist, environment, matte } = style || {};
  const xScale = (field.width - 1) / Math.max(1, width - 1);
  const yScale = (field.height - 1) / Math.max(1, height - 1);
  const offset = [0, 0, 0, 0], sample = [0, 0, 0, 0], local = [0, 0, 0, 0];
  let maxAlpha = 0;
  for (let y = top; y < top + rows; y++) {
    for (let x = 0; x < width; x++) {
      const i = ((y - top) * width + x) * 4;
      const pixel = y * width + x;
      const alpha = base ? source.data[pixel * 4 + 3] : matte?.[pixel] ?? 255;
      sampleFieldBilinear(field.data, field.width, field.height, x * xScale, y * yScale, offset);
      const dx = offset[0], dy = offset[1];
      if (map) {
        map[i] = 128 + dx * 1.6;
        map[i + 1] = 28 + offset[3] * 210 + offset[2] * 24;
        map[i + 2] = 128 + dy * 1.6;
        map[i + 3] = 255;
      }
      if (base) {
        sampleAirflow(source.data, width, height, x, y, dx, dy, sample);
        for (let c = 0; c < 3; c++) dst[i + c] = sample[c];
        dst[i + 3] = alpha;
      }
      if (mode === "warp" || !alpha || !glow || !offset[3]) continue;
      const haze = Math.min(0.32, mist * offset[3] * 0.48) * alpha / 255;
      const light = Math.min(0.85, glow * offset[2] * 1.26) * alpha / 255;
      if (!base) {
        dst[i + 3] = (mode === "smoke" ? haze : light) * 255;
        if (!dst[i + 3]) continue;
        maxAlpha = Math.max(maxAlpha, dst[i + 3] / 255);
      }
      if (environment) {
        const { data, width: w, height: h } = environment;
        sampleFieldBilinear(data, w, h, (x + 0.5) * w / width - 0.5, (y + 0.5) * h / height - 0.5, local);
      }
      for (let c = 0; c < 3; c++) {
        const ambient = local[3] ? Math.sqrt(local[c] / local[3]) : 0;
        const color = lerp(58 + 0.77 * ambient, tint[c], amount);
        if (base) {
          const v = lerp(dst[i + c], color, haze);
          dst[i + c] = v + (255 - v) * (color / 255) * light;
        } else {
          dst[i + c] = color;
        }
      }
    }
  }
  return { imageData, maxAlpha };
}
