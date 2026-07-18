import type { ViewState } from '../view';

export interface FrameParams {
  /** View in CSS-pixel units; the renderer converts to device pixels internally. */
  view: ViewState;
  maxIter: number;
  /** Slider constant values ordered by ParseResult.constants (max 16). */
  consts: readonly number[];
  /** Flat [re0, im0, re1, im1, …] root positions (max 16 roots). */
  roots: readonly number[];
}

/**
 * WebGPU renderer. `create` returns null when WebGPU is unavailable so the caller
 * can show a friendly fallback. All methods are no-throw after creation; pipeline
 * (re)compilation happens in setExpression.
 */
export class NewtonRenderer {
  static async create(_canvas: HTMLCanvasElement): Promise<NewtonRenderer | null> {
    throw new Error('not implemented');
  }

  /** Rebuild the render pipeline for a new expression pair (WGSL snippets from parser.emitWGSL). */
  async setExpression(_fWgsl: string, _dfWgsl: string): Promise<void> {
    throw new Error('not implemented');
  }

  /** Switch the active palette (id from src/render/palettes.ts PALETTES). */
  setPalette(_id: string): void {
    throw new Error('not implemented');
  }

  /** Sync backing size with clientWidth/Height * devicePixelRatio (capped at 2). Call on resize. */
  resize(): void {
    throw new Error('not implemented');
  }

  render(_p: FrameParams): void {
    throw new Error('not implemented');
  }

  dispose(): void {
    throw new Error('not implemented');
  }
}
