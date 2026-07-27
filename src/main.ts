import { compileJS, dsCompatible, emitWGSL, emitWGSLDS, parseExpression } from './parser/index';
import type { CompiledFn, ParseSuccess } from './parser/index';
import { NewtonRenderer } from './render/gpu';
import { PALETTES, getPalette } from './render/palettes';
import { drawOverlay } from './render/overlay';
import { defaultView, panBy, zoomAt } from './view';
import type { ViewState } from './view';
import { findRoots } from './roots';
import { initPanel } from './ui/panel';

const MAX_ITER = 1024;
const VIEW_ROOTS_DELAY = 400;
const SLIDER_ROOTS_DELAY = 250;

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`页面缺少元素 #${id}`);
  return el as T;
}

const gpuCanvas = $<HTMLCanvasElement>('gpu-canvas');
const overlayCanvas = $<HTMLCanvasElement>('overlay-canvas');
const panel = $<HTMLElement>('panel');
const panelBody = $<HTMLElement>('panel-body');
const exprInput = $<HTMLInputElement>('expr-input');
const applyBtn = $<HTMLButtonElement>('apply-btn');
const exprError = $<HTMLElement>('expr-error');
const constsContainer = $<HTMLElement>('consts-container');
const paletteSelect = $<HTMLSelectElement>('palette-select');
const toggleRoots = $<HTMLInputElement>('toggle-roots');
const toggleOriginAxes = $<HTMLInputElement>('toggle-origin-axes');
const toggleBorderAxes = $<HTMLInputElement>('toggle-border-axes');
const toggleGrid = $<HTMLInputElement>('toggle-grid');
const zoomInBtn = $<HTMLButtonElement>('zoom-in');
const zoomOutBtn = $<HTMLButtonElement>('zoom-out');
const zoomResetBtn = $<HTMLButtonElement>('zoom-reset');
const fallbackEl = $<HTMLElement>('webgpu-fallback');
const toastRoot = $<HTMLElement>('toast-root');

let renderer: NewtonRenderer | null = null;
let currentParse: ParseSuccess | null = null;
let fFn: CompiledFn | null = null;
let dfFn: CompiledFn | null = null;
let constValues: number[] = [];
let constRanges: Array<{ min: number; max: number }> = [];
let view: ViewState = defaultView(window.innerWidth, window.innerHeight);
let paletteId = 'viridis';
let roots: Array<[number, number]> = [];
let flatRoots: number[] = [];
let rootColors: string[] = [];

// Persistent root->color-slot assignment: a root keeps its slot for the whole
// expression session (matched by position), so basin/marker colors are stable
// across pans and zooms. New roots greedily take the free slot farthest from
// used ones, which spreads symmetric root sets (z^n - a) evenly on the palette.
const MAX_TRACKED_ROOTS = 8;
const ROOT_MATCH_TOL = 2e-3;
let rootSlots: Array<{ x: number; y: number; slot: number }> = [];
let activeSlots: Array<{ x: number; y: number; slot: number }> = [];

function slotT(slot: number): number {
  return slot / (MAX_TRACKED_ROOTS - 1);
}

function assignSlots(found: Array<[number, number]>): void {
  const used = new Set(rootSlots.map((s) => s.slot));
  for (const [x, y] of found) {
    if (rootSlots.some((s) => Math.hypot(s.x - x, s.y - y) < ROOT_MATCH_TOL)) continue;
    let bestSlot = -1;
    let bestScore = -1;
    for (let c = 0; c < MAX_TRACKED_ROOTS; c++) {
      if (used.has(c)) continue;
      let score = c === 0 ? 1 : 0;
      if (used.size > 0) {
        score = Math.min(...[...used].map((u) => Math.abs(u - c)));
      }
      if (score > bestScore) {
        bestScore = score;
        bestSlot = c;
      }
    }
    if (bestSlot < 0) continue;
    used.add(bestSlot);
    rootSlots.push({ x, y, slot: bestSlot });
  }
}

let rootsTimer = 0;
let applySeq = 0;

/* ---------- 深缩放（double-single）模式 ---------- */

// Hysteresis band (docs/research.md §5.4): enter DS below 1e-5*max(1,|c|),
// exit above 3e-5*max(1,|c|) — the f32 pipeline degrades 1-2 orders before its
// formal wall on basin boundaries, and the band prevents flip-flopping.
const DEEP_ENTER_FACTOR = 1e-5;
const DEEP_EXIT_FACTOR = 3e-5;
let deepMode = false;
let dsReady = false;
let deepToastShown = false;
// E2E escape hatch: ?forceDS=1 keeps the DS pipeline on software adapters so
// headless (SwiftShader) test runs can exercise deep zoom.
const forceDS = new URLSearchParams(window.location.search).has('forceDS');

function deepActive(): boolean {
  return deepMode && dsReady;
}

function updateDeepMode(): void {
  const threshold = Math.max(1, Math.hypot(view.cx, view.cy));
  if (!deepMode && view.scale < DEEP_ENTER_FACTOR * threshold) {
    deepMode = true;
  } else if (deepMode && view.scale > DEEP_EXIT_FACTOR * threshold) {
    deepMode = false;
  }
  if (deepActive() && !deepToastShown) {
    deepToastShown = true;
    toast('已进入深缩放模式：double-single 高精度渲染，可缩放至约 1e-14', 'info');
  }
}

/* ---------- Toast ---------- */

type ToastType = 'info' | 'warn' | 'error';

function toast(message: string, type: ToastType = 'info'): void {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  window.setTimeout(() => {
    el.classList.add('toast-out');
    window.setTimeout(() => el.remove(), 320);
  }, 4000);
}

/* ---------- FPS 看门狗 ---------- */

const frameTimes: number[] = [];
let lowFpsSince: number | null = null;
let fpsToastShown = false;

function noteFrame(interaction: boolean): void {
  const now = performance.now();
  frameTimes.push(now);
  if (frameTimes.length > 90) frameTimes.shift();
  if (!interaction || fpsToastShown) return;
  if (frameTimes.length < 10) return;
  const span = (frameTimes[frameTimes.length - 1] - frameTimes[0]) / 1000;
  if (span < 0.5) return;
  const fps = (frameTimes.length - 1) / span;
  if (fps >= 20) {
    lowFpsSince = null;
    return;
  }
  if (lowFpsSince === null) {
    lowFpsSince = now;
  } else if (now - lowFpsSince >= 5000) {
    fpsToastShown = true;
    toast('检测到帧率较低，可尝试减小画布尺寸或降低缩放级别', 'warn');
  }
}

/* ---------- 渲染 ---------- */

function renderFrame(maxIter: number, interaction = false): void {
  if (!renderer || !currentParse) return;
  renderer.render({ view, maxIter, consts: constValues, roots: flatRoots, deep: deepActive() });
  noteFrame(interaction);
  redrawOverlay();
}

// Read-only debug/E2E handle: lets browser tests observe the live render
// state (view scale, deep-mode flags) without poking module internals.
(window as unknown as { __nf: unknown }).__nf = {
  get view(): ViewState {
    return view;
  },
  get deepMode(): boolean {
    return deepMode;
  },
  get dsReady(): boolean {
    return dsReady;
  },
  get adapter(): string {
    return renderer?.adapterInfo ?? 'none';
  },
  get dsIterCap(): number {
    return renderer?.dsIterBudget ?? 0;
  },
};

function requestRender(interaction: boolean): void {
  renderFrame(MAX_ITER, interaction);
}

function scheduleRootsRecompute(delay: number): void {
  window.clearTimeout(rootsTimer);
  rootsTimer = window.setTimeout(() => {
    recomputeRoots();
    requestRender(false);
  }, delay);
}

function onViewChanged(interaction: boolean): void {
  updateDeepMode();
  requestRender(interaction);
  scheduleRootsRecompute(VIEW_ROOTS_DELAY);
}

function redrawOverlay(): void {
  drawOverlay(overlayCanvas, view, {
    showOriginAxes: toggleOriginAxes.checked,
    showBorderAxes: toggleBorderAxes.checked,
    showGrid: toggleGrid.checked,
    roots: toggleRoots.checked ? roots : null,
    rootColors,
  });
}

/* ---------- 根求解 ---------- */

function recomputeRoots(): void {
  if (fFn && dfFn) {
    const w = gpuCanvas.clientWidth || window.innerWidth;
    const h = gpuCanvas.clientHeight || window.innerHeight;
    const found = findRoots(fFn, dfFn, constValues, view, w, h, MAX_TRACKED_ROOTS);
    if (found.length > 0) {
      assignSlots(found);
      activeSlots = rootSlots
        .filter((s) => found.some(([x, y]) => Math.hypot(s.x - x, s.y - y) < ROOT_MATCH_TOL))
        .sort((a, b) => a.slot - b.slot);
      roots = activeSlots.map((s) => [s.x, s.y]);
      flatRoots = [];
      for (const s of activeSlots) flatRoots.push(s.x, s.y, slotT(s.slot), 0);
      updateRootColors();
    }
  }
}

function updateRootColors(): void {
  rootColors = [];
  const n = roots.length;
  if (n === 0 || PALETTES.length === 0) return;
  const { rgba } = getPalette(paletteId);
  for (let i = 0; i < n; i++) {
    const t = slotT(activeSlots[i].slot);
    const idx = Math.min(255, Math.max(0, Math.round(t * 255))) * 4;
    rootColors.push(`rgb(${rgba[idx]}, ${rgba[idx + 1]}, ${rgba[idx + 2]})`);
  }
}

/* ---------- 常量滑块 ---------- */

function formatNum(v: number): string {
  return Number(v.toPrecision(6)).toString();
}

function buildConstRow(name: string, i: number): void {
  const range = constRanges[i];
  const row = document.createElement('div');
  row.className = 'const-row';

  const label = document.createElement('span');
  label.className = 'const-name';
  label.textContent = name;

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = String(range.min);
  slider.max = String(range.max);
  slider.step = String((range.max - range.min) / 200 || 0.01);
  slider.value = String(constValues[i]);
  slider.title = `常量 ${name}`;

  const numInput = document.createElement('input');
  numInput.type = 'number';
  numInput.className = 'const-value';
  numInput.step = slider.step;
  numInput.value = formatNum(constValues[i]);
  numInput.title = `${name} 当前值`;

  const minInput = document.createElement('input');
  minInput.type = 'number';
  minInput.className = 'const-bound';
  minInput.value = formatNum(range.min);
  minInput.title = `${name} 最小值`;

  const maxInput = document.createElement('input');
  maxInput.type = 'number';
  maxInput.className = 'const-bound';
  maxInput.value = formatNum(range.max);
  maxInput.title = `${name} 最大值`;

  const syncValue = (v: number, fromSlider: boolean): void => {
    const r = constRanges[i];
    const clamped = Math.min(r.max, Math.max(r.min, v));
    constValues[i] = clamped;
    if (fromSlider) numInput.value = formatNum(clamped);
    else slider.value = String(clamped);
    requestRender(true);
    scheduleRootsRecompute(SLIDER_ROOTS_DELAY);
  };

  slider.addEventListener('input', () => syncValue(Number(slider.value), true));
  numInput.addEventListener('change', () => {
    const v = Number(numInput.value);
    syncValue(Number.isFinite(v) ? v : constValues[i], false);
    numInput.value = formatNum(constValues[i]);
  });

  const applyRange = (): void => {
    let mn = Number(minInput.value);
    let mx = Number(maxInput.value);
    if (!Number.isFinite(mn)) mn = constRanges[i].min;
    if (!Number.isFinite(mx)) mx = constRanges[i].max;
    if (mn > mx) [mn, mx] = [mx, mn];
    if (mn === mx) mx = mn + 1;
    constRanges[i] = { min: mn, max: mx };
    minInput.value = formatNum(mn);
    maxInput.value = formatNum(mx);
    slider.min = String(mn);
    slider.max = String(mx);
    slider.step = String((mx - mn) / 200);
    numInput.step = slider.step;
    syncValue(constValues[i], false);
    numInput.value = formatNum(constValues[i]);
  };
  minInput.addEventListener('change', applyRange);
  maxInput.addEventListener('change', applyRange);

  row.append(label, slider, numInput, minInput, maxInput);
  constsContainer.appendChild(row);
}

function rebuildConstSliders(): void {
  constsContainer.textContent = '';
  if (!currentParse) return;
  currentParse.constants.forEach((name, i) => buildConstRow(name, i));
  if (currentParse.constants.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'consts-empty';
    empty.textContent = '当前表达式没有可调常量';
    constsContainer.appendChild(empty);
  }
}

/* ---------- 表达式应用 ---------- */

async function applyExpression(): Promise<void> {
  const result = parseExpression(exprInput.value);
  if (!result.ok) {
    exprError.textContent = result.error;
    return;
  }
  exprError.textContent = '';
  if (result.variables.length > 1) {
    toast(
      `检测到多个变量 ${result.variables.join('、')}：它们将被视为同一个复变量处理`,
      'warn',
    );
  }

  const oldValues = new Map<string, number>();
  const oldRanges = new Map<string, { min: number; max: number }>();
  if (currentParse) {
    currentParse.constants.forEach((name, i) => {
      oldValues.set(name, constValues[i]);
      oldRanges.set(name, constRanges[i]);
    });
  }
  constValues = result.constants.map((name) => oldValues.get(name) ?? 1.0);
  constRanges = result.constants.map(
    (name) => oldRanges.get(name) ?? { min: -5, max: 5 },
  );
  currentParse = result;
  fFn = compileJS(result.ast);
  dfFn = compileJS(result.derivative);
  rebuildConstSliders();

  const seq = ++applySeq;
  if (renderer) {
    await renderer.setExpression(emitWGSL(result.ast), emitWGSL(result.derivative));
    if (seq !== applySeq) return;
    const compatA = dsCompatible(result.ast);
    const compat = compatA.ok ? dsCompatible(result.derivative) : compatA;
    dsReady = false;
    deepToastShown = false;
    if (renderer.isSoftwareAdapter && !forceDS) {
      // SwiftShader/llvmpipe rasterizes the DS shader on the CPU (10-20x f32
      // cost); deep zoom stays off, the boot toast explains how to enable it.
    } else if (compat.ok) {
      dsReady = await renderer.setExpressionDS(
        emitWGSLDS(result.ast),
        emitWGSLDS(result.derivative),
      );
      if (seq !== applySeq) return;
      if (!dsReady) {
        toast('深缩放管线编译失败，缩放下限保持 1e-7', 'warn');
      }
    } else {
      toast(`该表达式暂不支持深缩放：${compat.reason}`, 'warn');
    }
  }
  updateDeepMode();
  roots = [];
  rootSlots = [];
  activeSlots = [];
  recomputeRoots();
  requestRender(false);
}

/* ---------- 回退 ---------- */

function showFallback(): void {
  fallbackEl.hidden = false;
  const controls = panelBody.querySelectorAll<
    HTMLInputElement | HTMLButtonElement | HTMLSelectElement
  >('input, button, select');
  controls.forEach((ctl) => {
    ctl.disabled = true;
  });
}

/* ---------- 事件接线 ---------- */

function wireEvents(): void {
  applyBtn.addEventListener('click', () => void applyExpression());
  exprInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void applyExpression();
    }
  });

  gpuCanvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (!renderer || !currentParse) return;
      const rect = gpuCanvas.getBoundingClientRect();
      const factor = Math.pow(1.0015, e.deltaY);
      view = zoomAt(
        view,
        e.clientX - rect.left,
        e.clientY - rect.top,
        rect.width,
        rect.height,
        factor,
        deepActive(),
      );
      onViewChanged(true);
    },
    { passive: false },
  );

  let panning = false;
  let lastX = 0;
  let lastY = 0;
  gpuCanvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !renderer) return;
    panning = true;
    lastX = e.clientX;
    lastY = e.clientY;
    gpuCanvas.setPointerCapture(e.pointerId);
    gpuCanvas.classList.add('dragging');
  });
  gpuCanvas.addEventListener('pointermove', (e) => {
    if (!panning) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (dx === 0 && dy === 0) return;
    view = panBy(view, dx, dy);
    onViewChanged(true);
  });
  const endPan = (e: PointerEvent): void => {
    if (!panning) return;
    panning = false;
    gpuCanvas.classList.remove('dragging');
    if (gpuCanvas.hasPointerCapture(e.pointerId)) {
      gpuCanvas.releasePointerCapture(e.pointerId);
    }
  };
  gpuCanvas.addEventListener('pointerup', endPan);
  gpuCanvas.addEventListener('pointercancel', endPan);

  const zoomFromCenter = (factor: number): void => {
    if (!renderer || !currentParse) return;
    const rect = gpuCanvas.getBoundingClientRect();
    view = zoomAt(view, rect.width / 2, rect.height / 2, rect.width, rect.height, factor, deepActive());
    onViewChanged(true);
  };
  zoomInBtn.addEventListener('click', () => zoomFromCenter(0.5));
  zoomOutBtn.addEventListener('click', () => zoomFromCenter(2));
  zoomResetBtn.addEventListener('click', () => {
    if (!renderer) return;
    const rect = gpuCanvas.getBoundingClientRect();
    view = defaultView(rect.width, rect.height);
    onViewChanged(true);
  });

  toggleRoots.addEventListener('change', () => {
    if (toggleRoots.checked) recomputeRoots();
    redrawOverlay();
  });
  toggleOriginAxes.addEventListener('change', redrawOverlay);
  toggleBorderAxes.addEventListener('change', redrawOverlay);
  toggleGrid.addEventListener('change', redrawOverlay);

  paletteSelect.addEventListener('change', () => {
    paletteId = paletteSelect.value;
    if (renderer) renderer.setPalette(paletteId);
    updateRootColors();
    requestRender(false);
  });

  const resizeObserver = new ResizeObserver(() => {
    syncOverlaySize();
    if (renderer) {
      renderer.resize();
      requestRender(false);
    }
  });
  resizeObserver.observe(document.body);
}

function syncOverlaySize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  overlayCanvas.width = Math.max(1, Math.round(overlayCanvas.clientWidth * dpr));
  overlayCanvas.height = Math.max(1, Math.round(overlayCanvas.clientHeight * dpr));
}

/* ---------- 启动 ---------- */

async function boot(): Promise<void> {
  initPanel(panel);
  for (const p of PALETTES) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    paletteSelect.appendChild(opt);
  }
  paletteSelect.value = paletteId;
  wireEvents();
  syncOverlaySize();

  const hasGpu = Boolean((navigator as Navigator & { gpu?: unknown }).gpu);
  if (hasGpu) {
    renderer = await NewtonRenderer.create(gpuCanvas);
  }
  if (!renderer) {
    await applyExpression();
    showFallback();
    return;
  }

  renderer.resize();
  gpuCanvas.addEventListener('webgpu-device-lost', () => {
    toast('WebGPU 设备连接已丢失，请刷新页面重试', 'error');
    renderer?.dispose();
    renderer = null;
    showFallback();
  });

  if (renderer.isSoftwareAdapter) {
    toast(
      `检测到软件渲染（${renderer.adapterInfo}）：WebGPU 未使用 GPU 加速，深缩放已禁用。` +
        '请启用硬件加速（Chrome 可在 chrome://flags 启用 Vulkan / WebGPU）后刷新',
      'warn',
    );
  }

  await applyExpression();
}

void boot();
