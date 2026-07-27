# Newton Fractal Explorer · 牛顿分形可视化器

[中文文档](README.zh-CN.md)

An interactive, real-time **Newton fractal** visualizer built with **WebGPU**. Type any complex
function — `z^3 - 1`, `sin(z) + z^2 + a`, `exp(z) - i` — and explore its basins of attraction
with smooth zooming, live parameter sliders, axis overlays, and switchable color palettes.

## Features

- **WebGPU-accelerated rendering** — per-pixel Newton iteration in a fragment shader with
  early-exit convergence checks, always at full iteration depth (up to 1024 iterations
  per pixel, no quality drop while interacting). A friendly fallback message appears
  when WebGPU is unavailable or the frame rate is too low.
- **Free-form expressions** — hand-written parser with symbolic differentiation; nothing is
  applied until you press **应用 (Apply)**. Invalid input produces precise, position-aware
  error messages and never disturbs the current render.
- **Smart symbol detection** — `x`, `y`, `z` are treated as one complex variable (a warning
  toast appears when several are used together); `pi`/`π`, `e`, `i` are built-in constants;
  every other letter (`a`, `b`, `c`, `d`, …) becomes a **live slider** with customizable
  range that updates the fractal in real time — no Apply needed.
- **Root markers** — roots are found numerically on the CPU (float64 Newton iteration from a
  grid of seeds) and can be overlayed on the fractal with colors matching their basins.
- **Three independent axis layers** — origin X–Y axes, canvas border axes, and a full grid,
  each individually toggleable; tick labels follow the view in real time with nice-number
  steps and scientific notation at extreme scales.
- **Deep, smooth zoom** — mouse wheel (centered on cursor), on-screen buttons, and drag pan.
  Below scale 1e-5 the renderer automatically switches to a **double-single precision
  pipeline** (full Newton iteration in float32-pair arithmetic, ~48-bit) and the zoom
  floor relaxes from 1e-7 to ~1e-14·max(1,|center|) — filaments stay crisp a million
  times deeper than plain float32 allows, and switching back above 3e-5 is seamless
  (hysteresis). Expressions using `ln`/`log` or non-integer powers stay on the f32
  pipeline with a one-time notice. Around poles of the Newton map (e.g. the origin of
  `z^3 - 1`) a black disk appears below ~6e-8: the iterate's one-time fling exceeds
  float32's exponent range — an honest numerical boundary, not a rendering bug.
  Basin colors are assigned per root identity: the CPU tracks up to 8 roots in a
  persistent slot map (roots keep their palette slot across pans and zooms, greedy
  max-spread assignment), and basins of untracked roots get a deterministic color
  hashed from the converged position — so colors stay stable everywhere. For `exp`-family expressions the far-left half-plane is honestly
  black: Newton flings those points to ~2e^|x| and the next `exp` overflows any float
  (f32 at x ≲ −3.8, f64 at x ≲ −6.5) — reference renderings show the same black region.
- **10+ color palettes** — Viridis, Plasma, Magma, Inferno, Cividis, Turbo, Rainbow, Jet,
  Coolwarm, Spectral.
- **Floating settings panel** — draggable anywhere, collapsible, and its opacity is adjustable.
- **GitHub Pages ready** — one-push deployment via the included GitHub Actions workflow.

## Quick start

```bash
npm install
npm run dev        # dev server
npm run build      # type-check + production build into dist/
npm run preview    # preview the production build
```

Requires a WebGPU-capable browser (recent Chrome / Edge recommended) **with GPU hardware
acceleration**. If Chrome rasterizes WebGPU on the CPU (SwiftShader — common on Linux
without Vulkan, or with GPU blocklisted), rendering still works but deep zoom is disabled;
enable *Vulkan* / *WebGPU* in `chrome://flags` (or unblock GPU acceleration) and reload.
The app detects this and tells you on startup.

## Expression syntax

| Element | Examples | Notes |
| --- | --- | --- |
| Variable | `z`, `x`, `y` | all denote the same complex variable |
| Constants | `pi`, `π`, `e`, `i` | reserved; `i` is the imaginary unit |
| Slider constants | `a`, `b`, `c`, … | any other letter; each gets a live slider |
| Operators | `+ - * / ^`, unary `-` | `^` is right-associative |
| Implicit multiplication | `2z`, `2(z+1)`, `(z+1)(z-1)` | supported |
| Functions | `sin cos tan exp ln log sqrt sinh cosh tanh pow` | complex-valued; `log` = `ln` |
| Non-differentiable | `abs arg re im conj` | rejected at Apply time (Newton's method needs a holomorphic `f`) |

Examples to try: `z^3 - 1` · `z^3 + a*z + 1` · `sin(z) + z` · `exp(z) - 2` · `z^4 - z + i`

## Deploying to GitHub Pages

1. Push this repository to GitHub.
2. In the repository settings: **Settings → Pages → Source → GitHub Actions**.
3. Every push to `main` runs `.github/workflows/deploy.yml`, builds `dist/`, and publishes it.
   The workflow can also be triggered manually from the **Actions → Deploy → Run workflow**
   button (the `workflow_dispatch` trigger is enabled in `.github/workflows/deploy.yml`).

## How it works

- `src/parser/` — tokenizer, recursive-descent parser, symbolic differentiator, WGSL code
  emitter, and a float64 JS evaluator (used for CPU root finding).
- `src/render/` — WebGPU pipeline (`gpu.ts`), WGSL shader template (`shader.ts`), palettes,
  and the 2D overlay (axes / grid / root markers).
- `src/roots.ts` — Newton root finding from a seed grid over the current view.
- `src/view.ts` — view transform, wheel zoom, pan, float32 hi/lo split for deep zoom.

Performance techniques (see `docs/research.md`): early-exit convergence, merged uniform
buffer, double-single coordinate mapping, DPR capped at 2.

## Testing

- Parser unit tests: `node scripts/test-parser.mjs`
- Full interactive testing was performed with Chrome DevTools (rendering, every control,
  error paths, fallback messaging).

## Project prompt & AI attribution

This project was generated with the **Kimi K3** model from the requirements in
`docs/requirements.md`. The original prompt (translated):

> Read all documents under `docs/`, then generate the website according to
> `docs/requirements.md`. During development, if subagents are used, use only the "deep"
> subagent (others are unavailable due to quota), e.g. for exploration tasks.

Implementation, testing, and documentation were carried out by the AI agent following those
requirements, including WebGPU rendering, expression parsing with symbolic differentiation,
and the interactive UI described above.
