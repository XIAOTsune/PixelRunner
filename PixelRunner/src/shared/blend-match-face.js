import { buildDenseMeshGrid, interpolateMeshOffset } from "./blend-match-warp.js";

// Inverse sampling, in preview pixels. Fit stable features only. Lip and jaw
// motion must not rotate the head or force it back to the original expression.
const ANCHORS = [33, 133, 362, 263, 168, 6, 197, 4, 98, 327];
const CHECK = [33, 133, 362, 263, 1, 61, 291, 152];
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const center = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const project = (m, p) => ({ x: m.a * p.x - m.b * p.y + m.tx, y: m.b * p.x + m.a * p.y + m.ty });

function describe(points, width, height) {
  if (!Array.isArray(points) || points.length !== 956 || !Array.from(points).every(Number.isFinite)) return null;
  const p = i => ({ x: points[2 * i], y: points[2 * i + 1] });
  const span = distance(p(33), p(263));
  const w = distance(p(234), p(454));
  const h = distance(p(10), p(152));
  const mid = center(p(10), p(152));
  if (span < 18 || w < span || w > 2.3 * span || h < span || h > 2.7 * span ||
      p(263).x - p(33).x < span * 0.6 || p(152).y - p(10).y < h * 0.6 ||
      [...ANCHORS, ...CHECK, 10, 234, 454].some(i => {
        const { x, y } = p(i);
        return x < 0 || x > width || y < 0 || y > height || distance(mid, p(i)) > h;
      })) return null;
  return { p, span, mid, w, h };
}

function fitSimilarity(ref, src) {
  const pairs = ANCHORS.map(i => ({ p: ref.p(i), q: src.p(i), weight: 1 }));
  const tolerance = Math.max(1, ref.span * 0.035);
  let m;
  // Iteratively downweight outliers (e.g. a partially hidden eye).
  for (let iter = 0; iter < 3; iter++) {
    let x = 0, y = 0, u = 0, v = 0, sum = 0;
    for (const { p, q, weight } of pairs) {
      x += weight * p.x; y += weight * p.y;
      u += weight * q.x; v += weight * q.y;
      sum += weight;
    }
    x /= sum; y /= sum; u /= sum; v /= sum;
    let dot = 0, cross = 0, norm = 0;
    for (const { p, q, weight } of pairs) {
      dot += weight * ((p.x - x) * (q.x - u) + (p.y - y) * (q.y - v));
      cross += weight * ((p.x - x) * (q.y - v) - (p.y - y) * (q.x - u));
      norm += weight * ((p.x - x) ** 2 + (p.y - y) ** 2);
    }
    const a = dot / norm, b = cross / norm;
    m = { a, b, tx: u - a * x + b * y, ty: v - b * x - a * y };
    for (const pair of pairs) {
      const error = distance(project(m, pair.p), pair.q);
      pair.weight = tolerance / Math.max(tolerance, error);
    }
  }
  const scale = Math.hypot(m.a, m.b);
  if (!(scale >= 0.86 && scale <= 1.16) || Math.abs(Math.atan2(m.b, m.a)) > 0.25 ||
      pairs.filter(pair => pair.weight >= 0.65).length < 8 ||
      distance(project(m, ref.p(1)), src.p(1)) > 0.09 * ref.span) return null;
  return m;
}

// Only move a group when its members agree on the shift. No independent
// pulling of the two mouth corners, narrowing the chin or changing eyelids.
function groupCorrections(ref, src, m) {
  const scale = Math.hypot(m.a, m.b);
  const gapChange = (i, j) => Math.abs(distance(ref.p(i), ref.p(j)) * scale - distance(src.p(i), src.p(j)));
  if (gapChange(13, 14) > 0.04 * ref.span || gapChange(61, 291) > 0.065 * ref.span) return [];
  const groups = [];
  for (const ids of [[61, 291, 0], [148, 152, 377]]) {
    const shifts = ids.map(i => {
      const q = project(m, ref.p(i));
      return { x: src.p(i).x - q.x, y: src.p(i).y - q.y };
    });
    const avg = {
      x: shifts.reduce((n, p) => n + p.x, 0) / shifts.length,
      y: shifts.reduce((n, p) => n + p.y, 0) / shifts.length
    };
    const length = Math.hypot(avg.x, avg.y);
    if (length < Math.max(0.85, 0.016 * ref.span) || length > 0.09 * ref.span ||
        shifts.some(p => distance(p, avg) > 0.035 * ref.span)) continue;
    const gain = Math.min(0.65, 0.035 * ref.span / length);
    const origin = ids[1] === 152 ? ref.p(152) : center(ref.p(61), ref.p(291));
    groups.push({ ...origin, dx: avg.x * gain, dy: avg.y * gain });
  }
  return groups;
}

function uniqueBest(scores) {
  const best = Math.min(...scores);
  return best <= 0.4 && scores.filter(s => s < best + 0.13).length === 1 ? scores.indexOf(best) : -1;
}

export function buildFaceAlignment(analysis, alignment, width, height) {
  if (!analysis) return [];
  const valid = list => Array.isArray(list) && list.length <= 4
    ? list.map(f => describe(f, width, height)).filter(Boolean) : [];
  const refs = valid(analysis?.reference);
  if (!refs.length) return [];
  const sources = valid(analysis.source);
  const local = alignment.local?.applied ? alignment.local : null;
  const mesh = local && buildDenseMeshGrid(local, width, height);
  const angle = -(alignment.sampleRotation || 0) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  function globalMap(p) {
    if (!alignment.applied) return p;
    const x = p.x - width / 2, y = p.y - height / 2;
    return {
      x: width / 2 + (x * cos - y * sin) / (alignment.sampleScaleX || 1) + (alignment.sampleDx || 0),
      y: height / 2 + (x * sin + y * cos) / (alignment.sampleScaleY || 1) + (alignment.sampleDy || 0)
    };
  }
  function currentMap(p) {
    const q = globalMap(p);
    if (!mesh) return q;
    const flow = interpolateMeshOffset(mesh, p.x, p.y);
    const amount = local.strength || 0.58;
    return { x: q.x + flow.dx * amount, y: q.y + flow.dy * amount };
  }
  const scores = refs.map(r => sources.map(s =>
    distance(globalMap(r.mid), s.mid) / r.span + Math.abs(Math.log(r.span / s.span))
  ));
  const faces = [];
  refs.forEach((ref, i) => {
    const j = uniqueBest(scores[i]);
    const src = j >= 0 && uniqueBest(scores.map(row => row[j])) === i ? sources[j] : null;
    const m = src && fitSimilarity(ref, src);
    const region = { x: ref.mid.x, y: ref.mid.y, rx: ref.w * 0.58, ry: ref.h * 0.56 };
    const threshold = Math.max(1, ref.span * 0.024);
    const old = CHECK.map(k => currentMap(ref.p(k)));
    const gridRisk = mesh && CHECK.some((k, a) => {
      const base = globalMap(ref.p(k));
      return distance(old[a], base) > threshold && old.some((q, b) => {
        const other = globalMap(ref.p(CHECK[b]));
        return Math.hypot(q.x - other.x - old[a].x + base.x, q.y - other.y - old[a].y + base.y) > threshold;
      });
    });
    // Missing/ambiguous match: only suppress a risky non-rigid mesh.
    if (!m || refs.some(other => ref !== other && distance(ref.mid, other.mid) < (ref.w + other.w) * 0.6)) {
      if (gridRisk) faces.push({ ...region, protect: true });
      return;
    }
    const groups = groupCorrections(ref, src, m);
    const errors = CHECK.map((k, n) => distance(old[n], src.p(k)));
    const fitted = CHECK.map(k => distance(project(m, ref.p(k)), src.p(k)));
    const rms = values => Math.sqrt(values.reduce((s, e) => s + e * e, 0) / values.length);
    // Avoid chasing sub-pixel detection jitter or replacing a better grid.
    const gain = rms(errors) - rms(fitted);
    if (gain < threshold * 0.3 && !(gridRisk && gain >= 0) && !(groups.length && gain >= 0)) return;
    if (!gridRisk && rms(errors) <= threshold && !groups.length) return;
    // Keep the transition band wide relative to displacement to avoid folds.
    if (CHECK.some((k, n) => distance(old[n], project(m, ref.p(k))) > 0.38 * ref.span)) {
      if (gridRisk) faces.push({ ...region, protect: true });
      return;
    }
    faces.push({ ...region, ...m, groups, radius: ref.span * 0.66 });
  });
  return faces;
}
