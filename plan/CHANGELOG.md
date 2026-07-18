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
