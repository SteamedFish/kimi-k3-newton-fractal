import { buildDSLib } from './ds-wgsl';

/**
 * Builds the complete WGSL module for the Newton fractal render pass.
 * `fExpr` / `dfExpr` are expression snippets produced by parser.emitWGSL and follow
 * the emission contract documented in src/parser/index.ts — this module MUST define
 * every helper they may reference (cadd…cconj, cabs, carg) plus:
 *
 *   struct U {
 *     center: vec4<f32>,          // cxHi, cxLo, cyHi, cyLo (double-single split)
 *     params0: vec4<f32>,         // x: scalePerDevicePx, y: maxIter, z: numRoots, w: numConsts
 *     consts: array<vec4<f32>,4>, // up to 16 slider constants
 *     roots:  array<vec4<f32>,8>, // up to 16 roots, .xy = complex position
 *   };
 *   @group(0) @binding(0) var<uniform> u: U;
 *   @group(0) @binding(1) var palTex: texture_2d<f32>;  // 256x1 RGBA palette
 *   @group(0) @binding(2) var palSamp: sampler;         // linear, clamp-to-edge
 *
 * Coordinate mapping per fragment (device pixel px, resolution res):
 *   off = (px - 0.5 * res) * u.params0.x;  re = (u.center.x + off.x) + u.center.y;
 *   im coordinate analogous with flipped screen y.
 *
 * Coloring: converged root index k -> palette u = (numRoots==1) ? 0.5 : k/(numRoots-1);
 * brightness shaded by iteration count; non-converged pixels near-black; when
 * numRoots == 0 fall back to palette-by-iteration so the view is never blank.
 * Newton loop: early exit when |f(z)| < 1e-6 or |dz| < 1e-12; division guarded
 * against near-zero derivative.
 */
export function buildShader(fExpr: string, dfExpr: string): string {
  return /* wgsl */ `
fn cadd(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> { return a + b; }
fn csub(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> { return a - b; }
fn cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}
fn cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  // a/b = (a/|b|) * conj(b/|b|): scaling by |b| first avoids the |a|*|b| and
  // |b|^2 intermediates, which overflow f32 long before the quotient itself
  // does (e.g. Newton flings near critical points reach |z| ~ 1e9).
  let m = cabs(b);
  let t = vec2<f32>(b.x / m, -b.y / m);
  let s = a / m;
  return vec2<f32>(s.x * t.x - s.y * t.y, s.x * t.y + s.y * t.x);
}
fn cneg(a: vec2<f32>) -> vec2<f32> { return -a; }
fn cconj(a: vec2<f32>) -> vec2<f32> { return vec2<f32>(a.x, -a.y); }
fn cabs(a: vec2<f32>) -> f32 {
  // max-scaled hypot: length(a) squares internally and overflows f32 for
  // |a| > ~1.8e19, which Newton flings near critical points exceed.
  let m = max(abs(a.x), abs(a.y));
  if (m == 0.0) { return 0.0; }
  return m * length(a / m);
}
fn carg(a: vec2<f32>) -> f32 { return atan2(a.y, a.x); }
fn cexp(a: vec2<f32>) -> vec2<f32> {
  let e = exp(a.x);
  return vec2<f32>(e * cos(a.y), e * sin(a.y));
}
fn clog(a: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(log(cabs(a)), atan2(a.y, a.x));
}
fn csqrt(a: vec2<f32>) -> vec2<f32> {
  let r = cabs(a);
  if (r == 0.0) { return vec2<f32>(0.0, 0.0); }
  // Numerically stable branch: the cancelled component is obtained by division
  // instead of sqrt(r - x), which loses all precision when r ≈ x (y ≈ 0, x > 0)
  // and previously made |sqrt(z)| collapse to the real value, faking convergence.
  if (a.x >= 0.0) {
    let re = sqrt(0.5 * (r + a.x));
    return vec2<f32>(re, a.y / (2.0 * re));
  }
  var im = sqrt(0.5 * (r - a.x));
  if (a.y < 0.0) { im = -im; }
  return vec2<f32>(a.y / (2.0 * im), im);
}
fn cpow(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> { return cexp(cmul(b, clog(a))); }
fn csin(a: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(sin(a.x) * cosh(a.y), cos(a.x) * sinh(a.y));
}
fn ccos(a: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(cos(a.x) * cosh(a.y), -sin(a.x) * sinh(a.y));
}
fn ctan(a: vec2<f32>) -> vec2<f32> { return cdiv(csin(a), ccos(a)); }
fn csinh(a: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(sinh(a.x) * cos(a.y), cosh(a.x) * sin(a.y));
}
fn ccosh(a: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(cosh(a.x) * cos(a.y), sinh(a.x) * sin(a.y));
}
fn ctanh(a: vec2<f32>) -> vec2<f32> { return cdiv(csinh(a), ccosh(a)); }

struct U {
  center: vec4<f32>,
  params0: vec4<f32>,
  consts: array<vec4<f32>, 4>,
  roots: array<vec4<f32>, 8>,
};

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var palTex: texture_2d<f32>;
@group(0) @binding(2) var palSamp: sampler;

@vertex
fn vsMain(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  return vec4<f32>(pos[vi], 0.0, 1.0);
}

@fragment
fn fsMain(@builtin(position) fc: vec4<f32>) -> @location(0) vec4<f32> {
  // The uniform struct carries no framebuffer resolution, so the documented
  // (px - 0.5 * res) centering is folded into u.center on the CPU in float64:
  // u.center = splitHiLo(c - 0.5 * res * scalePerDevicePx) per axis, y sign-flipped.
  // off = px * scalePerDevicePx below is algebraically identical to the
  // documented mapping and preserves the double-single reconstruction order.
  let off = fc.xy * u.params0.x;
  let re = (u.center.x + off.x) + u.center.y;
  let im = (u.center.z - off.y) + u.center.w;
  var z = vec2<f32>(re, im);

  let maxIter = max(u32(u.params0.y), 1u);
  let numRoots = min(u32(u.params0.z), 16u);

  var iter = 0u;
  var converged = false;
  for (var i = 0u; i < maxIter; i = i + 1u) {
    let fz = ${fExpr};
    if (cabs(fz) < 1e-6) {
      converged = true;
      break;
    }
    let dfz = ${dfExpr};
    if (cabs(dfz) < 1e-16) {
      break;
    }
    let dz = cdiv(fz, dfz);
    z = z - dz;
    iter = iter + 1u;
    if (z.x != z.x || z.y != z.y) {
      break;
    }
    if (cabs(z) > 1e12) {
      break;
    }
    // Relative step tolerance: f32's absolute evaluation error grows with the
    // largest intermediate (cosh/sinh, high powers), so a fixed |dz| floor is
    // unreachable for expressions like sin(z) + z^2 + a.
    if (cabs(dz) < 1e-6 * max(1.0, cabs(z))) {
      converged = true;
      break;
    }
  }

  var t = 0.0;
  var shade = 1.0;
  var black = false;
  if (converged) {
    // Tracked roots carry their persistent color-slot position in u.roots[k].z
    // (assigned CPU-side, stable for the whole expression session). Roots beyond
    // the slot budget get a stable integer hash of the converged position — no
    // argument/angle is used, so collinear roots (sin(z): all roots on the real
    // axis) still get distinct colors and no basin can split at a branch cut.
    var best = 1e30;
    var bestT = -1.0;
    let nR = min(numRoots, 8u);
    for (var k = 0u; k < nR; k = k + 1u) {
      let rv = u.roots[k];
      let d = distance(z, rv.xy);
      if (d < best) {
        best = d;
        bestT = rv.z;
      }
    }
    if (best < 1e-3) {
      t = bestT;
    } else {
      let qx = floor(z.x * 500.0 + 0.5);
      let qy = floor(z.y * 500.0 + 0.5);
      var h = bitcast<u32>(qx) ^ (bitcast<u32>(qy) * 0x27d4eb2du);
      h = h ^ (h >> 15u);
      h = h * 0x85ebca6bu;
      h = h ^ (h >> 13u);
      h = h * 0xc2b2ae35u;
      h = h ^ (h >> 16u);
      t = f32(h & 8388607u) / 8388608.0;
    }
    shade = 1.0 - 0.8 * pow(f32(iter) / f32(maxIter), 0.6);
  } else {
    black = true;
  }

    // textureSample requires uniform control flow: sample unconditionally and
  // select the final color afterwards.
  let sampled = textureSample(palTex, palSamp, vec2<f32>(clamp(t, 0.0, 1.0), 0.5)).rgb;
  var color = vec3<f32>(0.02, 0.02, 0.02);
  if (!black) {
    color = sampled * shade;
  }
  return vec4<f32>(color, 1.0);
}
`;
}

/**
 * Deep-zoom variant: the whole Newton iteration runs in double-single
 * arithmetic (vec4 z, DS uniforms, 1e-12 tolerances — see docs/research.md
 * §5.4). `fExprDS` / `dfExprDS` come from parser.emitWGSLDS and reference the
 * dsc* helpers from the DS library. Root matching reconstructs f32 positions
 * (it only needs WHICH root); the hash fallback uses the DS lo limbs, which
 * carry the sub-f32-ulp detail that distinguishes convergence points at any
 * zoom depth.
 */
export function buildShaderDS(fExprDS: string, dfExprDS: string): string {
  const body = `${fExprDS}\n${dfExprDS}`;
  return /* wgsl */ `
${buildDSLib(body)}

struct UDS {
  center: vec4<f32>,          // cxHi, cxLo, cyHi, cyLo
  params0: vec4<f32>,         // x: scaleHi, y: scaleLo, z: maxIter, w: numRoots
  params1: vec4<f32>,         // x: numConsts
  consts: array<vec4<f32>, 8>,  // 16 slider constants as DS reals, 2 per vec4
  roots: array<vec4<f32>, 8>,   // DS root positions: reHi, reLo, imHi, imLo
  rootT: array<vec4<f32>, 2>,   // 8 palette slot positions
};

@group(0) @binding(0) var<uniform> u: UDS;
@group(0) @binding(1) var palTex: texture_2d<f32>;
@group(0) @binding(2) var palSamp: sampler;

@vertex
fn vsMain(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  return vec4<f32>(pos[vi], 0.0, 1.0);
}

@fragment
fn fsMain(@builtin(position) fc: vec4<f32>) -> @location(0) vec4<f32> {
  // z0 = center + px * scale with a real TwoSum at every step — the f32
  // pipeline's plain (hi + off) add is exactly the absorption wall this
  // pipeline exists to remove (docs/research.md §5.1).
  let scaleDS = vec2<f32>(u.params0.x, u.params0.y);
  let offRe = dsMulF32(scaleDS, fc.x);
  let offIm = dsMulF32(scaleDS, -fc.y);
  let zre = dsAdd(u.center.xy, offRe);
  let zim = dsAdd(u.center.zw, offIm);
  var z = vec4<f32>(zre.x, zre.y, zim.x, zim.y);

  let maxIter = max(u32(u.params0.z), 1u);
  let numRoots = min(u32(u.params0.w), 8u);

  var iter = 0u;
  var converged = false;
  for (var i = 0u; i < maxIter; i = i + 1u) {
    let fz = ${fExprDS};
    if (cabs2f(fz) < 1e-12) {
      converged = true;
      break;
    }
    let dfz = ${dfExprDS};
    if (cabs2f(dfz) < 1e-30) {
      break;
    }
    let dz = dscDiv(fz, dfz);
    z = dscSub(z, dz);
    iter = iter + 1u;
    if (z.x != z.x || z.z != z.z) {
      break;
    }
    if (cabs2f(z) > 1e12) {
      break;
    }
    if (cabs2f(dz) < 1e-12 * max(1.0, cabs2f(z))) {
      converged = true;
      break;
    }
  }

  var t = 0.0;
  var shade = 1.0;
  var black = false;
  if (converged) {
    let zf = vec2<f32>(z.x + z.y, z.z + z.w);
    var best = 1e30;
    var bestT = -1.0;
    for (var k = 0u; k < numRoots; k = k + 1u) {
      let rv = u.roots[k];
      let rf = vec2<f32>(rv.x + rv.y, rv.z + rv.w);
      let d = distance(zf, rf);
      if (d < best) {
        best = d;
        bestT = u.rootT[k >> 2u][k & 3u];
      }
    }
    if (best < 1e-3) {
      t = bestT;
    } else {
      var h = bitcast<u32>(z.y) ^ (bitcast<u32>(z.w) * 0x27d4eb2du);
      h = h ^ (h >> 15u);
      h = h * 0x85ebca6bu;
      h = h ^ (h >> 13u);
      h = h * 0xc2b2ae35u;
      h = h ^ (h >> 16u);
      t = f32(h & 8388607u) / 8388608.0;
    }
    shade = 1.0 - 0.8 * pow(f32(iter) / f32(maxIter), 0.6);
  } else {
    black = true;
  }

  let sampled = textureSample(palTex, palSamp, vec2<f32>(clamp(t, 0.0, 1.0), 0.5)).rgb;
  var color = vec3<f32>(0.02, 0.02, 0.02);
  if (!black) {
    color = sampled * shade;
  }
  return vec4<f32>(color, 1.0);
}
`;
}
