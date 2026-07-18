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
