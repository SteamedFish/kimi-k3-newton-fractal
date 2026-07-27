# Changelog

## 2026-07-19 — Fix: tree-shake WGSL DS library (real-GPU speckle)

- fix(render): DS-WGSL library split into chunks (core + exp + trig + hyp +
  sqrt + complex wrappers) and assembled on demand via `buildDSLib(code)`
  that scans the emitted expression for the operators it actually uses. The
  DS fragment shader previously injected the full ~200-line library
  unconditionally (even polynomial expressions got all the Taylor
  recurrences); a real GPU driver (RADV/RDNA3 user report) scattered
  per-pixel failures at deep zoom. Smaller shaders compile faster and
  shrink the miscompile surface — a principled robustness improvement even
  if the user's report has another cause.
- docs(research): §5.5 gains the tree-shake entry alongside the fma
  postmortem.

## 2026-07-19 — Fix: fma-based TwoProd (real-GPU DS corruption)

- fix(render): WGSL TwoProd switched from Dekker split to explicit
  `fma(a, b, -p)` — GPU drivers legally contract `a*b ± c` into a fused
  multiply-add, which silently zeroed the Dekker error term and broke all DS
  arithmetic on real hardware (user report: correct on SwiftShader, wrong
  image on a Vulkan GPU at deep zoom). fma is exact on every backend; JS
  reference keeps Dekker (Node has no fma). Verified: SwiftShader render at
  6.9e-9 pixel-matches the Dekker-era reference (structure + pole disk).
- feat(main): `?forceDS=1` query flag keeps the DS pipeline enabled on
  software adapters so headless E2E can exercise deep zoom.
- docs(research): §5.4 item 4 revised (Dekker decision reversed on GPU side),
  §5.5 gains the fma-contraction postmortem.

## 2026-07-19 — Perf: software-adapter detection + adaptive DS iteration budget

- fix(render): detect CPU-rasterized WebGPU adapters (SwiftShader/llvmpipe via
  GPUAdapter.info) and disable deep zoom there with an explanatory boot toast —
  the DS shader costs 10-20x f32 and CPU rasterization made deep zoom seconds-
  per-frame (user report: high CPU, ~zero GPU usage). f32 pipeline unaffected.
- feat(render): adaptive DS iteration budget — every DS frame's true GPU time
  (onSubmittedWorkDone) drives an EMA; >250 ms halves the cap (min 32), <90 ms
  raises it back (max 256). Near-Julia wandering views now degrade to more
  black pixels instead of freezing, on any GPU.
- `window.__nf` gains `adapter` and `dsIterCap` for field diagnostics.
- READMEs: hardware-acceleration requirement + Chrome/Vulkan flag hint.

## 2026-07-19 — Deep zoom T5: browser E2E + TDR guard, feature complete

- fix(render): DS pipeline caps maxIter at 256 (`DS_MAX_ITER`) — 1024 uncapped
  DS iterations on wandering `sin(z)` pixels exceeded the OS GPU watchdog and
  killed the WebGPU device (observed live in E2E). 256 keeps worst-case frame
  cost in the safe zone; converged-pixel visuals are unchanged.
- feat(main): read-only `window.__nf` debug handle (view scale, deepMode,
  dsReady) for browser E2E observability.
- E2E (Chrome, SwiftShader WebGPU) all green: silent DS pipeline compile;
  hysteresis enter at 1e-5·max(1,|c|) with toast / exit at 3e-5; crisp
  filaments at 2.8e-6 and 6.9e-9; DS == f64 CPU Newton on all sampled pixels
  at 3.85e-12 with |c|≈0.72; deep floor clamps exactly at 1e-14·max(1,|c|);
  sin(z) transcendental DS converges consistently with no device loss after
  the cap; ln(z) falls back with an explanatory toast and keeps the 1e-7
  floor. Known honest limit documented: around poles of the Newton map (e.g.
  the origin of z³−1) a black disk grows below scale ~6e-8 — the iterate's
  one-time fling (~1/|z|²) exceeds f32's exponent range (bail |z|>1e12);
  this is an exponent-range wall, not a precision wall.

## 2026-07-19 — Deep zoom T4: DS pipeline wired with hysteresis auto-switch

- feat(render): gpu.ts gains the double-single pipeline — second uniform
  buffer (336 B: center/scale hi-lo pairs, 16 slider consts as DS reals, 8 DS
  roots + palette slots), per-palette DS bind groups, `setExpressionDS` with
  boolean failure result, `render` branches on FrameParams.deep.
- feat(view): clampScale/zoomAt accept a deep flag — zoom floor relaxes from
  1e-7 to 1e-14·max(1,|c|) when the DS pipeline is active.
- feat(main): hysteresis auto-switch (enter DS below 1e-5·max(1,|c|), exit
  above 3e-5) with a one-time 深缩放模式 toast; expressions failing
  dsCompatible (ln/log, non-integer powers) toast once and keep the 1e-7
  floor on the f32 pipeline.
- Build green (tsc + vite), 29 parser + 14 DS tests green.

## 2026-07-19 — Deep zoom T3: parser DS emission (emitWGSLDS + dsCompatible)

- feat(parser): `emitWGSLDS` — double-single WGSL emission (f64→hi/lo vec4
  literals, dscm power chains for integer |n| ≤ 8, dsc* transcendental mapping,
  slider consts packed as DS reals two per vec4) and `dsCompatible` — the v1
  gate rejecting ln/log and non-integer or |n|>8 powers (those expressions
  stay on the f32 pipeline with the 1e-7 floor).
- fix(parser): pre-existing crash — differentiating ANY expression containing
  the imaginary unit `i` threw TypeError (diffCall eagerly evaluated args[0]
  on the zero-arg internal node). Regression test added.
- test: scripts/test-parser.mjs gains 11 tests (29 total), all green.

## 2026-07-19 — Deep zoom T2: WGSL DS library + DS shader template

- feat(render): new `src/render/ds-wgsl.ts` — WGSL double-single library as a
  1:1 transliteration of ds.ts (Dekker TwoProd, 3-limb Cody-Waite constants,
  Taylor recurrences unrolled at codegen time from the same JS tables, so the
  shader and the Node-tested reference share one source of truth).
  `src/render/shader.ts` gains `buildShaderDS`: vec4 DS iteration state,
  TwoSum'd center+offset reconstruction (removes the (hi+off) absorption wall),
  DS uniforms (center/scale hi-lo pairs, 16 slider consts as DS reals, 8 DS
  roots + palette-slot array), 1e-12 convergence/relative-step tolerances,
  f32-reconstruct root matching, lo-limb hash fallback for untracked roots.
  Not yet wired to a pipeline (T3 parser emission, T4 renderer/switching).

## 2026-07-19 — Deep zoom T1: double-single arithmetic core (reference + tests)

- feat(render): new `src/render/ds.ts` — full double-single (two-float32)
  arithmetic: TwoSum/FastTwoSum/Dekker TwoProd (no fma, JS–WGSL bit parity),
  dsAdd/dsSub/dsMul/dsDiv, Cody-Waite + DS Taylor transcendentals
  (dsExp/dsSinCos/dsSinhCosh, 3-limb constant splits after review caught the
  2-limb residual ~1e-11·k), complex layer (dscm/dscDiv with max-scaling,
  dscExp/dscSin/dscCos/dscSinh/dscCosh/dscSqrt via f32 seed + DS Newton).
  Every op Math.fround-rounded so the file is the executable spec for the
  upcoming WGSL DS library.
- test: new `scripts/test-ds.mjs` (14 tests) — exactness of twoSum/twoProd,
  DS ops vs f64 (≤1e-13), transcendentals vs f64 (≤1e-12, hybrid abs/rel at
  function zeros), the f32-absorption recovery case, complex ops, sqrt
  branch+square-back. All green; parser 18/18 and tsc --noEmit still clean.

## 2026-07-19 — Deep zoom: numerical review reverses course (A-first, B shelved)

- docs(research): §5 revised after rigorous numerical review of the affine-frame
  proposal. Corrections: (1) B-f32 gives ZERO boundary-zoom gain — adjacent-pixel
  Newton landing points sit at |w|~1/s where f32 ulp ≈ 6e-8/s, the same 1e-7 wall;
  (2) near-root depth is ~1e-16 (f64 CPU constant evaluation floor), not ~1e-38;
  the ~1e-300 estimate was flatly wrong (requires arbitrary precision, excluded);
  (3) B+DS's residual advantage over plain DS z-frame iteration (A) is only two
  orders of magnitude near roots — visually dull targets — not worth the
  substitution engine. NEW v1 plan: proposal A (full double-single iteration in
  z-frame), depth ~1e-14·|c| everywhere. Implementation requirements recorded in
  §5.4: hi/lo transport for all constants+roots, DS-mode tolerances 1e-12,
  hysteresis auto-switch at 1e-5/3e-5·max(1,|c|), Dekker-split TwoProd (JS test
  parity), Cody-Waite+Taylor DS transcendentals (WGSL f32 sin/exp insufficient),
  ln/non-integer-pow deferred to f32 fallback.
- plan(TODO): backlog reordered — proposal A is now the v1 main line; proposal B
  shelved with the review rationale.

## 2026-07-19 — Deep zoom design: affine-frame proposal (docs only)

- docs(research): added §5 深缩放精度分析与方案设计. Conclusion of the
  normalized-offset discussion: coordinate-only normalization buys nothing —
  scale and pixel index are already passed separately; the real walls are the
  f32 (hi+off) addition absorption (~1e-7·|c|, current zoom floor) and the
  f32 iteration state itself. Proposal A: full double-single iteration
  (~1e-14·|c|, 4-10× shader cost). Proposal B (recommended): exploit Newton's
  affine invariance — iterate g(w)=f(c+s·w) in w=(z−c)/s frame, push the
  affine substitution symbolically through the expression tree (binomial for
  integer powers, addition formulas for trig/exp/hyperbolic), compute the
  resulting constants per frame on CPU in f64 and pass them as
  mantissa×2^exponent uniforms; depth limit becomes the CPU f64 range
  (~1e-300) with f32 shader precision fully decoupled from zoom. Basin
  coloring must switch back to a CPU f64 root table (w≈0 at the centered
  root breaks argument-based coloring).
- plan(TODO): backlog gains proposal B (main line) and proposal A (fallback).

## 2026-07-18 — Initial implementation

- Scaffold: Vite 6 + TypeScript strict, frozen cross-module contracts, git repo.
- Parser module: complex-expression tokenizer/parser, symbolic differentiation
  (holomorphic functions only), WGSL emitter, float64 JS evaluator, Node unit tests.
- Render module: WebGPU fragment-shader Newton renderer with convergence early-exit,
  adaptive iteration counts, merged uniform buffer, double-single coordinate mapping
  for deep zoom; 10 palettes (Viridis…Spectral); DPR-aware 2D overlay with
  origin/border/grid axes and root markers.
- UI: expression input gated behind Apply, per-constant live sliders with editable
  ranges, roots/axes toggles, palette selector, zoom buttons + wheel + drag pan,
  draggable/collapsible/opacity-adjustable settings panel, toast notifications,
  WebGPU fallback message, low-FPS warning.
- Deployment: GitHub Actions workflow publishing `dist/` to GitHub Pages.
- Docs: bilingual READMEs (with original prompt + Kimi K3 attribution), AGENTS.md.

## 2026-07-18 — E2E verification fixes (Chrome DevTools testing, req. 15)

- fix(parser): wrap slider constants as `vec2<f32>(u.consts[..][..], 0.0)` in WGSL
  emission — bare f32 scalars broke shader compilation for any expression using
  constants (e.g. `z^3 - a` rendered black). Regression test added (18 total).
- fix(main): wheel zoom direction was inverted (wheel-up zoomed out).
- fix(shader): bail to non-converged when |z| > 1e6 during iteration — near
  critical points the f32 fling (~1/3z²) overflowed and NaN pixels were colored
  with a misleading basin color; now they render honest black.
- fix(main): retain last non-empty root set across view changes (cleared on
  expression change) — prevents abrupt switch to iteration-count coloring when
  deep zoom leaves every seed unable to start Newton.
- fix(overlay): dark halo behind tick labels for readability on bright basins.
- chore: inline SVG favicon (silences 404).
- docs: READMEs now include the follow-up resume prompt verbatim.

## 2026-07-18 — Interaction/rendering quality fixes (user feedback)

- fix(main): always render at full 160-iteration depth — the adaptive 40/160 scheme
  darkened the image and showed coarse non-converged patches during pan/zoom with a
  visible pop on idle. Full-quality frames remove the flicker entirely.
- fix(render,main): basin colors now derive from each root's argument (angle) instead
  of its index in the view-dependent found-set — the same basin keeps the same color
  while panning/zooming. Tiny |Im| snapped to 0 to avoid ±π branch-cut wobble.
  For z^n − a style polynomials the n evenly-spaced root angles map to n evenly-spaced
  palette positions.
- fix(view): cap zoom depth at 1e-7 units/pixel (was 1e-13) — below that, adjacent
  pixels quantize to the same float32 coordinate (blocky patches).
- fix(shader): raise escape bail |z| > 1e6 → 1e10; 1e6 over-blackened legitimately
  converging fling trajectories near critical points, while 1e10 still blocks f32
  overflow (z³ overflows at ~7e12) so NaN pixels render honest black instead of a
  misleading basin color.

## 2026-07-18 — Black-circle-at-origin fixes (user feedback)

- feat(main): iteration cap 160 → 1024 with per-pixel early exit — pixels that need
  more iterations simply get them (effective per-pixel adaptive depth); easy pixels
  are unaffected because they exit early.
- fix(shader): overflow-safe complex helpers — cdiv now scales by |b| before
  multiplying (the |a||b| intermediate overflowed at |z| ≳ 4.2e7), cabs/clog/csqrt
  use max-scaled hypot (length() squares internally, overflowing at |a| ≳ 1.8e19).
  These two overflows turned every pixel with |z₀| ≲ 1.3e-5 black around critical
  points (the visible "black circle" at the origin). Derivative guard tightened
  1e-12 → 1e-16 (the 1e10 bail still bounds the resulting fling). Remaining black
  core (r ≈ 5.8e-6, fling > 1e10) is the honest f32 limit.

## 2026-07-18 — Convergence threshold fixes (user feedback, round 2)

- fix(shader): convergence step tolerance is now relative — |dz| < 1e-6·max(1,|z|)
  instead of a fixed 1e-12. f32's absolute evaluation error grows with the largest
  intermediate (cosh/sinh for sin/cos, high powers), so fixed absolute thresholds
  were unreachable: sin(z) + z² + a showed large black areas at default zoom
  because neither exit condition could ever fire near roots with |Im| ≳ 3.
- fix(shader): escape bail 1e10 → 1e12 plus explicit NaN check. With overflow-safe
  helpers, z³-family trajectories stay f32-representable up to |z| ~ 1e12 (z³=1e36),
  shrinking the honest black core at critical points 10× (r 5.8e-6 → 5.2e-7).
  Expressions whose intermediates overflow earlier (z⁸, exp) now break immediately
  on NaN instead of spinning to the iteration cap.

## 2026-07-18 — Basin coloring without root-list limit (user feedback)

- fix(shader): basin color now derives from the argument of the converged point
  itself instead of the nearest CPU-tracked root. The CPU root finder caps at 16
  roots, so basins of untracked roots rendered black — 'lots of black areas' for
  sin(z)+z^2+a zoomed out (view contains many roots) and at x in [-0.5,-0.4]
  (pixels converge to untracked roots). f64 probe confirmed every pixel in both
  views converges; black was purely the coloring rule. Now unlimited roots are
  supported, color stays argument-stable, and the numRoots==0 iteration-count
  fallback is gone. u.roots/numRoots are now unused in the shader.
- Rare NaN speckle (near-critical fling -> cosh overflow, f32-uncomputable)
  intentionally remains honest black.

## 2026-07-18 — exp(z)-2 far-left black confirmed honest (user feedback)

- Investigated 'exp(z) - 2 black when zoom to -50 - 50': f32-replication probe and
  calibrated browser repro show the black boundary at x ≈ -3.8 matches the exact
  point where the Newton fling (2e^|x|) makes the next exp overflow float32
  (f64 survives only to x ≈ -6.5; exact arithmetic still needs >1024 steps for
  x ≲ -6.2). Not a bug — no float can represent e^44000. Right side renders the
  full striped exp fractal. Documented as known limitation in both READMEs.

## 2026-07-18 — Even-power basin split fix (user feedback)

- fix(shader): snap the converged point's imaginary part to 0 near the real axis
  before the argument-based coloring. Every even power has a root at arg π, and
  its basin pixels converge with Im of either sign, so raw atan2 jumped between
  ±π (t = 1.0 vs 0.0) and split the basin into two colors (z^2-1 showed yellow/
  purple arc banding). The snap window (1e-3 * max(1,|Re|)) is far above the |dz|
  convergence tolerance. Verified: z^2-1 two clean basins, z^4-1 four uniform
  basins, z^3-1 unchanged.

## 2026-07-18 — Root-identity slot coloring (user feedback: sin(z) wrong)

- sin(z) has all roots on the real axis, so argument-based coloring collapsed its
  infinitely many basins to two flat colors (positive roots arg 0, negative arg pi).
- fix(main/render): persistent root-slot map on the CPU (up to 8 roots, matched by
  position across pans/zooms, greedy max-spread slot assignment; reset on expression
  change); per-root palette t rides in the roots uniform ([re, im, t, 0] x 8, one
  root per vec4, MAX_ROOTS 16 -> 8); basins of untracked roots get a deterministic
  murmur3-fmix32 hash of the 2e-3-quantized converged position. No atan2 anywhere;
  the even-power Im-snap workaround is gone (root cause fixed properly).
- Root markers use the same slot t, so markers always match their basins.
- Verified: sin(z) strips get distinct colors with markers matching basins;
  z^3-1 keeps 3 maximally-spread colors; z^2-1 uniform basins; sin(z)+z^2+a zoomed
  out shows dozens of distinctly colored stripes with zero black basins.

## 2026-07-19 — Stable complex sqrt (user feedback: sqrt(z)-1.65 spurious structures)

- fix(shader): catastrophic cancellation in algebraic csqrt. For z near the positive
  real axis (|y| tiny vs x>0), r-x (r=|z|) rounds to ~0 in f32 when y^2/2x < ulp(x),
  zeroing the imaginary part: sqrt(z) computed as (1.65, 0) and |f| as ~0 for points
  up to ~1.1e-3 off the root — false convergence just past the 1e-3 nearest-root
  acceptance radius, dumping those pixels into the position-hash fallback and
  painting banded arc garbage. sqrt(z)-1.65 (single root, entire plane one basin)
  showed colored arcs; any sqrt-containing expression near positive-real arguments
  was affected. Replaced with the standard stable form: x>=0 -> im = y/(2*re);
  x<0 -> re = y/(2*im) with sign flip (branch-cut convention preserved).
  GPU harness readback: max converged-z deviation 1.1e-3 -> 3.5e-6, zero pixels
  beyond the acceptance radius (was 184/2560).
