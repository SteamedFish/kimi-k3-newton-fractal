import type { CompiledFn } from './parser/index';
import { screenToComplex } from './view';
import type { ViewState } from './view';

const SEED_GRID = 28;
const MAX_ITER = 80;
const CONVERGED_F = 1e-10;
const BAIL_DZ = 1e-13;
const BAIL_Z = 1e6;
const MIN_DENOM = 1e-24;

function newtonFromSeed(
  f: CompiledFn,
  df: CompiledFn,
  consts: readonly number[],
  x0: number,
  y0: number,
): [number, number] | null {
  let x = x0;
  let y = y0;
  for (let i = 0; i < MAX_ITER; i++) {
    const [fx, fy] = f([x, y], consts);
    if (Math.hypot(fx, fy) < CONVERGED_F) return [x, y];
    const [dx, dy] = df([x, y], consts);
    const denom = dx * dx + dy * dy;
    if (!(denom > MIN_DENOM)) return null;
    const qx = (fx * dx + fy * dy) / denom;
    const qy = (fy * dx - fx * dy) / denom;
    x -= qx;
    y -= qy;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (Math.hypot(qx, qy) < BAIL_DZ) return null;
    if (Math.hypot(x, y) > BAIL_Z) return null;
  }
  const [fx, fy] = f([x, y], consts);
  return Math.hypot(fx, fy) < CONVERGED_F ? [x, y] : null;
}

export function findRoots(
  f: CompiledFn,
  df: CompiledFn,
  consts: readonly number[],
  view: ViewState,
  cssWidth: number,
  cssHeight: number,
  maxRoots = 16,
): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  const dedupeTol = Math.max(1e-7, view.scale * 0.5);
  for (let gy = 0; gy < SEED_GRID; gy++) {
    for (let gx = 0; gx < SEED_GRID; gx++) {
      const px = ((gx + 0.5) / SEED_GRID) * cssWidth;
      const py = ((gy + 0.5) / SEED_GRID) * cssHeight;
      const [sx, sy] = screenToComplex(view, px, py, cssWidth, cssHeight);
      const root = newtonFromSeed(f, df, consts, sx, sy);
      if (root === null) continue;
      const dup = found.some(
        ([rx, ry]) => Math.hypot(rx - root[0], ry - root[1]) < dedupeTol,
      );
      if (dup) continue;
      found.push(root);
      if (found.length >= maxRoots) break;
    }
    if (found.length >= maxRoots) break;
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return found;
}
