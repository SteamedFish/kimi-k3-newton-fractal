# Changelog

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
