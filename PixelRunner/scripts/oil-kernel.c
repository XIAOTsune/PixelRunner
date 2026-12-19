// Full-resolution oil rasterizer. JS owns stroke order, random draws and geometry.
// No contraction/fast-math: each byte feeds later brush decisions.
#include <wasm_simd128.h>
typedef unsigned char byte;
typedef unsigned int u32;
static inline double absd(double v) { return __builtin_fabs(v); }
// pmin/pmax avoid the scalar WebAssembly NaN propagation slow path.
// Coverage inputs are finite; select the input itself for unordered lanes.
static inline double bounded(double v, double high) {
  v128_t lo = wasm_f64x2_pmax(wasm_f64x2_splat(v), wasm_f64x2_splat(0));
  return wasm_f64x2_extract_lane(wasm_f64x2_pmin(lo, wasm_f64x2_splat(high)), 0);
}
static inline double unit(double v) { return bounded(v, 1); }
static inline double lerp(double a, double b, double t) { return t == 1 ? b : a + (b - a) * t; }
static inline double max(double a, double b) { return a > b ? a : b; }
// Mirror Uint8ClampedArray (including ties to even).
static inline byte clamp(double v) {
  return (byte)bounded(__builtin_nearbyint(v), 255);
}
static inline void mixRGB(byte *p, double dr, double dg, double db, double cover) {
  v128_t rg = wasm_f64x2_add(wasm_f64x2_make(p[0], p[1]),
    wasm_f64x2_mul(wasm_f64x2_make(dr, dg), wasm_f64x2_splat(cover)));
  v128_t rounded = wasm_i32x4_trunc_sat_f64x2_zero(wasm_f64x2_nearest(rg));
  v128_t shorts = wasm_i16x8_narrow_i32x4(rounded, rounded);
  wasm_v128_store16_lane(p, wasm_u8x16_narrow_i16x8(shorts, shorts), 0);
  p[2] = clamp(p[2] + db * cover);
}

// Intersect the scanline with each brush axis. Round outwards; exact
// coverage tests below remain authoritative, including at the tips.
static inline void restrictRow(int *lo, int *hi, double x, double shift, double axis, double radius) {
  if (absd(axis) < 1e-6) return;
  const double center = x + shift / axis, half = radius / absd(axis);
  if (center - half > *hi || center + half < *lo) { *hi = -1; return; }
  if (center - half > *lo) *lo = (int)(center - half);
  if (center + half < *hi) *hi = (int)(center + half + 1);
}

void paint(byte *pixels, byte *relief, float *hairs, int width, int x0, int x1, int y0, int y1,
    double x, double y, double cos, double sin, double length, double r, double bend, double span, int count,
    double slant, double dry, double softness, double opacity, double edgeGain, double dryGain,
    double tint, double texture, double structure, double lightGain, double visibility,
    double warmth, double pigment, double tintStrength, double c0, double c1, double c2,
    double red, double green, double blue, double rim, double thickness, double load,
    double pressure, double side, double body) {
  for (int py = y0; py <= y1; py++) {
    const double along = (py - y) * sin, across = (py - y) * cos;
    int lo = x0, hi = x1;
    if (x1 - x0 > 12) {
      restrictRow(&lo, &hi, x, (py - y) * cos, sin, span);
      restrictRow(&lo, &hi, x, (y - py) * sin, cos, length);
    }
    for (int px = lo, i = py * width + lo; px <= hi; px++, i++) {
      const double u = ((px - x) * cos + along) / length;
      if (absd(u) >= 1) continue;
      const double v = (across - (px - x) * sin) / r - bend * u * u;
      if (absd(v) >= 1 || !pixels[i * 4 + 3]) continue;
      const double f = (v + 1) * 0.5 * count;
      const int j = (int)f;
      if (j >= 511) continue;
      const double hair = hairs[j] + ((double)hairs[j + 1] - hairs[j]) * (f - j);
      const double tip = absd(u) + slant * u * v - dry * hair * 0.18;
      const double taper = tip * tip * tip * tip;
      const double edge = 1 - v * v * (softness + (1 - softness) * v * v) - taper;
      if (edge <= 0) continue;
      u32 noise = (i + 1u) * 0x9e3779b1u;
      noise ^= noise >> 16;
      const double tooth = (noise * 0x85ebca6bu) / 4294967296.0 - 0.5;
      const double bristles = dry * (hair * 1.65 + tooth * 0.6 - 0.5);
      const double cover = opacity * unit(edge * edgeGain + bristles) * unit(1 - dry * (0.5 - hair) * dryGain);
      if (!cover) continue;
      const double light = (tint + texture * (hair * 17 + tooth * 4) * structure) * lightGain * visibility;
      const int p = i * 4;
      const double drag = (1 - u) * (0.36 + hair * 0.36);
      const double tone = (warmth + pigment * (hair * 12 + v * 6)) * visibility * tintStrength;
      mixRGB(pixels + p, (c0 + light + tone + drag * red - pixels[p]), (c1 + light + drag * green - pixels[p + 1]), (c2 + light - tone + drag * blue - pixels[p + 2]), cover);
      const double ridge = 0.52 + hair * 0.51 + 0.42 * unit(1 - absd(edge - 0.28) * 4);
      double lip = 0;
      if (rim) {
        lip = 85 * rim * unit(1 - absd(edge - 0.38 - hair * 0.08) * 5.5);
        if (thickness) {
          const double raised = 128 * rim * unit(1 - absd(edge - 0.38 - hair * 0.15) * 6.5) *
            unit(1.05 + hair + u * bend * 4 - taper);
          lip = lerp(lip, raised, thickness);
        }
      }
      double deposit = load * ridge * 130 + lip - relief[i] * 0.76;
      if (pressure) {
        // The heel retains some of the previous layer. Leave a smaller bead
        // where the tufts lift, with less pigment towards the tip.
        const double shoulder = unit(1 - absd(side * v - 0.74 + u * 0.09 + bend * u * 0.21) * 6);
        const double heel = unit(1 - absd(tip - 0.79) * 9) * (0.68 - 0.32 * u);
        const double bank = max(shoulder, heel) * (1 - u * 0.36);
        deposit += pressure * (16 + 18 * hair + bank * (88 + 0.38 * relief[i]) - 0.13 * relief[i]);
      }
      relief[i] = clamp(relief[i] + deposit * cover * body);
    }
  }
}

void sweep(byte *pixels, byte *relief, float *hairs, int width, int x0, int x1, int y0, int y1,
    double x, double y, double cos, double sin, double length, double r, double bend, double span, int count,
    double spread, int groups, float *pigment, double skew, double opacity, double detail, double pressure) {
  for (int py = y0; py <= y1; py++) {
    int lo = x0, hi = x1;
    if (x1 - x0 > 12) {
      restrictRow(&lo, &hi, x, (py - y) * cos, sin, span);
      restrictRow(&lo, &hi, x, (y - py) * sin, cos, length);
    }
    for (int px = lo, p = (py * width + lo) * 4; px <= hi; px++, p += 4) {
      const double u = ((px - x) * cos + (py - y) * sin) / length;
      if (absd(u) >= 1 || !pixels[p + 3]) continue;
      const double v = (((py - y) * cos - (px - x) * sin) / r - bend * u * u) / (1 + spread * (0.46 - u * u));
      if (absd(v) >= 1) continue;
      const double g = (v + 1) * 0.5 * groups;
      const int k = (int)g * 4;
      if (k >= 124) continue;
      const double t = g - (int)(g);
      if (pigment[k + 3] < 0 || pigment[k + 7] < 0) continue;
      const double tuft = lerp(pigment[k + 3], pigment[k + 7], t) - 0.5;
      const double f = unit((v + 1) * 0.5 + tuft * u * 0.08) * count;
      const int j = (f >= count ? count - 1 : (int)f);
      const double strand = hairs[j] + ((double)hairs[j + 1] - hairs[j]) * (f - j);
      const double end = 0.81 - absd(u + skew * v) + strand * 0.41 + tuft * 0.55;
      const double mask = unit(end * 5) * unit((1 - absd(v)) * 7) * unit(0.64 + tuft * 1.2 + strand - u * 0.38);
      if (!mask) continue;
      const double red = lerp(pigment[k], pigment[k + 4], t) - pixels[p];
      const double green = lerp(pigment[k + 1], pigment[k + 5], t) - pixels[p + 1];
      const double blue = lerp(pigment[k + 2], pigment[k + 6], t) - pixels[p + 2];
      const double distance = max(absd(red), max(absd(green), absd(blue)));
      // Let contrasting paint show through, especially at high detail.
      const double cover = opacity * mask * unit(1.25 - distance / (90 - detail * 55));
      const double light = (strand * 54 + tuft * 14 - 6.5) * (0.22 + 0.78 * unit(pixels[p + 1] / 170.0));
      mixRGB(pixels + p, (red + light), (green + light), (blue + light), cover);
      // Separate tufts run out of paint at different points. Leave ridges
      // along the loaded bundles, not a uniform emboss on every thin hair.
      const int i = p / 4;
      const double bundle = unit(0.4 + tuft * 1.6 - u * 0.35);
      relief[i] = clamp(relief[i] + pressure * cover * (bundle * 108 + 21 * strand - 0.34 * relief[i]));
    }
  }
}
