/**
 * Double-single (DS) arithmetic reference tests.
 *
 * src/render/ds.ts is the JS/TS reference implementation and mirrors,
 * instruction for instruction, the WGSL DS library in src/render/ds-wgsl.ts
 * (every op rounded with Math.fround, Dekker split for TwoProd — no fma, so
 * JS and WGSL produce bit-identical results). Validating the JS reference
 * against float64 therefore validates the shader algorithms by construction.
 *
 * DS representation: [hi, lo] — hi/lo are float32 values stored as JS numbers;
 * the represented value is hi + lo (exact in float64).
 *
 * Run: node scripts/test-ds.mjs
 */
import {
  splitF64,
  twoSum,
  twoProd,
  dsAdd,
  dsSub,
  dsMul,
  dsDiv,
  dsExp,
  dsSinCos,
  dsSinhCosh,
  dscm,
  dscDiv,
  dscExp,
  dscSin,
  dscSqrt,
} from '../src/render/ds.ts';

let failures = 0;
let passes = 0;

function test(name, fn) {
  try {
    fn();
    passes++;
    console.log(`ok ${passes + failures} - ${name}`);
  } catch (err) {
    failures++;
    console.error(`not ok ${passes + failures} - ${name}`);
    console.error(`  ${err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** f64 value of a DS pair. */
function val(ds) {
  return ds[0] + ds[1];
}

/** Relative error of DS result vs float64 reference (absolute when ref == 0). */
function relErr(ds, ref) {
  const d = Math.abs(val(ds) - ref);
  return ref === 0 ? d : d / Math.abs(ref);
}

function assertClose(ds, ref, tol, what) {
  const e = relErr(ds, ref);
  assert(e <= tol, `${what}: rel err ${e.toExponential(3)} > ${tol} (got ${val(ds)}, want ${ref})`);
}

/**
 * For outputs near zero (sin/cos at their roots): DS absolute noise is
 * ~2e-15·max(1,|x|) at the input scale — compare against max(rel, abs).
 */
function assertCloseAbs(ds, ref, relTol, absTol, what) {
  const d = Math.abs(val(ds) - ref);
  const lim = Math.max(relTol * Math.abs(ref), absTol);
  assert(d <= lim, `${what}: err ${d.toExponential(3)} > ${lim.toExponential(3)} (got ${val(ds)}, want ${ref})`);
}

/* Deterministic PRNG (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random f32 with log-uniform magnitude in [1e-30, 1e30], random sign. */
function randF32(rand) {
  const mag = Math.pow(10, -30 + 60 * rand());
  return Math.fround(rand() < 0.5 ? mag : -mag);
}

/** Random f64 (full mantissa) with log-uniform magnitude in [1e-15, 1e15]. */
function randF64(rand) {
  const mag = Math.pow(10, -15 + 30 * rand());
  return (rand() * 2 - 1) * mag;
}

/** Random f32 with moderate magnitude — products stay in f32 normal range. */
function randF32Mid(rand) {
  const mag = Math.pow(10, -6 + 12 * rand());
  return Math.fround(rand() < 0.5 ? mag : -mag);
}

const rand = rng(42);

/* ---------- transport split ---------- */

test('splitF64 roundtrips f64 constants into f32 pairs', () => {
  for (const v of [0.1, 1 / 3, Math.PI, Math.E, 1e-20, -300.14159, 2.5e-7]) {
    // DS pair captures ~48 bits, not f64's 53 — the lo limb is itself f32.
    assertClose(splitF64(v), v, 1e-14, `splitF64(${v})`);
  }
});

/* ---------- exact TwoSum / TwoProd ---------- */

test('twoSum is exact: hi+lo === a+b in f64', () => {
  for (let i = 0; i < 200; i++) {
    const a = randF32(rand);
    const b = randF32(rand);
    const [hi, lo] = twoSum(a, b);
    assert(hi + lo === a + b, `twoSum(${a}, ${b}) not exact`);
  }
});

test('twoProd (Dekker) is exact: hi+lo === a*b in f64', () => {
  for (let i = 0; i < 200; i++) {
    const a = randF32Mid(rand);
    const b = randF32Mid(rand);
    const [hi, lo] = twoProd(a, b);
    assert(hi + lo === a * b, `twoProd(${a}, ${b}) not exact`);
  }
});

/* ---------- scalar DS arithmetic vs f64 ---------- */

test('dsAdd/dsSub match f64 within 1e-13 relative', () => {
  for (let i = 0; i < 300; i++) {
    const a = splitF64(randF64(rand));
    const b = splitF64(randF64(rand));
    assertClose(dsAdd(a, b), val(a) + val(b), 1e-13, 'dsAdd');
    assertClose(dsSub(a, b), val(a) - val(b), 1e-13, 'dsSub');
  }
});

test('dsMul/dsDiv match f64 within 1e-13 relative', () => {
  for (let i = 0; i < 300; i++) {
    const a = splitF64(randF64(rand));
    const b = splitF64(randF64(rand));
    assertClose(dsMul(a, b), val(a) * val(b), 1e-13, 'dsMul');
    if (val(b) !== 0) assertClose(dsDiv(a, b), val(a) / val(b), 1e-13, 'dsDiv');
  }
});

test('DS recovers what f32 addition absorbs (the deep-zoom point)', () => {
  // f32: fround(1 + 1e-8) === 1 — the offset vanishes. DS must keep it.
  const a = splitF64(1);
  const b = splitF64(1e-8);
  const s = dsAdd(a, b);
  assert(Math.fround(1 + 1e-8) === 1, 'precondition: f32 absorbs 1e-8 at 1.0');
  // Cancellation amplifies representational error: the recovered 1e-8 lives on
  // the f32 grid at 1e-8 (ulp ~9e-16), so compare ABSOLUTE error against the
  // operand scale — f64 itself only manages ~1.1e-16 here (ulp(1)/2).
  const got = val(dsSub(s, a));
  assert(Math.abs(got - 1e-8) <= 2e-16, `DS (1+1e-8)-1: abs err ${Math.abs(got - 1e-8).toExponential(3)} > 2e-16 (got ${got})`);
});

/* ---------- scalar transcendentals ---------- */

test('dsExp matches Math.exp within 1e-12 relative', () => {
  const grid = [-20, -5, -1, -0.1, 0, 1e-9, 0.5, 1, 2, 5, 10, 20];
  for (const x of grid) assertClose(dsExp(splitF64(x)), Math.exp(x), 1e-12, `dsExp(${x})`);
  for (let i = 0; i < 200; i++) {
    const x = -20 + 40 * rand();
    assertClose(dsExp(splitF64(x)), Math.exp(x), 1e-12, `dsExp(${x})`);
  }
});

test('dsSinCos matches f64 sin/cos within 1e-12 (incl. range reduction)', () => {
  const grid = [-100, -10, -3.5, -1, -0.25, 0, 0.25, 1, 1.5707963, 3.14159265, 10, 100, 1000];
  for (const x of grid) {
    const [sn, cs] = dsSinCos(splitF64(x));
    const absTol = 4e-15 * Math.max(1, Math.abs(x));
    assertCloseAbs(sn, Math.sin(x), 1e-12, absTol, `dsSin(${x})`);
    assertCloseAbs(cs, Math.cos(x), 1e-12, absTol, `dsCos(${x})`);
  }
  for (let i = 0; i < 200; i++) {
    const x = -100 + 200 * rand();
    const [sn, cs] = dsSinCos(splitF64(x));
    assertCloseAbs(sn, Math.sin(x), 1e-12, 4e-13, `dsSin(${x})`);
    assertCloseAbs(cs, Math.cos(x), 1e-12, 4e-13, `dsCos(${x})`);
  }
});

test('dsSinCos satisfies sin^2+cos^2 === 1 to DS precision', () => {
  for (let i = 0; i < 100; i++) {
    const x = -50 + 100 * rand();
    const [sn, cs] = dsSinCos(splitF64(x));
    const one = dsAdd(dsMul(sn, sn), dsMul(cs, cs));
    assertClose(one, 1, 1e-12, `sin^2+cos^2 at ${x}`);
  }
});

test('dsSinhCosh matches f64 within 1e-12 (Taylor and exp branches)', () => {
  const grid = [-10, -3, -0.6, -0.5, -0.1, 0, 1e-9, 0.1, 0.49, 0.5, 0.6, 1, 3, 10];
  for (const x of grid) {
    const [sh, ch] = dsSinhCosh(splitF64(x));
    assertClose(sh, Math.sinh(x), 1e-12, `dsSinh(${x})`);
    assertClose(ch, Math.cosh(x), 1e-12, `dsCosh(${x})`);
  }
  for (let i = 0; i < 100; i++) {
    const x = -10 + 20 * rand();
    const [sh, ch] = dsSinhCosh(splitF64(x));
    assertClose(sh, Math.sinh(x), 1e-12, `dsSinh(${x})`);
  }
});

/* ---------- complex DS arithmetic (vec4: [reHi, reLo, imHi, imLo]) ---------- */

function cval(c) {
  return [c[0] + c[1], c[2] + c[3]];
}

function csplit(re, im) {
  return [...splitF64(re), ...splitF64(im)];
}

function assertCClose(ds, reRef, imRef, tol, what) {
  const [re, im] = cval(ds);
  const e = Math.hypot(re - reRef, im - imRef) / Math.max(1e-300, Math.hypot(reRef, imRef));
  assert(e <= tol, `${what}: rel err ${e.toExponential(3)} > ${tol} (got ${re}+${im}i, want ${reRef}+${imRef}i)`);
}

test('dscm/dscDiv match f64 complex arithmetic within 1e-12', () => {
  for (let i = 0; i < 200; i++) {
    const a = csplit(randF64(rand), randF64(rand));
    const b = csplit(randF64(rand), randF64(rand));
    const [ar, ai] = cval(a);
    const [br, bi] = cval(b);
    assertCClose(dscm(a, b), ar * br - ai * bi, ar * bi + ai * br, 1e-12, 'dscm');
    const d = br * br + bi * bi;
    if (d > 0) {
      assertCClose(dscDiv(a, b), (ar * br + ai * bi) / d, (ai * br - ar * bi) / d, 1e-12, 'dscDiv');
    }
  }
});

test('dscExp matches f64 complex exp within 1e-12', () => {
  const cases = [[1, 0], [0, 1], [1, 2], [-3, 0.75], [5, -100]];
  for (const [re, im] of cases) {
    const m = Math.exp(re);
    assertCClose(dscExp(csplit(re, im)), m * Math.cos(im), m * Math.sin(im), 1e-12, `dscExp(${re}+${im}i)`);
  }
});

test('dscSin matches f64 complex sin within 1e-12', () => {
  const cases = [[0.5, -0.25], [1, 1], [-2, 3], [10, 0.5]];
  for (const [re, im] of cases) {
    assertCClose(
      dscSin(csplit(re, im)),
      Math.sin(re) * Math.cosh(im),
      Math.cos(re) * Math.sinh(im),
      1e-12,
      `dscSin(${re}+${im}i)`,
    );
  }
});

test('dscSqrt matches f64 principal branch within 1e-12', () => {
  const cases = [
    [-4, 0, 0, 2],
    [3, 4, 2, 1],
    [0.25, -0.5, null, null], // checked via square-back below
  ];
  for (const [re, im, wr, wi] of cases) {
    const s = dscSqrt(csplit(re, im));
    if (wr !== null) {
      assertCClose(s, wr, wi, 1e-12, `dscSqrt(${re}+${im}i)`);
    }
    // Square-back identity for every case.
    const sq = dscm(s, s);
    assertCClose(sq, re, im, 1e-11, `dscSqrt(${re}+${im}i)^2`);
  }
});

/* ---------- summary ---------- */

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
