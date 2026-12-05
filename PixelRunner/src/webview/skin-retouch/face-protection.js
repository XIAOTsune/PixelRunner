// The 68-point layout lists brows, lower nose, eyes and outer lip in contour order.
export function createFaceProtectionRegions(landmarks) {
  if (landmarks.length !== 68 || landmarks.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return [];
  const region = (points, width, padding, feather) => ({
    points: points.map(({ x, y }) => ({ x, y })),
    padding: width * padding,
    feather: width * feather
  });
  const span = (a, b) => Math.hypot(landmarks[a].x - landmarks[b].x, landmarks[a].y - landmarks[b].y);
  return [
    region(landmarks.slice(17, 22), span(17, 21), 0.12, 0.16),
    region(landmarks.slice(22, 27), span(22, 26), 0.12, 0.16),
    region(landmarks.slice(36, 42), span(36, 39), 0.22, 0.24),
    region(landmarks.slice(42, 48), span(42, 45), 0.22, 0.24),
    region(landmarks.slice(48, 60), span(48, 54), 0.14, 0.16),
    region([...landmarks.slice(31, 36), landmarks[30]], span(31, 35), 0.16, 0.22)
  ].filter(({ padding }) => padding > 0);
}

export function getSelectedRetouchFace(faces, selection, width, height) {
  const selected = faces.filter(({ box }) => {
    const left = Math.max(0, Math.floor(box.x));
    const top = Math.max(0, Math.floor(box.y));
    const right = Math.min(width, Math.ceil(box.x + box.width));
    const bottom = Math.min(height, Math.ceil(box.y + box.height));
    if (right <= left) return false;
    for (let y = top; y < bottom; y += 1) {
      if (selection.subarray(y * width + left, y * width + right).some((coverage) => coverage > 0.25)) return true;
    }
    return false;
  });
  return selected.length === 1 ? selected[0] : null;
}

export function projectFaceProtectionRegions(regions, source, target) {
  const sourceX = (source.bounds.right - source.bounds.left) / source.width;
  const sourceY = (source.bounds.bottom - source.bounds.top) / source.height;
  const targetX = target.width / (target.bounds.right - target.bounds.left);
  const targetY = target.height / (target.bounds.bottom - target.bounds.top);
  const scale = Math.sqrt(sourceX * targetX * sourceY * targetY);
  return regions.map(({ points, padding, feather }) => ({
    points: points.map(({ x, y }) => ({
      x: (source.bounds.left - target.bounds.left + x * sourceX) * targetX,
      y: (source.bounds.top - target.bounds.top + y * sourceY) * targetY
    })),
    padding: padding * scale,
    feather: feather * scale
  }));
}

export function rasterizeFaceProtection(regions, width, height, offsetX, offsetY) {
  if (!regions?.length) return null;
  const mask = new Float32Array(width * height);
  for (const { points, padding, feather } of regions) {
    const extent = padding + feather;
    const edges = points.map(({ x, y }, i) => {
      const start = points[(i + points.length - 1) % points.length];
      const dx = x - start.x;
      const dy = y - start.y;
      return { x: start.x - offsetX, y: start.y - offsetY, dx, dy, invLengthSq: 1 / (dx * dx + dy * dy || 1) };
    });
    const xmin = Math.max(0, Math.floor(Math.min(...edges.map(({ x }) => x)) - extent));
    const xmax = Math.min(width, Math.ceil(Math.max(...edges.map(({ x }) => x)) + extent));
    const ymin = Math.max(0, Math.floor(Math.min(...edges.map(({ y }) => y)) - extent));
    const ymax = Math.min(height, Math.ceil(Math.max(...edges.map(({ y }) => y)) + extent));
    for (let y = ymin; y < ymax; y += 1) {
      for (let x = xmin; x < xmax; x += 1) {
        let inside = false;
        let distanceSq = extent * extent;
        for (const edge of edges) {
          const px = x + 0.5 - edge.x;
          const py = y + 0.5 - edge.y;
          if ((py < 0) !== (py < edge.dy) && px < edge.dx * py / edge.dy) inside = !inside;
          const along = Math.max(0, Math.min(1, (px * edge.dx + py * edge.dy) * edge.invLengthSq));
          const dx = px - along * edge.dx;
          const dy = py - along * edge.dy;
          distanceSq = Math.min(distanceSq, dx * dx + dy * dy);
        }
        const t = inside ? 0 : Math.max(0, Math.min(1, (Math.sqrt(distanceSq) - padding) / feather));
        const i = y * width + x;
        mask[i] = Math.max(mask[i], 1 - t * t * (3 - 2 * t));
      }
    }
  }
  return mask;
}
