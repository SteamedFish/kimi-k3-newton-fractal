# TODO

## Done

- [x] Project scaffold: Vite + TypeScript strict, git init, frozen module contracts
- [x] Expression parser: tokenizer, recursive-descent parser, symbolic differentiation,
      WGSL codegen, JS evaluator, unit tests (`scripts/test-parser.mjs`)
- [x] WebGPU render module: renderer, WGSL shader (early exit, adaptive iter, DS zoom),
      10+ palettes, 2D overlay (origin/border/grid axes + root markers)
- [x] UI: expression input + Apply, live constant sliders with custom ranges,
      root/axes toggles, palette selector, zoom controls, wheel zoom + drag pan,
      draggable/collapsible/opacity panel, toasts, WebGPU fallback, FPS watchdog
- [x] GitHub Pages deployment workflow
- [x] Bilingual READMEs + AGENTS.md
- [x] Chrome DevTools end-to-end verification of all 15 requirement items
      (render, apply flow, sliders, warnings, error paths, root/axis toggles,
      palettes, wheel/button zoom to 1e-13 clamp, panel behaviors, fallback)
- [x] Fixes from E2E: WGSL vec2 constant wrap, wheel zoom direction,
      f32 escape bail + root retention at extreme zoom, tick label contrast halo
- [x] Fixes from user feedback: full-depth rendering during interaction (no adaptive
      quality drop), argument-based stable basin colors, zoom floor 1e-7,
      escape bail 1e10
- [x] Fixes round 3-5: 1024-iter depth, overflow-safe WGSL helpers (cdiv/cabs/
      clog/csqrt), relative step tolerance, NaN break, bail 1e12; basin color from
      converged-point argument (removes 16-root coloring limit that blackened
      basins of untracked roots)
- [x] Black circle at origin: iteration cap 1024 (per-pixel adaptive via early exit),
      overflow-safe cdiv/cabs/clog/csqrt, derivative guard 1e-16
- [x] Relative convergence tolerance (fixes sin(z)+z²+a black areas), escape bail
      1e12 + NaN break (origin black core shrunk 10×)

## In progress

- (none)

## Backlog / ideas

- [ ] High-resolution PNG export (tiled rendering)
- [ ] Halley / Householder iteration methods
- [ ] Root dragging to edit polynomial coefficients
