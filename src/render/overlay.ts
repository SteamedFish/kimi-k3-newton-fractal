import type { ViewState } from '../view';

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

/**
 * Draw the 2D overlay (axes/grid/root markers) onto a canvas that exactly overlays
 * the WebGPU canvas. DPR-aware; clears the canvas first. Ticks use 1/2/5 nice-number
 * spacing derived from view.scale, with labels switching to scientific notation for
 * very small/large magnitudes. Root markers: filled circle in rootColors[i], thin
 * light outline, 1-based index label.
 */
export function drawOverlay(
  _canvas: HTMLCanvasElement,
  _view: ViewState,
  _opts: OverlayOptions,
): void {
  throw new Error('not implemented');
}
