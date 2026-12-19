import { boxMean } from "./box-mean.js";

const unit = x => Math.max(0, Math.min(1, x));

// Each band contributes only where the reference has more texture and
// its phase agrees with any detail still present in the generated image.
function missingBand(original, ai, mean) {
  const power = mean(original.map(x => x * x));
  const aiPower = mean(ai.map(x => x * x));
  const cross = mean(original.map((x, i) => x * ai[i]));
  for (let i = 0; i < original.length; i++) {
    const rms = Math.sqrt(power[i]), existing = Math.sqrt(aiPower[i]);
    const loss = unit((rms - existing - 0.35) / Math.max(1, rms * 0.35));
    const correlation = cross[i] / Math.max(0.001, rms * existing);
    const agreement = 1 - unit(existing / 1.5) * unit((0.65 - correlation) / 0.55);
    const texture = unit((rms - 0.8) / 1.8) * unit((28 - rms) / 14);
    const outlier = unit((3.5 * rms - Math.abs(original[i])) / Math.max(1, rms));
    power[i] = (original[i] - ai[i]) * loss * agreement * texture * outlier;
  }
  return power;
}

// Input: aligned-by-placement luma in byte units, not color-matched or warped.
// Maximum support is 2r. The caller supplies a halo and crops the output core.
export function detailCompensation(original, ai, valid, width, height, radius) {
  const r = Math.max(1, Math.round(radius));
  const fine = Math.max(1, Math.round(r / 3));
  const mean = plane => boxMean(plane, width, height, r);
  const low = mean(original), aiLow = mean(ai);
  const mid = fine === r ? low : boxMean(original, width, height, fine);
  const aiMid = fine === r ? aiLow : boxMean(ai, width, height, fine);
  const delta = missingBand(original.map((x, i) => x - mid[i]), ai.map((x, i) => x - aiMid[i]), mean);
  const medium = fine === r ? null : missingBand(mid.map((x, i) => x - low[i]), aiMid.map((x, i) => x - aiLow[i]), mean);
  // Reject the neighborhood of displaced edges, strong isolated spots and
  // transparency. A uniform exposure offset cancels in the band differences.
  const unsafe = mean(original.map((x, i) => !valid[i] || Math.abs(x - ai[i] - (low[i] - aiLow[i])) > 26 ? 1 : 0));
  for (let i = 0; i < delta.length; i++) {
    const structure = unit((48 - Math.abs(low[i] - aiLow[i])) / 24);
    const confidence = valid[i] && !unsafe[i] ? structure : 0;
    delta[i] = Math.max(-16, Math.min(16, delta[i] + (medium ? 0.55 * medium[i] : 0))) * confidence;
  }
  return delta;
}

// Linear Light: result = base + alpha * (2 * gray - 1). Use symmetric
// positive/negative carriers; transparency encodes magnitude without a
// one-level neutral-gray bias. User strength is applied as layer opacity only.
export function encodeDetailLayer(delta, stride, x, y, width, height, bitDepth) {
  const max = bitDepth === 16 ? 32768 : 255;
  const high = Math.round(max * 0.54);
  const gain = 255 * (2 * high / max - 1);
  const data = bitDepth === 16 ? new Uint16Array(width * height * 4) : new Uint8Array(width * height * 4);
  for (let row = 0, j = 0; row < height; row++) {
    for (let col = 0; col < width; col++, j += 4) {
      const d = delta[(row + y) * stride + x + col];
      if (Math.abs(d) < 0.1) continue;
      data[j] = data[j + 1] = data[j + 2] = d > 0 ? high : max - high;
      data[j + 3] = Math.round(max * Math.abs(d) / gain);
    }
  }
  return data;
}
