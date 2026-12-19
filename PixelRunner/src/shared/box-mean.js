// Separable sliding window, normalized over just the available image at edges.
// Float64 sums avoid drift across long rows. One scratch plane per pass pair.
export function boxMean(input, width, height, radius) {
  const tmp = new Float32Array(input.length);
  const out = new Float32Array(input.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x < width; x++) {
      if (x + radius < width) sum += input[row + x + radius];
      if (x > radius) sum -= input[row + x - radius - 1];
      if (x >= 0) tmp[row + x] = sum / (Math.min(width, x + radius + 1) - Math.max(0, x - radius));
    }
  }
  const sums = new Float64Array(width);
  for (let y = -radius; y < height; y++) {
    const count = Math.min(height, y + radius + 1) - Math.max(0, y - radius);
    for (let x = 0; x < width; x++) {
      if (y + radius < height) sums[x] += tmp[(y + radius) * width + x];
      if (y > radius) sums[x] -= tmp[(y - radius - 1) * width + x];
      if (y >= 0) out[y * width + x] = sums[x] / count;
    }
  }
  return out;
}
