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
- [x] Fixes round 8-9: even-power basin split (Im snap, superseded) → definitive
      root-identity coloring: persistent 8-slot CPU root map with greedy max-spread
      assignment + deterministic position-hash fallback; sin(z) strips now distinct,
      markers always match basins
- [x] Black circle at origin: iteration cap 1024 (per-pixel adaptive via early exit),
      overflow-safe cdiv/cabs/clog/csqrt, derivative guard 1e-16
- [x] Relative convergence tolerance (fixes sin(z)+z²+a black areas), escape bail
      1e12 + NaN break (origin black core shrunk 10×)
- [x] Stable complex sqrt (round 10): replaced algebraic r-x form with standard
      stable branch (im=y/(2re) for x≥0, re=y/(2im) for x<0) — catastrophic
      cancellation near positive real axis caused false convergence ~1.1e-3 off
      root → banded arc garbage on sqrt(z)-1.65 and other sqrt expressions
- [x] Deep zoom v1（方案 A）：z 帧全流程 double-single 迭代 —— DS 复数库
      (src/render/ds.ts) + WGSL DS 库 (ds-wgsl.ts) + parser emitWGSLDS/dsCompatible
      + 第二条渲染管线 (buildShaderDS/renderDS) + hi/lo 常数与根表传输 +
      1e-12 容差 + 1e-5/3e-5·max(1,|c|) 迟滞自动切换 + 缩放下限 1e-14·max(1,|c|)。
      ln/非整数幂回退 f32 + 提示；DS 迭代上限 256（TDR 防护）。浏览器 E2E 全项
      通过（f64 定量比对一致、迟滞、下限钳制、sin(z) 超越函数、ln 回退）
- [x] Perf round（用户实测反馈）：软件渲染适配器检测（SwiftShader/llvmpipe →
      禁用深缩放 + 启用硬件加速指引 toast）+ 基于 onSubmittedWorkDone 真实帧
      耗时的自适应 DS 迭代预算（>250ms 减半至 32 下限，<90ms 回升至 256）——
      近 Julia 游荡视图从冻结降级为更多黑点，保持可交互
- [x] 真实 GPU 深缩放斑驳修复尝试：DS 库按表达式裁剪（核心算术 + 超越函数
      按需装配）—— 缩小着色器编译体积、降低后端 miscompile 触发面。同时两端
      复审：f32 精确模拟器与 f64 完全一致 → 算法在此尺度稳定；剩余嫌疑为
      RADV/RDNA3 对完整 DS 模块（~200 行 Taylor 未引用代码也参与编译）的
      后端编译错误。详情 docs/research.md §5.5

## In progress

- (none)

## Backlog / ideas

- [ ] Deep zoom 方案 B（搁置）：仿射坐标帧 —— 数值复审（2026-07-19）证明 B-f32 对
      边界缩放零收益、近根深度仅 ~1e-16（f64 常数求值墙），B+DS 相对 A 净收益
      只剩近根两个数量级，成本/收益不成立。复审分析见 docs/research.md §5.3
- [ ] High-resolution PNG export (tiled rendering)
- [ ] Halley / Householder iteration methods
- [ ] Root dragging to edit polynomial coefficients
