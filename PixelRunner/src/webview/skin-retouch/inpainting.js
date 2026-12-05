import { rasterizeFaceProtection } from "./face-protection.js";

export const INPAINT_SIZE = 128;
const CONTOUR_THRESHOLD = 0.35;
const DETECTOR_THRESHOLD = 0.50;
const MAX_REPAIRS = 12;

function findIslands(values, size) {
  const seen = new Uint8Array(values.length);
  const queue = new Int32Array(values.length);
  const islands = [];
  for (let i = 0; i < values.length; i += 1) {
    if (seen[i] || values[i] < CONTOUR_THRESHOLD) continue;
    let length = 1;
    let peak = 0;
    let left = size;
    let right = 0;
    let top = size;
    let bottom = 0;
    queue[0] = i;
    seen[i] = 1;
    for (let j = 0; j < length; j += 1) {
      const p = queue[j];
      const x = p % size;
      const y = Math.floor(p / size);
      peak = Math.max(peak, values[p]);
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(size - 1, y + 1); ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(size - 1, x + 1); nx += 1) {
          const n = ny * size + nx;
          if (seen[n] || values[n] < CONTOUR_THRESHOLD) continue;
          seen[n] = 1;
          queue[length++] = n;
        }
      }
    }
    const span = Math.max(right - left, bottom - top);
    const short = Math.min(right - left, bottom - top);
    if (peak >= 0.52 && length >= 10 && span <= 62 && span <= short * 3.5
      && left >= size * 0.07 && top >= size * 0.07 && right <= size * 0.93 && bottom <= size * 0.93) {
      islands.push({ left, right, top, bottom, span, peak, cells: queue.slice(0, length) });
    }
  }
  return islands;
}

function mergeIslands(islands) {
  const groups = [];
  for (const island of islands) {
    const group = { ...island, parts: [island] };
    for (let i = 0; i < groups.length;) {
      const other = groups[i];
      if (group.right + 7 < other.left || other.right + 7 < group.left
        || group.bottom + 7 < other.top || other.bottom + 7 < group.top) {
        i += 1;
        continue;
      }
      group.left = Math.min(group.left, other.left);
      group.right = Math.max(group.right, other.right);
      group.top = Math.min(group.top, other.top);
      group.bottom = Math.max(group.bottom, other.bottom);
      group.peak = Math.max(group.peak, other.peak);
      group.parts.push(...other.parts);
      groups.splice(i, 1);
      i = 0;
    }
    group.span = Math.max(group.right - group.left, group.bottom - group.top);
    groups.push(group);
  }
  return groups;
}

function readPixel(source, x, y) {
  const offset = (Math.floor(y) * source.width + Math.floor(x)) * 4;
  const r = source.data[offset];
  const g = source.data[offset + 1];
  const b = source.data[offset + 2];
  return [0.299 * r + 0.587 * g + 0.114 * b, r - g, g - b, source.data[offset + 3]];
}

function localBlemishContours(source, crop, size) {
  const side = size + 1;
  const light = new Float32Array(size * size);
  const red = new Float32Array(size * size);
  const lightSum = new Float64Array(side * side);
  const redSum = new Float64Array(side * side);
  const scale = crop.edge / size;
  for (let y = 0; y < size; y += 1) {
    let rowLight = 0;
    let rowRed = 0;
    const sy = Math.floor(crop.top + (y + 0.5) * scale);
    for (let x = 0; x < size; x += 1) {
      const sx = Math.floor(crop.left + (x + 0.5) * scale);
      const p = (sy * source.width + sx) * 4;
      const r = source.data[p];
      const g = source.data[p + 1];
      const b = source.data[p + 2];
      const i = y * size + x;
      light[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      red[i] = r - g;
      rowLight += light[i];
      rowRed += red[i];
      const at = (y + 1) * side + x + 1;
      lightSum[at] = rowLight + lightSum[at - side];
      redSum[at] = rowRed + redSum[at - side];
    }
  }
  const contours = new Float32Array(size * size);
  const radius = Math.round(size * 0.037);
  const area = (2 * radius + 1) ** 2;
  for (let y = radius; y < size - radius; y += 1) {
    for (let x = radius; x < size - radius; x += 1) {
      const i = y * size + x;
      const a = (y - radius) * side + x - radius;
      const b = a + 2 * radius + 1;
      const c = a + (2 * radius + 1) * side;
      const d = c + 2 * radius + 1;
      const redShift = red[i] - (redSum[d] - redSum[c] - redSum[b] + redSum[a]) / area;
      const darkShift = (lightSum[d] - lightSum[c] - lightSum[b] + lightSum[a]) / area - light[i];
      // Trace the color around a detected mark, including a dark shoulder
      // outside the network's bright seed. Neutral shadows lack red support.
      const score = Math.max(redShift / 25, Math.min(darkShift / 32, redShift / 13));
      if (light[i] >= 25) contours[i] = Math.max(0, Math.min(1, score));
    }
  }
  return contours;
}

function withDetectorSupport(island, probabilities, size) {
  const margin = Math.min(14, Math.round(island.span * 0.35 + 3));
  let peak = 0;
  for (let y = Math.max(0, island.top - margin); y < Math.min(size, island.bottom + margin); y += 1) {
    for (let x = Math.max(0, island.left - margin); x < Math.min(size, island.right + margin); x += 1) {
      peak = Math.max(peak, probabilities[y * size + x]);
    }
  }
  if (peak < DETECTOR_THRESHOLD) return null;
  return { ...island, peak };
}

function hasSkinContext(group, source, crop, scale, selection, protection) {
  const fromX = (x) => crop.left + x * scale;
  const fromY = (y) => crop.top + y * scale;
  const x = (group.left + group.right) * 0.5;
  const y = (group.top + group.bottom) * 0.5;
  const between = Math.max(6, group.span * 0.77);
  const ring = [];
  for (let i = 0; i < 12; i += 1) {
    const angle = i * Math.PI / 6;
    ring.push(readPixel(source, fromX(x + Math.cos(angle) * between), fromY(y + Math.sin(angle) * between)));
  }
  if (ring.filter(([l, rg, gb, a]) => a === 255 && l > 20 && rg > -8 && rg < 86 && gb > -19 && gb < 70).length < 9) return false;
  const light = ring.map(([l]) => l).sort((a, b) => a - b);
  if (light[10] - light[1] > 47) return false;
  let eligible = 0;
  let size = 0;
  let centerLight = 0;
  let red = 0;
  for (const part of group.parts) {
    for (const cell of part.cells) {
      const px = Math.floor(fromX(cell % crop.mapSize + 0.5));
      const py = Math.floor(fromY(Math.floor(cell / crop.mapSize) + 0.5));
      const index = py * source.width + px;
      if ((protection?.[index] || 0) > 0.16) return false;
      const [l, rg, , alpha] = readPixel(source, px, py);
      if (alpha === 255 && (!selection || selection[index] > 0.08)) eligible += 1;
      centerLight += l;
      red += rg;
      size += 1;
    }
  }
  if (!eligible) return false;
  const redShift = red / size - ring.reduce((sum, [, rg]) => sum + rg, 0) / ring.length;
  // A compact, dark neutral mark is more likely a mole than inflamed skin.
  if (group.span <= 16 && light[6] - centerLight / size > 30 && redShift < 15) return false;
  // Highly specular or textured rings have little clean detail to reconstruct.
  return light[10] - light[1] <= 30 || redShift > 15;
}

function featherIsland(alpha, part, left, top, ratio, mapSize) {
  const edges = [];
  const points = Array.from(part.cells, (cell) => ({ x: cell % mapSize, y: Math.floor(cell / mapSize) }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (const order of [points, [...points].reverse()]) {
    const half = [];
    for (const p of order) {
      while (half.length >= 2 && cross(half[half.length - 2], half[half.length - 1], p) <= 0) half.pop();
      half.push(p);
    }
    edges.push(...half.slice(0, -1));
  }
  const core = Math.max(2.4, Math.min(7, part.span * 0.20)) * ratio;
  const feather = Math.max(2.6, Math.min(6, part.span * 0.18)) * ratio;
  const extent = core + feather;
  const polygon = edges.map(({ x, y }) => ({
    x: (x + 0.5 - left) * ratio, y: (y + 0.5 - top) * ratio
  }));
  const segments = polygon.map((p, i) => {
    const q = polygon[(i + 1) % polygon.length];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    return { ...p, dx, dy, length2: dx * dx + dy * dy };
  });
  const x0 = Math.max(0, Math.floor((part.left - left) * ratio - extent));
  const y0 = Math.max(0, Math.floor((part.top - top) * ratio - extent));
  const x1 = Math.min(INPAINT_SIZE, Math.ceil((part.right - left) * ratio + extent));
  const y1 = Math.min(INPAINT_SIZE, Math.ceil((part.bottom - top) * ratio + extent));
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      let inside = polygon.length >= 3;
      let nearest = extent * extent;
      for (const segment of segments) {
        const px = x + 0.5 - segment.x;
        const py = y + 0.5 - segment.y;
        if (segment.dx * py - segment.dy * px < 0) inside = false;
        const along = Math.max(0, Math.min(1, (px * segment.dx + py * segment.dy) / segment.length2));
        nearest = Math.min(nearest, (px - along * segment.dx) ** 2 + (py - along * segment.dy) ** 2);
      }
      const t = inside ? 1 : Math.max(0, Math.min(1, (extent - Math.sqrt(nearest)) / feather));
      const p = y * INPAINT_SIZE + x;
      alpha[p] = Math.max(alpha[p], Math.round(255 * t * t * (3 - 2 * t)));
    }
  }
}

export function findInpaintingCandidates(blemishes, crop, source, { selectionMask, faceRegions } = {}) {
  const { data, size } = blemishes;
  const scale = crop.edge / size;
  const protection = rasterizeFaceProtection(faceRegions, source.width, source.height, 0, 0);
  const contours = localBlemishContours(source, crop, size);
  const islands = findIslands(contours, size).map((island) => withDetectorSupport(island, data, size)).filter(Boolean);
  const groups = mergeIslands(islands);
  const mappedCrop = { ...crop, mapSize: size };
  const candidates = groups.filter((group) => group.parts.length <= 4 && group.span <= 64
    && hasSkinContext(group, source, mappedCrop, scale, selectionMask, protection));
  candidates.sort((a, b) => b.peak * Math.sqrt(b.span) - a.peak * Math.sqrt(a.span));
  return candidates.slice(0, MAX_REPAIRS).map((group) => {
    const edge = Math.min(size, Math.max(48, Math.ceil(group.span * 3.2)));
    const left = Math.max(0, Math.min(size - edge, (group.left + group.right - edge) / 2));
    const top = Math.max(0, Math.min(size - edge, (group.top + group.bottom - edge) / 2));
    const alpha = new Uint8Array(INPAINT_SIZE * INPAINT_SIZE);
    const ratio = INPAINT_SIZE / edge;
    for (const part of group.parts) featherIsland(alpha, part, left, top, ratio, size);
    return { left: crop.left + left * scale, top: crop.top + top * scale, edge: edge * scale, alpha };
  });
}

// The ABPN checkpoint sees RGB in [-1, 1], multiplied by a 1=known mask.
export function makeInpaintingInput(rgba, alpha) {
  const input = new Float32Array(rgba.length);
  for (let i = 0; i < alpha.length; i += 1) {
    const p = i * 4;
    const known = alpha[i] === 0 && rgba[p + 3] === 255 ? 1 : 0;
    for (let c = 0; c < 3; c += 1) input[p + c] = (rgba[p + c] / 127.5 - 1) * known;
    input[p + 3] = known;
  }
  return input;
}

export function packInpaintingPatch(candidate, prediction) {
  let x0 = INPAINT_SIZE;
  let y0 = INPAINT_SIZE;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < INPAINT_SIZE; y += 1) {
    for (let x = 0; x < INPAINT_SIZE; x += 1) {
      if (!candidate.alpha[y * INPAINT_SIZE + x]) continue;
      x0 = Math.min(x0, Math.max(0, x - 1));
      y0 = Math.min(y0, Math.max(0, y - 1));
      x1 = Math.max(x1, Math.min(INPAINT_SIZE, x + 2));
      y1 = Math.max(y1, Math.min(INPAINT_SIZE, y + 2));
    }
  }
  const columns = x1 - x0;
  const rows = y1 - y0;
  const data = new Uint8ClampedArray(columns * rows * 4);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const src = y * INPAINT_SIZE + x;
      const dst = ((y - y0) * columns + x - x0) * 4;
      const alpha = candidate.alpha[src];
      for (let c = 0; c < 3; c += 1) data[dst + c] = (prediction[src * 3 + c] + 1) * 127.5 * alpha / 255;
      data[dst + 3] = alpha;
    }
  }
  const step = candidate.edge / INPAINT_SIZE;
  return {
    left: candidate.left + x0 * step, top: candidate.top + y0 * step,
    width: columns * step, height: rows * step, columns, rows, data
  };
}

export function sampleInpaintingPatch(patch, x, y, sample) {
  const sx = (x - patch.left) * patch.columns / patch.width - 0.5;
  const sy = (y - patch.top) * patch.rows / patch.height - 0.5;
  if (sx < -0.5 || sy < -0.5 || sx >= patch.columns - 0.5 || sy >= patch.rows - 0.5) return 0;
  const px = Math.max(0, sx);
  const py = Math.max(0, sy);
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(x0 + 1, patch.columns - 1);
  const y1 = Math.min(y0 + 1, patch.rows - 1);
  const a = (y0 * patch.columns + x0) * 4;
  const b = (y0 * patch.columns + x1) * 4;
  const c = (y1 * patch.columns + x0) * 4;
  const d = (y1 * patch.columns + x1) * 4;
  const u = px - x0;
  const v = py - y0;
  const interpolate = (i) => (patch.data[a + i] * (1 - u) + patch.data[b + i] * u) * (1 - v)
    + (patch.data[c + i] * (1 - u) + patch.data[d + i] * u) * v;
  const alpha = interpolate(3);
  if (alpha > sample[3]) {
    for (let i = 0; i < 3; i += 1) sample[i] = interpolate(i) / alpha;
    sample[3] = alpha;
  }
  return alpha;
}
