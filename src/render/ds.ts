/**
 * Double-single (DS) arithmetic — reference implementation.
 *
 * A DS number is an unevaluated pair of float32 values [hi, lo] representing
 * hi + lo with ~48-bit effective mantissa (~2× f32 precision). This module is
 * the executable specification for the WGSL DS library in ds-wgsl.ts: every
 * operation is rounded with Math.fround and TwoProd uses the Dekker split
 * (no fma), so JS and WGSL compute bit-identical results and the Node tests
 * (scripts/test-ds.mjs) validate the shader algorithms by construction.
 *
 * DS extends the MANTISSA, not the exponent range: values must stay within
 * the f32 normal range (~[1.2e-38, 3.4e38]); intermediates below that lose
 * the lo limb silently, which sits under the DS noise floor anyway.
 *
 * Complex DS (DSC) is [reHi, reLo, imHi, imLo] — the WGSL vec4<f32> layout.
 *
 * This file is erasable-syntax-only TypeScript: Node's type stripping runs
 * the tests directly against it.
 */

export type DS = [number, number];
export type DSC = [number, number, number, number];

const f = Math.fround;

/** Split a float64 into the f32 pair transported to the GPU: hi + lo === v. */
export function splitF64(v: number): DS {
  const hi = f(v);
  return [hi, f(v - hi)];
}

/* ---------------- scalar primitives ---------------- */

/** Knuth TwoSum: exact — hi + lo equals a + b in float64. */
export function twoSum(a: number, b: number): DS {
  const s = f(a + b);
  const bb = f(s - a);
  const err = f(f(a - f(s - bb)) + f(b - bb));
  return [s, err];
}

/** FastTwoSum (requires |a| >= |b|, or b exact-absorbable): exact. */
export function fastTwoSum(a: number, b: number): DS {
  const s = f(a + b);
  return [s, f(b - f(s - a))];
}

/** Dekker split of an f32 into two 12-bit halves. */
function dekkerSplit(a: number): DS {
  const c = f(a * 4097); // 2^12 + 1
  const hi = f(c - f(c - a));
  return [hi, f(a - hi)];
}

/** Dekker TwoProd (no fma — JS parity): exact — hi + lo equals a * b in f64. */
export function twoProd(a: number, b: number): DS {
  const p = f(a * b);
  const [ah, al] = dekkerSplit(a);
  const [bh, bl] = dekkerSplit(b);
  const err = f(f(f(f(f(ah * bh) - p) + f(ah * bl)) + f(al * bh)) + f(al * bl));
  return [p, err];
}

export function dsAdd(a: DS, b: DS): DS {
  const [s, e] = twoSum(a[0], b[0]);
  return fastTwoSum(s, f(e + f(a[1] + b[1])));
}

export function dsNeg(a: DS): DS {
  return [-a[0], -a[1]];
}

export function dsSub(a: DS, b: DS): DS {
  return dsAdd(a, dsNeg(b));
}

export function dsMul(a: DS, b: DS): DS {
  const [p, e] = twoProd(a[0], b[0]);
  return fastTwoSum(p, f(e + f(f(a[0] * b[1]) + f(a[1] * b[0]))));
}

/** DS × exact f32 scalar (cheaper than full dsMul; s needs no error limb). */
export function dsMulF32(a: DS, s: number): DS {
  const [p, e] = twoProd(a[0], s);
  return fastTwoSum(p, f(e + f(a[1] * s)));
}

export function dsDiv(a: DS, b: DS): DS {
  const q1 = f(a[0] / b[0]);
  const r = dsSub(a, dsMulF32(b, q1));
  return fastTwoSum(q1, f(r[0] / b[0]));
}

/** DS ÷ exact f32 scalar. */
export function dsDivF32(a: DS, s: number): DS {
  return dsDiv(a, [s, 0]);
}

/* ---------------- constants (shared with the WGSL library) ---------------- */

/**
 * Cody-Waite splits: the HI parts carry few enough significant bits that
 * k * HI is exact in f32 for the k ranges we reduce over, and LO2 carries the
 * split to ~3 limbs so the k-amplified residual stays under the DS floor
 * (2 limbs leave ~ulp(LO) ≈ 1e-11, which k already ruins at k ≈ 30).
 *  ln2  = 0.693359375 (11 bits) + DS_LN2_LO + DS_LN2_LO2; exact k*HI for |k| < 4096
 *  pi/2 = 1.57080078125 (12 bits) + DS_PIO2_LO + DS_PIO2_LO2; |k| < 2048
 */
export const DS_LN2_HI = 0.693359375;
export const DS_LN2_LO = f(0.6931471805599453 - 0.693359375);
export const DS_LN2_LO2 = f(0.6931471805599453 - 0.693359375 - DS_LN2_LO);
export const DS_PIO2_HI = 1.57080078125;
export const DS_PIO2_LO = f(1.5707963267948966 - 1.57080078125);
export const DS_PIO2_LO2 = f(1.5707963267948966 - 1.57080078125 - DS_PIO2_LO);
export const DS_INV_LN2 = f(1.4426950408889634);
export const DS_2_OVER_PI = f(0.6366197723675814);

/** Taylor coefficient tables as DS pairs (1/n is not f32-exact for most n).
 *  Exported for ds-wgsl.ts, which unrolls the same recurrences into WGSL. */
export const EXP_INV: DS[] = []; // 1/n, n = 1..14
for (let n = 1; n <= 14; n++) EXP_INV.push(splitF64(1 / n));
export const SIN_NEG: DS[] = []; // -1/((2n)(2n+1)), n = 1..8
for (let n = 1; n <= 8; n++) SIN_NEG.push(splitF64(-1 / (2 * n * (2 * n + 1))));
export const COS_NEG: DS[] = []; // -1/((2n-1)(2n)), n = 1..8
for (let n = 1; n <= 8; n++) COS_NEG.push(splitF64(-1 / (2 * n * (2 * n - 1))));
export const SINH_POS: DS[] = []; // 1/((2n)(2n+1)), n = 1..7
for (let n = 1; n <= 7; n++) SINH_POS.push(splitF64(1 / (2 * n * (2 * n + 1))));
export const COSH_POS: DS[] = []; // 1/((2n-1)(2n)), n = 1..7
for (let n = 1; n <= 7; n++) COSH_POS.push(splitF64(1 / (2 * n * (2 * n - 1))));

/* ---------------- scalar transcendentals ---------------- */

/**
 * e^a to DS precision. Cody-Waite: a = k·ln2 + r, |r| ≤ ln2/2 ≈ 0.347;
 * 14 Taylor terms leave < 5e-18; result scaled by 2^k (exact).
 * WGSL f32 `exp` alone has ~6e-8 error — unusable at DS level, hence this.
 */
export function dsExp(a: DS): DS {
  const k = Math.round(f(a[0] * DS_INV_LN2));
  let r = dsSub(a, [f(k * DS_LN2_HI), 0]);
  r = dsSub(r, twoProd(f(k), DS_LN2_LO));
  r = dsSub(r, twoProd(f(k), DS_LN2_LO2));
  let sum: DS = [1, 0];
  let term: DS = [1, 0];
  for (let n = 1; n <= 14; n++) {
    term = dsMul(dsMul(term, r), EXP_INV[n - 1]);
    sum = dsAdd(sum, term);
  }
  const scale = Math.pow(2, k);
  return [f(sum[0] * scale), f(sum[1] * scale)];
}

/**
 * sin(a), cos(a) to DS precision. Cody-Waite: a = k·(pi/2) + r, |r| ≤ pi/4;
 * k·PIO2_LO is multiplied with twoProd so the reduced argument keeps DS
 * accuracy for |a| up to a few thousand. 8 Taylor terms each (< 1.5e-15);
 * quadrant swap is exact. Argument |a.hi| ≳ 3000 quietly degrades (k·HI loses
 * exactness) — Newton iterates in this explorer stay far below that.
 */
export function dsSinCos(a: DS): [DS, DS] {
  const k = Math.round(f(a[0] * DS_2_OVER_PI));
  let r = dsSub(a, [f(k * DS_PIO2_HI), 0]);
  r = dsSub(r, twoProd(f(k), DS_PIO2_LO));
  r = dsSub(r, twoProd(f(k), DS_PIO2_LO2));
  const r2 = dsMul(r, r);
  let sn = r;
  let termS = r;
  for (let n = 1; n <= 8; n++) {
    termS = dsMul(dsMul(termS, r2), SIN_NEG[n - 1]);
    sn = dsAdd(sn, termS);
  }
  let cs: DS = [1, 0];
  let termC: DS = [1, 0];
  for (let n = 1; n <= 8; n++) {
    termC = dsMul(dsMul(termC, r2), COS_NEG[n - 1]);
    cs = dsAdd(cs, termC);
  }
  const q = ((k % 4) + 4) % 4;
  if (q === 1) return [cs, dsNeg(sn)];
  if (q === 2) return [dsNeg(sn), dsNeg(cs)];
  if (q === 3) return [dsNeg(cs), sn];
  return [sn, cs];
}

/**
 * sinh(a), cosh(a) to DS precision. |a| < 0.5: direct Taylor (7 terms) —
 * avoids the e^a − e^−a cancellation; otherwise via dsExp (overflows to
 * ±Infinity past |a| ≈ 87, the f32 range limit).
 */
export function dsSinhCosh(a: DS): [DS, DS] {
  if (Math.abs(a[0]) < 0.5) {
    const a2 = dsMul(a, a);
    let sh = a;
    let tS = a;
    for (let n = 1; n <= 7; n++) {
      tS = dsMul(dsMul(tS, a2), SINH_POS[n - 1]);
      sh = dsAdd(sh, tS);
    }
    let ch: DS = [1, 0];
    let tC: DS = [1, 0];
    for (let n = 1; n <= 7; n++) {
      tC = dsMul(dsMul(tC, a2), COSH_POS[n - 1]);
      ch = dsAdd(ch, tC);
    }
    return [sh, ch];
  }
  const e = dsExp(a);
  const einv = dsDiv([1, 0], e);
  return [dsMulF32(dsSub(e, einv), 0.5), dsMulF32(dsAdd(e, einv), 0.5)];
}

/* ---------------- complex layer (DSC = [reHi, reLo, imHi, imLo]) ---------------- */

function reOf(c: DSC): DS {
  return [c[0], c[1]];
}

function imOf(c: DSC): DS {
  return [c[2], c[3]];
}

function pack(re: DS, im: DS): DSC {
  return [re[0], re[1], im[0], im[1]];
}

export function dscAdd(a: DSC, b: DSC): DSC {
  return pack(dsAdd(reOf(a), reOf(b)), dsAdd(imOf(a), imOf(b)));
}

export function dscSub(a: DSC, b: DSC): DSC {
  return pack(dsSub(reOf(a), reOf(b)), dsSub(imOf(a), imOf(b)));
}

export function dscNeg(a: DSC): DSC {
  return [-a[0], -a[1], -a[2], -a[3]];
}

export function dscm(a: DSC, b: DSC): DSC {
  return pack(
    dsSub(dsMul(reOf(a), reOf(b)), dsMul(imOf(a), imOf(b))),
    dsAdd(dsMul(reOf(a), imOf(b)), dsMul(imOf(a), reOf(b))),
  );
}

/** Complex DS × exact f32 scalar. */
export function dscMulF32(a: DSC, s: number): DSC {
  return pack(dsMulF32(reOf(a), s), dsMulF32(imOf(a), s));
}

/**
 * a / b with max-scaling (same trick as the f32 shader): dividing both
 * operands by m = max(|b.re|, |b.im|) keeps every intermediate bounded, so
 * |b|^2 can't overflow f32 for huge Newton flings.
 */
export function dscDiv(a: DSC, b: DSC): DSC {
  const m = Math.max(Math.abs(b[0]), Math.abs(b[2]));
  if (m === 0) return [NaN, NaN, NaN, NaN];
  const bsRe = dsDivF32(reOf(b), m);
  const bsIm = dsDivF32(imOf(b), m);
  const asRe = dsDivF32(reOf(a), m);
  const asIm = dsDivF32(imOf(a), m);
  const den = dsAdd(dsMul(bsRe, bsRe), dsMul(bsIm, bsIm));
  const numRe = dsAdd(dsMul(asRe, bsRe), dsMul(asIm, bsIm));
  const numIm = dsSub(dsMul(asIm, bsRe), dsMul(asRe, bsIm));
  return pack(dsDiv(numRe, den), dsDiv(numIm, den));
}

/** e^c = e^re · (cos im + i·sin im). */
export function dscExp(c: DSC): DSC {
  const m = dsExp(reOf(c));
  const [sn, cs] = dsSinCos(imOf(c));
  return pack(dsMul(m, cs), dsMul(m, sn));
}

/** sin(a+bi) = sin a·cosh b + i·cos a·sinh b. */
export function dscSin(c: DSC): DSC {
  const [snA, csA] = dsSinCos(reOf(c));
  const [shB, chB] = dsSinhCosh(imOf(c));
  return pack(dsMul(snA, chB), dsMul(csA, shB));
}

/** cos(a+bi) = cos a·cosh b − i·sin a·sinh b. */
export function dscCos(c: DSC): DSC {
  const [snA, csA] = dsSinCos(reOf(c));
  const [shB, chB] = dsSinhCosh(imOf(c));
  return pack(dsMul(csA, chB), dsNeg(dsMul(snA, shB)));
}

/** sinh(a+bi) = sinh a·cos b + i·cosh a·sin b. */
export function dscSinh(c: DSC): DSC {
  const [shA, chA] = dsSinhCosh(reOf(c));
  const [snB, csB] = dsSinCos(imOf(c));
  return pack(dsMul(shA, csB), dsMul(chA, snB));
}

/** cosh(a+bi) = cosh a·cos b + i·sinh a·sin b. */
export function dscCosh(c: DSC): DSC {
  const [shA, chA] = dsSinhCosh(reOf(c));
  const [snB, csB] = dsSinCos(imOf(c));
  return pack(dsMul(chA, csB), dsMul(shA, snB));
}

/**
 * Principal square root: f32 seed via the numerically stable formula from the
 * f32 shader, then 3 Newton refinements r ← (r + c/r)/2 in full DS (error
 * squares each step: 1e-7 → 1e-14 → DS floor).
 */
export function dscSqrt(c: DSC): DSC {
  const x = c[0];
  const y = c[2];
  const m = Math.max(Math.abs(x), Math.abs(y));
  if (m === 0) return [0, 0, 0, 0];
  const len = m * Math.hypot(x / m, y / m);
  let sre: number;
  let sim: number;
  if (x >= 0) {
    sre = Math.sqrt(0.5 * (len + x));
    sim = y / (2 * sre);
  } else {
    sim = Math.sqrt(0.5 * (len - x));
    if (y < 0) sim = -sim;
    sre = y / (2 * sim);
  }
  let r: DSC = [f(sre), 0, f(sim), 0];
  for (let i = 0; i < 3; i++) {
    r = dscMulF32(dscAdd(r, dscDiv(c, r)), 0.5);
  }
  return r;
}
