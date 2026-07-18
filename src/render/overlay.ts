import { complexToScreen, type ViewState } from '../view';

export interface OverlayOptions {
  /** X/Y axes through the complex origin. */
  showOriginAxes: boolean;
  /** Axis frame along the canvas edges with ticks + labels. */
  showBorderAxes: boolean;
  /** Grid lines covering the whole view. */
  showGrid: boolean;
  /** Root markers in complex coordinates, or null to hide. */
  roots: ReadonlyArray<readonly [number, number]> | null;
  /** CSS color per root (matches fractal basin colors). */
  rootColors: string[];
}

const GRID_COLOR = 'rgba(255,255,255,0.07)';
const BORDER_COLOR = 'rgba(255,255,255,0.2)';
const AXIS_COLOR = 'rgba(255,255,255,0.35)';
const LABEL_COLOR = 'rgba(255,255,255,0.55)';
const LABEL_HALO = 'rgba(0,0,0,0.65)';
const LABEL_FONT = '11px system-ui, sans-serif';
const TARGET_SPACING_PX = 80;

// Dark halo behind label text keeps ticks readable on bright basins.
function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
): void {
  ctx.strokeStyle = LABEL_HALO;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = LABEL_COLOR;
  ctx.fillText(text, x, y);
}

// 1/2/5-series step whose on-screen spacing lands in [80, 160] CSS px.
function niceStep(scale: number): number {
  const pow = 10 ** Math.floor(Math.log10(scale * TARGET_SPACING_PX));
  for (const m of [1, 2, 5, 10]) {
    if ((m * pow) / scale >= TARGET_SPACING_PX) return m * pow;
  }
  return 10 * pow;
}

function formatTick(value: number, step: number): string {
  if (Math.abs(value) < step * 1e-9) return '0';
  const av = Math.abs(value);
  if (av >= 1e7 || av < 1e-4) {
    return value.toExponential(2).replace(/\.?0+e/, 'e');
  }
  const decimals = Math.min(10, Math.max(0, Math.ceil(-Math.log10(step))));
  let s = value.toFixed(decimals);
  if (s.includes('.')) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  return s;
}

/**
 * Draw the 2D overlay (axes/grid/root markers) onto a canvas that exactly overlays
 * the WebGPU canvas. DPR-aware; clears the canvas first. Ticks use 1/2/5 nice-number
 * spacing derived from view.scale, with labels switching to scientific notation for
 * very small/large magnitudes. Root markers: open circle in rootColors[i] with a
 * small white center dot. Draw order: grid, border axes, origin axes, root markers.
 */
export function drawOverlay(
  canvas: HTMLCanvasElement,
  view: ViewState,
  opts: OverlayOptions,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW <= 0 || cssH <= 0 || view.scale <= 0) return;
  const pxW = Math.round(cssW * dpr);
  const pxH = Math.round(cssH * dpr);
  if (canvas.width !== pxW) canvas.width = pxW;
  if (canvas.height !== pxH) canvas.height = pxH;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const step = niceStep(view.scale);
  const eps = 1e-9;
  const i0 = Math.ceil((view.cx - (cssW / 2) * view.scale) / step - eps);
  const i1 = Math.floor((view.cx + (cssW / 2) * view.scale) / step + eps);
  const j0 = Math.ceil((view.cy - (cssH / 2) * view.scale) / step - eps);
  const j1 = Math.floor((view.cy + (cssH / 2) * view.scale) / step + eps);
  const tickXs: number[] = [];
  const tickYs: number[] = [];
  for (let i = i0; i <= i1; i++) tickXs.push(i * step);
  for (let j = j0; j <= j1; j++) tickYs.push(j * step);

  const toPxX = (x: number): number => (x - view.cx) / view.scale + cssW / 2;
  const toPxY = (y: number): number => cssH / 2 - (y - view.cy) / view.scale;

  ctx.font = LABEL_FONT;
  ctx.lineWidth = 1;

  if (opts.showGrid) {
    ctx.strokeStyle = GRID_COLOR;
    ctx.beginPath();
    for (const x of tickXs) {
      const px = toPxX(x);
      ctx.moveTo(px, 0);
      ctx.lineTo(px, cssH);
    }
    for (const y of tickYs) {
      const py = toPxY(y);
      ctx.moveTo(0, py);
      ctx.lineTo(cssW, py);
    }
    ctx.stroke();
  }

  if (opts.showBorderAxes) {
    ctx.strokeStyle = BORDER_COLOR;
    ctx.beginPath();
    for (const x of tickXs) {
      const px = toPxX(x);
      ctx.moveTo(px, cssH - 5);
      ctx.lineTo(px, cssH);
    }
    for (const y of tickYs) {
      const py = toPxY(y);
      ctx.moveTo(0, py);
      ctx.lineTo(5, py);
    }
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const x of tickXs) {
      drawLabel(ctx, formatTick(x, step), toPxX(x), cssH - 7);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const y of tickYs) {
      drawLabel(ctx, formatTick(y, step), 7, toPxY(y));
    }
  }

  if (opts.showOriginAxes) {
    const px0 = toPxX(0);
    const py0 = toPxY(0);
    const yAxisVisible = px0 >= 0 && px0 <= cssW;
    const xAxisVisible = py0 >= 0 && py0 <= cssH;
    if (xAxisVisible || yAxisVisible) {
      ctx.strokeStyle = AXIS_COLOR;
      ctx.beginPath();
      if (yAxisVisible) {
        ctx.moveTo(px0, 0);
        ctx.lineTo(px0, cssH);
        for (const y of tickYs) {
          const py = toPxY(y);
          ctx.moveTo(px0 - 3, py);
          ctx.lineTo(px0 + 3, py);
        }
      }
      if (xAxisVisible) {
        ctx.moveTo(0, py0);
        ctx.lineTo(cssW, py0);
        for (const x of tickXs) {
          const px = toPxX(x);
          ctx.moveTo(px, py0 - 3);
          ctx.lineTo(px, py0 + 3);
        }
      }
      ctx.stroke();
      if (yAxisVisible) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const y of tickYs) {
          if (xAxisVisible && Math.abs(y) < step * eps) continue;
          drawLabel(ctx, formatTick(y, step), px0 + 5, toPxY(y));
        }
      }
      if (xAxisVisible) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (const x of tickXs) {
          if (yAxisVisible && Math.abs(x) < step * eps) continue;
          drawLabel(ctx, formatTick(x, step), toPxX(x), py0 + 5);
        }
      }
    }
  }

  if (opts.roots) {
    ctx.lineWidth = 2;
    for (let i = 0; i < opts.roots.length; i++) {
      const root = opts.roots[i];
      if (!root) continue;
      const [px, py] = complexToScreen(view, root[0], root[1], cssW, cssH);
      if (px < -12 || px > cssW + 12 || py < -12 || py > cssH + 12) continue;
      ctx.strokeStyle = opts.rootColors[i] ?? '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.beginPath();
      ctx.arc(px, py, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
