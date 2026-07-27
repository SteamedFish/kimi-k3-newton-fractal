/**
 * WGSL double-single (DS) library — transliteration of ds.ts, which is the
 * executable specification (Node tests validate these algorithms against f64;
 * scalar f32 ops round natively). Taylor recurrences are unrolled here from
 * the SAME coefficient tables ds.ts uses — no second source of truth.
 *
 * TwoProd uses explicit fma() rather than ds.ts's Dekker split: GPU drivers
 * freely contract `a*b ± c` into a fused multiply-add (single rounding), which
 * silently destroys the Dekker error term (observed: correct on SwiftShader,
 * garbage on a real Vulkan GPU). Explicit fma is exact on every backend; the
 * algorithms are otherwise identical and diverge from JS only in the last ulp.
 *
 * DS number: vec2<f32> (hi, lo). Complex DS: vec4<f32> (reHi, reLo, imHi, imLo).
 *
 * The library is emitted in chunks via buildDSLib(code): the transcendental
 * blocks (exp/trig/hyperbolic/sqrt Taylor machinery, ~150 lines) are included
 * only when the expression actually calls them. Polynomial shaders stay small —
 * faster to compile and a smaller miscompile surface for real GPU drivers
 * (observed: RADV/RDNA3 scattered per-pixel DS failures with the full blob).
 */

import {
  COSH_POS,
  COS_NEG,
  DS_2_OVER_PI,
  DS_INV_LN2,
  DS_LN2_HI,
  DS_LN2_LO,
  DS_LN2_LO2,
  DS_PIO2_HI,
  DS_PIO2_LO,
  DS_PIO2_LO2,
  EXP_INV,
  SINH_POS,
  SIN_NEG,
} from './ds';
import type { DS } from './ds';

/** 9-significant-digit f32 literal, always containing '.' or an exponent. */
function f32lit(v: number): string {
  const s = v.toPrecision(9);
  return s.includes('.') || s.includes('e') || s.includes('E') || s.includes('n')
    ? s
    : `${s}.0`;
}

function dsLit(pair: DS): string {
  return `vec2<f32>(${f32lit(pair[0])}, ${f32lit(pair[1])})`;
}

/**
 * Unroll ds.ts's term recurrence: term = dsMul(dsMul(term, arg), tbl[n]);
 * sum = dsAdd(sum, term) — once per table entry, in table order.
 */
function taylorRecurrence(tbl: readonly DS[], arg: string, sumVar: string, termVar: string): string {
  const lines: string[] = [];
  for (const pair of tbl) {
    lines.push(`${termVar} = dsMul(dsMul(${termVar}, ${arg}), ${dsLit(pair)});`);
    lines.push(`${sumVar} = dsAdd(${sumVar}, ${termVar});`);
  }
  return lines.join('\n  ');
}

const F = (v: number): string => f32lit(v);

/** Scalar DS arithmetic + complex add/sub/mul/div + cabs2f: always emitted. */
const DS_CORE_LIB: string = /* wgsl */ `
fn twoSum(a: f32, b: f32) -> vec2<f32> {
  let s = a + b;
  let bb = s - a;
  let err = (a - (s - bb)) + (b - bb);
  return vec2<f32>(s, err);
}
fn fastTwoSum(a: f32, b: f32) -> vec2<f32> {
  let s = a + b;
  return vec2<f32>(s, b - (s - a));
}
fn twoProd(a: f32, b: f32) -> vec2<f32> {
  let p = a * b;
  return vec2<f32>(p, fma(a, b, -p));
}
fn dsAdd(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let se = twoSum(a.x, b.x);
  return fastTwoSum(se.x, se.y + (a.y + b.y));
}
fn dsNeg(a: vec2<f32>) -> vec2<f32> { return vec2<f32>(-a.x, -a.y); }
fn dsSub(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> { return dsAdd(a, dsNeg(b)); }
fn dsMul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let pe = twoProd(a.x, b.x);
  return fastTwoSum(pe.x, pe.y + ((a.x * b.y) + (a.y * b.x)));
}
fn dsMulF32(a: vec2<f32>, s: f32) -> vec2<f32> {
  let pe = twoProd(a.x, s);
  return fastTwoSum(pe.x, pe.y + (a.y * s));
}
fn dsDiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let q1 = a.x / b.x;
  let r = dsSub(a, dsMulF32(b, q1));
  return fastTwoSum(q1, r.x / b.x);
}
fn dsDivF32(a: vec2<f32>, s: f32) -> vec2<f32> {
  return dsDiv(a, vec2<f32>(s, 0.0));
}
fn dscAdd(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  let re = dsAdd(a.xy, b.xy);
  let im = dsAdd(a.zw, b.zw);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
fn dscSub(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  let re = dsSub(a.xy, b.xy);
  let im = dsSub(a.zw, b.zw);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
fn dscNeg(a: vec4<f32>) -> vec4<f32> { return -a; }
fn dscm(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  let re = dsSub(dsMul(a.xy, b.xy), dsMul(a.zw, b.zw));
  let im = dsAdd(dsMul(a.xy, b.zw), dsMul(a.zw, b.xy));
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
fn dscMulF32(a: vec4<f32>, s: f32) -> vec4<f32> {
  let re = dsMulF32(a.xy, s);
  let im = dsMulF32(a.zw, s);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
// Max-scaled division: |b|^2 can't overflow f32 for huge Newton flings. The
// m == 0 case is unreachable (guards on |b| break first), clamped here instead
// of materializing a NaN literal.
fn dscDiv(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  let m = max(max(abs(b.x), abs(b.z)), 1e-37);
  let bsRe = dsDivF32(b.xy, m);
  let bsIm = dsDivF32(b.zw, m);
  let asRe = dsDivF32(a.xy, m);
  let asIm = dsDivF32(a.zw, m);
  let den = dsAdd(dsMul(bsRe, bsRe), dsMul(bsIm, bsIm));
  let numRe = dsAdd(dsMul(asRe, bsRe), dsMul(asIm, bsIm));
  let numIm = dsSub(dsMul(asIm, bsRe), dsMul(asRe, bsIm));
  let re = dsDiv(numRe, den);
  let im = dsDiv(numIm, den);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
// f32 magnitude from the hi limbs (max-scaled hypot): convergence checks only
// need order-of-magnitude, the lo limbs would not change any branch decision.
fn cabs2f(a: vec4<f32>) -> f32 {
  let m = max(abs(a.x), abs(a.z));
  if (m == 0.0) { return 0.0; }
  return m * length(vec2<f32>(a.x, a.z) / m);
}
`;

/** e^a scalar (Cody-Waite + Taylor). Also required by dsSinhCosh. */
const DS_EXP_LIB: string = /* wgsl */ `
const DS_LN2_HI: f32 = ${F(DS_LN2_HI)};
const DS_LN2_LO: f32 = ${F(DS_LN2_LO)};
const DS_LN2_LO2: f32 = ${F(DS_LN2_LO2)};
const DS_INV_LN2: f32 = ${F(DS_INV_LN2)};

// e^a: Cody-Waite a = k*ln2 + r, |r| <= ln2/2; 14 Taylor terms; scale by 2^k.
fn dsExp(a: vec2<f32>) -> vec2<f32> {
  let k = round(a.x * DS_INV_LN2);
  var r = dsSub(a, vec2<f32>(k * DS_LN2_HI, 0.0));
  r = dsSub(r, twoProd(k, DS_LN2_LO));
  r = dsSub(r, twoProd(k, DS_LN2_LO2));
  var sum = vec2<f32>(1.0, 0.0);
  var term = vec2<f32>(1.0, 0.0);
  ${taylorRecurrence(EXP_INV, 'r', 'sum', 'term')}
  let scale = exp2(k);
  return vec2<f32>(sum.x * scale, sum.y * scale);
}
`;

/** (sin, cos) scalar pair (Cody-Waite + Taylor + quadrant swap). */
const DS_TRIG_LIB: string = /* wgsl */ `
const DS_PIO2_HI: f32 = ${F(DS_PIO2_HI)};
const DS_PIO2_LO: f32 = ${F(DS_PIO2_LO)};
const DS_PIO2_LO2: f32 = ${F(DS_PIO2_LO2)};
const DS_2_OVER_PI: f32 = ${F(DS_2_OVER_PI)};

// sin(a), cos(a) as (sin, cos) in (.xy, .zw): Cody-Waite a = k*(pi/2) + r,
// |r| <= pi/4; 8 Taylor terms each; exact quadrant swap.
fn dsSinCos(a: vec2<f32>) -> vec4<f32> {
  let k = round(a.x * DS_2_OVER_PI);
  var r = dsSub(a, vec2<f32>(k * DS_PIO2_HI, 0.0));
  r = dsSub(r, twoProd(k, DS_PIO2_LO));
  r = dsSub(r, twoProd(k, DS_PIO2_LO2));
  let r2 = dsMul(r, r);
  var sn = r;
  var termS = r;
  ${taylorRecurrence(SIN_NEG, 'r2', 'sn', 'termS')}
  var cs = vec2<f32>(1.0, 0.0);
  var termC = vec2<f32>(1.0, 0.0);
  ${taylorRecurrence(COS_NEG, 'r2', 'cs', 'termC')}
  let q = ((i32(k) % 4) + 4) % 4;
  if (q == 1) { return vec4<f32>(cs.x, cs.y, -sn.x, -sn.y); }
  if (q == 2) { return vec4<f32>(-sn.x, -sn.y, -cs.x, -cs.y); }
  if (q == 3) { return vec4<f32>(-cs.x, -cs.y, sn.x, sn.y); }
  return vec4<f32>(sn.x, sn.y, cs.x, cs.y);
}
`;

/** (sinh, cosh) scalar pair; depends on DS_EXP_LIB. */
const DS_HYP_LIB: string = /* wgsl */ `
// sinh(a), cosh(a) in (.xy, .zw): |a| < 0.5 direct Taylor (avoids e^a - e^-a
// cancellation), otherwise via dsExp.
fn dsSinhCosh(a: vec2<f32>) -> vec4<f32> {
  if (abs(a.x) < 0.5) {
    let a2 = dsMul(a, a);
    var sh = a;
    var tS = a;
    ${taylorRecurrence(SINH_POS, 'a2', 'sh', 'tS')}
    var ch = vec2<f32>(1.0, 0.0);
    var tC = vec2<f32>(1.0, 0.0);
    ${taylorRecurrence(COSH_POS, 'a2', 'ch', 'tC')}
    return vec4<f32>(sh.x, sh.y, ch.x, ch.y);
  }
  let e = dsExp(a);
  let einv = dsDiv(vec2<f32>(1.0, 0.0), e);
  let sh = dsMulF32(dsSub(e, einv), 0.5);
  let ch = dsMulF32(dsAdd(e, einv), 0.5);
  return vec4<f32>(sh.x, sh.y, ch.x, ch.y);
}
`;

/** Complex exp: needs DS_EXP_LIB + DS_TRIG_LIB. */
const DSC_EXP_LIB: string = /* wgsl */ `
fn dscExp(c: vec4<f32>) -> vec4<f32> {
  let m = dsExp(c.xy);
  let trig = dsSinCos(c.zw);
  let re = dsMul(m, trig.zw);
  let im = dsMul(m, trig.xy);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
`;

/** Complex sin/cos: needs DS_TRIG_LIB + DS_HYP_LIB. */
const DSC_TRIG_LIB: string = /* wgsl */ `
fn dscSin(c: vec4<f32>) -> vec4<f32> {
  let trig = dsSinCos(c.xy);
  let hyp = dsSinhCosh(c.zw);
  let re = dsMul(trig.xy, hyp.zw);
  let im = dsMul(trig.zw, hyp.xy);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
fn dscCos(c: vec4<f32>) -> vec4<f32> {
  let trig = dsSinCos(c.xy);
  let hyp = dsSinhCosh(c.zw);
  let re = dsMul(trig.zw, hyp.zw);
  let im = dsNeg(dsMul(trig.xy, hyp.xy));
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
`;

/** Complex sinh/cosh: needs DS_HYP_LIB + DS_TRIG_LIB. */
const DSC_HYP_LIB: string = /* wgsl */ `
fn dscSinh(c: vec4<f32>) -> vec4<f32> {
  let hyp = dsSinhCosh(c.xy);
  let trig = dsSinCos(c.zw);
  let re = dsMul(hyp.xy, trig.zw);
  let im = dsMul(hyp.zw, trig.xy);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
fn dscCosh(c: vec4<f32>) -> vec4<f32> {
  let hyp = dsSinhCosh(c.xy);
  let trig = dsSinCos(c.zw);
  let re = dsMul(hyp.zw, trig.zw);
  let im = dsMul(hyp.xy, trig.xy);
  return vec4<f32>(re.x, re.y, im.x, im.y);
}
`;

/** Complex sqrt: needs only the core (dscDiv). */
const DSC_SQRT_LIB: string = /* wgsl */ `
// Principal sqrt: stable f32 seed, then 3 DS Newton refinements (error squares
// each step: 1e-7 -> 1e-14 -> DS floor).
fn dscSqrt(c: vec4<f32>) -> vec4<f32> {
  let x = c.x;
  let y = c.z;
  let m = max(abs(x), abs(y));
  if (m == 0.0) { return vec4<f32>(0.0); }
  let len = m * length(vec2<f32>(x / m, y / m));
  var sre: f32;
  var sim: f32;
  if (x >= 0.0) {
    sre = sqrt(0.5 * (len + x));
    sim = y / (2.0 * sre);
  } else {
    sim = sqrt(0.5 * (len - x));
    if (y < 0.0) { sim = -sim; }
    sre = y / (2.0 * sim);
  }
  var r = vec4<f32>(sre, 0.0, sim, 0.0);
  for (var i = 0; i < 3; i = i + 1) {
    r = dscMulF32(dscAdd(r, dscDiv(c, r)), 0.5);
  }
  return r;
}
`;

/**
 * Assemble the DS library for a generated shader body: core always, plus the
 * transcendental chunks the emitted expression code actually references
 * (dependency closure: sin/cos/sinh/cosh pull trig+hyperbolic+exp).
 */
export function buildDSLib(emittedCode: string): string {
  const useExp = emittedCode.includes('dscExp(');
  const useTrig = emittedCode.includes('dscSin(') || emittedCode.includes('dscCos(');
  const useHyp = emittedCode.includes('dscSinh(') || emittedCode.includes('dscCosh(');
  const useSqrt = emittedCode.includes('dscSqrt(');
  const needExp = useExp || useTrig || useHyp; // hyperbolic + complex wrappers route through dsExp
  const needTrig = useExp || useTrig || useHyp;
  const needHyp = useTrig || useHyp;
  const parts: string[] = [DS_CORE_LIB];
  if (needExp) parts.push(DS_EXP_LIB);
  if (needTrig) parts.push(DS_TRIG_LIB);
  if (needHyp) parts.push(DS_HYP_LIB);
  if (useSqrt) parts.push(DSC_SQRT_LIB);
  if (useExp) parts.push(DSC_EXP_LIB);
  if (useTrig) parts.push(DSC_TRIG_LIB);
  if (useHyp) parts.push(DSC_HYP_LIB);
  return parts.join('\n');
}
