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

## In progress

- [ ] Chrome DevTools end-to-end verification of all 15 requirement items

## Backlog / ideas

- [ ] High-resolution PNG export (tiled rendering)
- [ ] Halley / Householder iteration methods
- [ ] Root dragging to edit polynomial coefficients
