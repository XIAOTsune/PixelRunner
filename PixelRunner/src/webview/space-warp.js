function clamp(value, min, max, fallback = min) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function getDetailPreservingWeight(value, sharpness = 0) {
  const t = clamp(value, 0, 1, 0);
  const curved = t * t * (3 - 2 * t);
  return lerp(t, curved, clamp(sharpness, 0, 0.72, 0));
}

function sampleBilinear(data, width, height, x, y, out, sharpness = 0) {
  const sx = clamp(x, 0, width - 1, 0);
  const sy = clamp(y, 0, height - 1, 0);
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = getDetailPreservingWeight(sx - x0, sharpness);
  const ty = getDetailPreservingWeight(sy - y0, sharpness);
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  for (let c = 0; c < 4; c += 1) {
    const a = lerp(data[i00 + c], data[i10 + c], tx);
    const b = lerp(data[i01 + c], data[i11 + c], tx);
    out[c] = lerp(a, b, ty);
  }
}

function sampleFieldBilinear(field, width, height, x, y, out) {
  const sx = clamp(x, 0, width - 1, 0);
  const sy = clamp(y, 0, height - 1, 0);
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
  for (let c = 0; c < 4; c += 1) {
    const a = lerp(field[i00 + c], field[i10 + c], tx);
    const b = lerp(field[i01 + c], field[i11 + c], tx);
    out[c] = lerp(a, b, ty);
  }
}

export { clamp, lerp, sampleBilinear, sampleFieldBilinear };

// The low-resolution field is shared by all layers. Only the full-size RGBA
// resampling runs in the worker, so no DOM or canvas APIs are needed there.
export async function renderWarp({ data, width, height }, { field, effect, detail }, checkpoint) {
  const output = new Uint8ClampedArray(data.length);
  const airflow = effect === "airflow";
  const strength = clamp(detail, 0, 100, airflow ? 48 : 58) / 100;
  const sharpness = airflow ? 0.24 + strength * 0.28 : 0.2 + strength * 0.3;
  const xScale = (field.width - 1) / Math.max(1, width - 1);
  const yScale = (field.height - 1) / Math.max(1, height - 1);
  const offset = [0, 0, 0, 0], sample = [0, 0, 0, 0];
  const rows = Math.max(1, Math.floor(262144 / width));
  for (let y = 0; y < height; y++) {
    if (y && y % rows === 0) await checkpoint(y / height);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      sampleFieldBilinear(field.data, field.width, field.height, x * xScale, y * yScale, offset);
      const dx = offset[0], dy = offset[1], mask = clamp(offset[3], 0, 1, 0);
      const mix = airflow ? clamp(mask * (0.74 + Math.min(1, Math.abs(dx) + Math.abs(dy)) * 0.035), 0, 0.98, 0) : mask;
      sampleBilinear(data, width, height, x + dx, y + dy, sample, sharpness);
      for (let c = 0; c < 3; c++) output[i + c] = data[i + c] * (1 - mix) + sample[c] * mix;
      output[i + 3] = data[i + 3];
    }
  }
  return output;
}
