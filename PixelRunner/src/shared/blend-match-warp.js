const FACE_EDGE = 1.85;

export function applyGlobalAndLocalWarp(sample, alignment, alignmentSample) {
  if (!sample || !sample.data) return null;
  const width = Math.max(1, Number(sample.width) || 1);
  const height = Math.max(1, Number(sample.height) || 1);
  const hasGlobal = Boolean(alignment && alignment.applied);
  const local = alignment && alignment.local && alignment.local.applied ? alignment.local : null;
  const faces = alignment?.faces || [];
  if (!hasGlobal && !local && !faces.length) return null;
  const faceOnly = !hasGlobal && !local && faces.length > 0;
  const out = faceOnly ? new Uint8Array(sample.data) : new Uint8Array(width * height * 4);
  const sourceWidth = Math.max(1, Number(alignmentSample && alignmentSample.width) || width);
  const sourceHeight = Math.max(1, Number(alignmentSample && alignmentSample.height) || height);
  const dxScale = width / sourceWidth;
  const dyScale = height / sourceHeight;
  const cx = width / 2;
  const cy = height / 2;
  const scaleX = Math.max(0.92, Math.min(1.08, Number(alignment && alignment.sampleScaleX) || 1));
  const scaleY = Math.max(0.92, Math.min(1.08, Number(alignment && alignment.sampleScaleY) || 1));
  const rotation = ((Number(alignment && alignment.sampleRotation) || 0) * Math.PI) / 180;
  const cos = Math.cos(-rotation);
  const sin = Math.sin(-rotation);
  const globalDx = (Number(alignment && alignment.sampleDx) || 0) * dxScale;
  const globalDy = (Number(alignment && alignment.sampleDy) || 0) * dyScale;
  const mesh = local ? buildDenseMeshGrid(local, width, height, dxScale, dyScale) : null;
  const localStrength = local ? Math.max(0, Math.min(1, Number(local.strength) || 0.58)) : 0;

  // Limit the face pass to its support. For a face-only correction this
  // avoids interpolating the entire (potentially 4K+) untouched background.
  let xMin = width, xMax = 0, yMin = height, yMax = 0;
  for (const f of faces) {
    xMin = Math.min(xMin, Math.max(0, Math.floor((f.x - f.rx * FACE_EDGE) * dxScale - 1)));
    xMax = Math.max(xMax, Math.min(width, Math.ceil((f.x + f.rx * FACE_EDGE + 1) * dxScale)));
    yMin = Math.min(yMin, Math.max(0, Math.floor((f.y - f.ry * FACE_EDGE) * dyScale - 1)));
    yMax = Math.max(yMax, Math.min(height, Math.ceil((f.y + f.ry * FACE_EDGE + 1) * dyScale)));
  }
  for (let y = faceOnly ? yMin : 0; y < (faceOnly ? yMax : height); y += 1) {
    const faceRow = y >= yMin && y < yMax;
    for (let x = faceOnly ? xMin : 0; x < (faceOnly ? xMax : width); x += 1) {
      const offset = (y * width + x) * 4;
      let sampleX = x;
      let sampleY = y;
      if (hasGlobal) {
        const localX = x - cx;
        const localY = y - cy;
        sampleX = cx + ((localX * cos - localY * sin) / scaleX) + globalDx;
        sampleY = cy + ((localX * sin + localY * cos) / scaleY) + globalDy;
      }
      const gx = sampleX, gy = sampleY;
      if (mesh) {
        const flow = interpolateMeshOffset(mesh, x, y);
        sampleX += flow.dx * localStrength;
        sampleY += flow.dy * localStrength;
      }
      // All fields use inverse mapping (reference -> source), in analysis pixels.
      // Replace the free grid inside the face, fading back to it outside the contour.
      if (faceRow && x >= xMin && x < xMax) {
        const px = (x + 0.5) / dxScale - 0.5;
        const py = (y + 0.5) / dyScale - 0.5;
        const face = faceOffsetAt(faces, px, py, (gx - x) / dxScale, (gy - y) / dyScale);
        if (face) {
          sampleX += (x + face.dx * dxScale - sampleX) * face.weight;
          sampleY += (y + face.dy * dyScale - sampleY) * face.weight;
        }
      }
      sampleRgbaBilinear(sample.data, width, height, sampleX, sampleY, out, offset);
    }
  }

  return {
    width,
    height,
    data: out,
    globalApplied: hasGlobal,
    localApplied: Boolean(local),
    localStrength,
    validTiles: Number(local && local.validTiles) || 0,
    totalTiles: Number(local && local.totalTiles) || 0,
    maxDistance: Number(local && local.maxDistance) || 0
  };
}

export function buildDenseMeshGrid(local, width, height, scaleX = 1, scaleY = 1) {
  const rows = Math.max(1, Number(local && local.rows) || 1);
  const cols = Math.max(1, Number(local && local.cols) || 1);
  const tiles = Array.isArray(local && local.tiles) ? local.tiles : [];
  const grid = Array.from({ length: rows }, () => Array.from({ length: cols }, () => null));
  tiles.forEach((tile) => {
    const row = Number(tile.row);
    const col = Number(tile.col);
    if (row >= 0 && row < rows && col >= 0 && col < cols) {
      grid[row][col] = {
        dx: (Number(tile.dx) || 0) * scaleX,
        dy: (Number(tile.dy) || 0) * scaleY,
        weight: Math.max(0.1, Number(tile.score) || 0.1)
      };
    }
  });

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (grid[row][col]) continue;
      let dx = 0;
      let dy = 0;
      let weight = 0;
      tiles.forEach((tile) => {
        const distance = Math.hypot(Number(tile.row) - row, Number(tile.col) - col);
        if (distance >= 2.5) return;
        const tileWeight = (Math.max(0.1, Number(tile.score) || 0.1)) * (1 - distance / 2.5) / Math.max(0.75, distance * distance);
        dx += (Number(tile.dx) || 0) * scaleX * tileWeight;
        dy += (Number(tile.dy) || 0) * scaleY * tileWeight;
        weight += tileWeight;
      });
      grid[row][col] = { dx: dx / Math.max(1, weight), dy: dy / Math.max(1, weight), weight };
    }
  }
  return { rows, cols, grid, width, height };
}

export function interpolateMeshOffset(mesh, x, y) {
  const cols = mesh.cols;
  const rows = mesh.rows;
  if (cols <= 1 || rows <= 1) return mesh.grid[0][0] || { dx: 0, dy: 0 };
  const gx = Math.max(0, Math.min(cols - 1, ((x + 0.5) / mesh.width) * cols - 0.5));
  const gy = Math.max(0, Math.min(rows - 1, ((y + 0.5) / mesh.height) * rows - 0.5));
  const x0 = Math.max(0, Math.min(cols - 1, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(rows - 1, Math.floor(gy)));
  const x1 = Math.max(0, Math.min(cols - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(rows - 1, y0 + 1));
  const tx = gx - x0;
  const ty = gy - y0;
  const a = mesh.grid[y0][x0];
  const b = mesh.grid[y0][x1];
  const c = mesh.grid[y1][x0];
  const d = mesh.grid[y1][x1];
  const topDx = a.dx * (1 - tx) + b.dx * tx;
  const topDy = a.dy * (1 - tx) + b.dy * tx;
  const bottomDx = c.dx * (1 - tx) + d.dx * tx;
  const bottomDy = c.dy * (1 - tx) + d.dy * tx;
  return {
    dx: topDx * (1 - ty) + bottomDx * ty,
    dy: topDy * (1 - ty) + bottomDy * ty
  };
}

export function sampleRgbaBilinear(data, width, height, x, y, out, offset) {
  const sx = Math.max(0, Math.min(width - 1, x));
  const sy = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = sx - x0;
  const ty = sy - y0;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  for (let channel = 0; channel < 4; channel += 1) {
    const top = data[i00 + channel] * (1 - tx) + data[i10 + channel] * tx;
    const bottom = data[i01 + channel] * (1 - tx) + data[i11 + channel] * tx;
    out[offset + channel] = Math.max(0, Math.min(255, Math.round(top * (1 - ty) + bottom * ty)));
  }
}

// On uncertain matches retain only the global transform. Where the feather
// bands of two faces overlap, normalize the contributions before blending.
export function faceOffsetAt(faces, x, y, globalDx = 0, globalDy = 0) {
  let dx = 0, dy = 0, total = 0;
  for (const face of faces) {
    const ax = (x - face.x) / face.rx;
    if (Math.abs(ax) >= FACE_EDGE) continue;
    const ay = (y - face.y) / face.ry;
    const r2 = ax * ax + ay * ay;
    if (r2 >= FACE_EDGE ** 2) continue;
    const t = Math.min(1, (FACE_EDGE - Math.sqrt(r2)) / (FACE_EDGE - 1));
    const weight = t * t * (3 - 2 * t);
    let u = globalDx, v = globalDy;
    if (!face.protect) {
      u = (face.a - 1) * x - face.b * y + face.tx;
      v = face.b * x + (face.a - 1) * y + face.ty;
      for (const group of face.groups) {
        const d = ((x - group.x) ** 2 + (y - group.y) ** 2) / (face.radius ** 2);
        const influence = Math.max(0, 1 - d) ** 2;
        u += group.dx * influence;
        v += group.dy * influence;
      }
    }
    dx += u * weight;
    dy += v * weight;
    total += weight;
  }
  return total ? { dx: dx / total, dy: dy / total, weight: Math.min(total, 1) } : null;
}
