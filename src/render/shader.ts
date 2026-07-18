/**
 * Builds the complete WGSL module for the Newton fractal render pass.
 * `fExpr` / `dfExpr` are expression snippets produced by parser.emitWGSL and follow
 * the emission contract documented in src/parser/index.ts — this module MUST define
 * every helper they may reference (cadd…cconj, cabs, carg) plus:
 *
 *   struct U {
 *     center: vec4<f32>,          // cxHi, cxLo, cyHi, cyLo (double-single split)
 *     params0: vec4<f32>,         // x: scalePerDevicePx, y: maxIter, z: numRoots, w: numConsts
 *     consts: array<vec4<f32>,4>, // up to 16 slider constants
 *     roots:  array<vec4<f32>,8>, // up to 16 roots, .xy = complex position
 *   };
 *   @group(0) @binding(0) var<uniform> u: U;
 *   @group(0) @binding(1) var palTex: texture_2d<f32>;  // 256x1 RGBA palette
 *   @group(0) @binding(2) var palSamp: sampler;         // linear, clamp-to-edge
 *
 * Coordinate mapping per fragment (device pixel px, resolution res):
 *   off = (px - 0.5 * res) * u.params0.x;  re = (u.center.x + off.x) + u.center.y;
 *   im coordinate analogous with flipped screen y.
 *
 * Coloring: converged root index k -> palette u = (numRoots==1) ? 0.5 : k/(numRoots-1);
 * brightness shaded by iteration count; non-converged pixels near-black; when
 * numRoots == 0 fall back to palette-by-iteration so the view is never blank.
 * Newton loop: early exit when |f(z)| < 1e-6 or |dz| < 1e-12; division guarded
 * against near-zero derivative.
 */
export function buildShader(_fExpr: string, _dfExpr: string): string {
  throw new Error('not implemented');
}
