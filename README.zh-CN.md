# 牛顿分形可视化器 · Newton Fractal Explorer

[English README](README.md)

基于 **WebGPU** 的交互式**牛顿分形**实时可视化工具。输入任意复变函数 ——
`z^3 - 1`、`sin(z) + z^2 + a`、`exp(z) - i` —— 即可平滑缩放地探索其吸引域，
支持实时参数滑块、坐标轴叠加与多种调色板切换。

## 功能特性

- **WebGPU 硬件加速渲染** —— 片元着色器逐像素牛顿迭代，带收敛提前退出，始终满迭代深度
  渲染（每像素最高 1024 次迭代，交互过程中不降低画质）。浏览器不支持 WebGPU 或
  帧率过低时给出友好提示。
- **自由表达式输入** —— 手写解析器 + 符号求导；只有点击**应用**后表达式才生效。
  非法输入会给出精确的、带位置信息的错误提示，且不影响当前渲染结果。
- **智能符号识别** —— `x`、`y`、`z` 视为同一复变量（同时出现多个时弹出警告提示）；
  `pi`/`π`、`e`、`i` 为内置常数；其余字母（`a`、`b`、`c`、`d`……）自动生成
  **实时滑块**（无需点击应用，拖动即更新），并可自定义取值范围。
- **根位置标记** —— 在 CPU 上以 float64 牛顿迭代从种子网格数值求根，可开关地叠加显示
  在分形图上，颜色与对应吸引域一致。
- **三种独立坐标轴** —— 原点 X–Y 轴、画布边界轴、全图网格线，可任意组合开关；
  缩放/平移时刻度与标签实时更新，支持优美步长与科学计数法。
- **平滑深度缩放** —— 鼠标滚轮（以指针为中心）、页面按钮与拖拽平移；采用双单精度
  （float32 对）坐标映射。缩放深度上限为每像素 1e-7 —— 更深时相邻像素会量化到同一
  float32 坐标、图像退化为粗糙色斑。盆地颜色由根的辐角（方向角）决定，
  平移缩放时保持恒定。`exp` 类表达式的左半平面呈现黑色是数学上的真实行为：
  牛顿迭代会把那里的点弹射到约 2e^|x|，下一步 `exp` 即溢出任何浮点数
  （f32 约在 x ≲ −3.8，f64 约在 x ≲ −6.5）——参考资料中的渲染结果同样是黑色。
- **10+ 种调色板** —— Viridis、Plasma、Magma、Inferno、Cividis、Turbo、Rainbow、Jet、
  Coolwarm、Spectral。
- **悬浮设置面板** —— 可拖拽到任意位置、可折叠、透明度可调。
- **GitHub Pages 一键部署** —— 内置 GitHub Actions 工作流，推送即发布。

## 快速开始

```bash
npm install
npm run dev        # 开发服务器
npm run build      # 类型检查 + 生产构建（输出到 dist/）
npm run preview    # 预览生产构建
```

需要支持 WebGPU 的浏览器（推荐最新版 Chrome / Edge）。

## 表达式语法

| 元素 | 示例 | 说明 |
| --- | --- | --- |
| 变量 | `z`、`x`、`y` | 均表示同一复变量 |
| 常数 | `pi`、`π`、`e`、`i` | 保留字；`i` 为虚数单位 |
| 滑块常量 | `a`、`b`、`c`…… | 其他字母；每个自动生成实时滑块 |
| 运算符 | `+ - * / ^`、一元 `-` | `^` 右结合 |
| 隐式乘法 | `2z`、`2(z+1)`、`(z+1)(z-1)` | 支持 |
| 函数 | `sin cos tan exp ln log sqrt sinh cosh tanh pow` | 复变函数；`log` 即 `ln` |
| 不可微函数 | `abs arg re im conj` | 点击应用时报错（牛顿法要求全纯函数） |

推荐尝试：`z^3 - 1` · `z^3 + a*z + 1` · `sin(z) + z` · `exp(z) - 2` · `z^4 - z + i`

## 部署到 GitHub Pages

1. 将本仓库推送到 GitHub。
2. 仓库设置：**Settings → Pages → Source → GitHub Actions**。
3. 此后每次推送 `main` 分支都会触发 `.github/workflows/deploy.yml`，构建 `dist/` 并发布。
   也可在 Actions 页面手动触发。

## 实现原理

- `src/parser/` —— 词法分析、递归下降解析、符号求导、WGSL 代码生成，以及用于
  CPU 求根的 float64 JS 求值器。
- `src/render/` —— WebGPU 渲染管线（`gpu.ts`）、WGSL 着色器模板（`shader.ts`）、
  调色板，以及 2D 叠加层（坐标轴 / 网格 / 根标记）。
- `src/roots.ts` —— 基于当前视图种子网格的牛顿求根。
- `src/view.ts` —— 视图变换、滚轮缩放、平移，以及深度缩放用的 float32 高低位拆分。

性能优化（见 `docs/research.md`）：收敛提前退出、合并 uniform 缓冲区、双单精度坐标映射、
DPR 上限为 2。

## 测试

- 解析器单元测试：`node scripts/test-parser.mjs`
- 已使用 Chrome DevTools 完成完整交互测试（渲染、全部控件、错误路径与降级提示）。

## 项目提示词与 AI 说明

本项目由 **Kimi K3** 模型根据 `docs/requirements.md` 中的需求生成。原始提示词：

> 请阅读 docs 下面的所有文档，然后按照 docs/requirements.md 的要求，生成网站。
> 开发过程中，如要使用 subagent，仅使用 "deep" subagent，其他 subagent 因为 quota
> 不足暂时无法使用。可以使用 deep subagent 用于例如 explore 等任务。

后续提示词（配额恢复后继续开发时）：

> task was paused due to quota issues. now quota was reset, please continue.
> remember to update all the prompt I sent, including this one, to the readme.

包括 WebGPU 渲染、带符号求导的表达式解析、交互式 UI 在内的实现、测试与文档，
均由 AI 代理按照上述需求完成。
