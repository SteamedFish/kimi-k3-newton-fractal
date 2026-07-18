# Newton Fractal Explorer — Project Guidelines

## Project Overview

Interactive Newton-fractal visualizer: WebGPU rendering, hand-written expression parser with
symbolic differentiation, live constant sliders, axis overlays, 10+ palettes. Requirements
live in `docs/requirements.md`; technical research in `docs/research.md`.

## Directory Structure

```
newton-fractal/
├── AGENTS.md            # this file
├── README.md            # English docs
├── README.zh-CN.md      # 中文文档
├── docs/                # requirements + research (input specs)
├── plan/
│   ├── TODO.md          # task tracking
│   └── CHANGELOG.md     # change log
├── scripts/
│   └── test-parser.mjs  # parser unit tests (node scripts/test-parser.mjs)
├── src/
│   ├── parser/          # expression language: tokenizer, parser, differentiate,
│   │                    #   WGSL codegen, JS evaluator. index.ts = FROZEN API.
│   ├── render/
│   │   ├── gpu.ts       # WebGPU renderer (NewtonRenderer)
│   │   ├── shader.ts    # WGSL template (complex helpers, coloring, early exit)
│   │   ├── palettes.ts  # 10+ 256-entry RGBA palettes
│   │   └── overlay.ts   # 2D overlay: axes/grid/root markers
│   ├── ui/panel.ts      # draggable / collapsible / opacity-adjustable panel
│   ├── roots.ts         # CPU Newton root finding (float64, seed grid)
│   ├── view.ts          # view transform, zoom/pan, f32 hi-lo split
│   ├── main.ts          # app wiring
│   └── style.css
├── index.html
└── .github/workflows/deploy.yml   # GitHub Pages deployment
```

## Commands

- `npm run dev` — dev server
- `npm run build` — `tsc --noEmit` + vite build (MUST pass before any commit)
- `npm run preview` — preview production build
- `node scripts/test-parser.mjs` — parser unit tests (MUST pass)

## Conventions

- TypeScript strict; no `as any`, no `@ts-ignore`; zero runtime dependencies.
- `src/parser/index.ts`, `src/render/gpu.ts`, `src/render/overlay.ts`,
  `src/render/palettes.ts`, `src/render/shader.ts` export FROZEN signatures — change
  implementations, not contracts.
- Parser sources must stay erasable-syntax-only (Node type stripping runs the tests).
- UI text in 简体中文; code identifiers in English.
- Atomic commits: one complete feature/fix per commit; build + parser tests green first.
- Any code change must sync: `plan/TODO.md`, `plan/CHANGELOG.md`, and READMEs when
  behavior/features change.
