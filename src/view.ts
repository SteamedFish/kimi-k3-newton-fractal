/**
 * View transform state: complex plane <-> screen coordinates.
 * Screen y-axis points down, complex y-axis points up.
 */
export interface ViewState {
  /** Complex coordinate of the viewport center (float64 on CPU). */
  cx: number;
  cy: number;
  /** Complex units per CSS pixel. */
  scale: number;
}

// f32 resolves ~7 decimal digits; below 1e-7 units/px adjacent pixels quantize
// to the same float32 coordinate and the fractal degrades into blocky patches.
export const MIN_SCALE = 1e-7;
export const MAX_SCALE = 1e6;

// Deep-zoom (double-single pipeline) floor: DS resolves ~14 decimal digits;
// below ~1e-14*max(1,|c|) the shader renders deterministic noise, not
// structure (docs/research.md §5.4) — never go lower.
export const DEEP_MIN_SCALE_FACTOR = 1e-14;

export function clampScale(s: number, deep = false, cMag = 1): number {
  const min = deep ? DEEP_MIN_SCALE_FACTOR * Math.max(1, cMag) : MIN_SCALE;
  return Math.min(MAX_SCALE, Math.max(min, s));
}

export function defaultView(cssWidth: number, cssHeight: number): ViewState {
  const s = 4 / Math.max(1, Math.min(cssWidth, cssHeight));
  return { cx: 0, cy: 0, scale: clampScale(s) };
}

/** CSS-pixel coordinates -> complex coordinate. */
export function screenToComplex(
  view: ViewState,
  px: number,
  py: number,
  cssWidth: number,
  cssHeight: number,
): [number, number] {
  return [
    view.cx + (px - cssWidth / 2) * view.scale,
    view.cy + (cssHeight / 2 - py) * view.scale,
  ];
}

/** Complex coordinate -> CSS-pixel coordinates. */
export function complexToScreen(
  view: ViewState,
  x: number,
  y: number,
  cssWidth: number,
  cssHeight: number,
): [number, number] {
  return [
    (x - view.cx) / view.scale + cssWidth / 2,
    cssHeight / 2 - (y - view.cy) / view.scale,
  ];
}

/** Zoom around a screen point (CSS pixels), keeping the point under the cursor fixed. */
export function zoomAt(
  view: ViewState,
  px: number,
  py: number,
  cssWidth: number,
  cssHeight: number,
  factor: number,
  deep = false,
): ViewState {
  const [zx, zy] = screenToComplex(view, px, py, cssWidth, cssHeight);
  const scale = clampScale(view.scale * factor, deep, Math.hypot(zx, zy));
  return {
    cx: zx - (px - cssWidth / 2) * scale,
    cy: zy - (cssHeight / 2 - py) * scale,
    scale,
  };
}

/** Pan by a screen-space delta (CSS pixels). */
export function panBy(view: ViewState, dxPx: number, dyPx: number): ViewState {
  return {
    ...view,
    cx: view.cx - dxPx * view.scale,
    cy: view.cy + dyPx * view.scale,
  };
}

/**
 * Split a float64 into a float32 head + float32 remainder (double-single style),
 * so shaders can reconstruct deep-zoom coordinates: value ≈ hi + lo.
 */
export function splitHiLo(v: number): [number, number] {
  const hi = Math.fround(v);
  return [hi, v - hi];
}
