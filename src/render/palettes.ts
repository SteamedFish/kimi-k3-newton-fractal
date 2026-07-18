/**
 * Color palettes: each is a 256x1 RGBA8 lookup (Uint8Array of length 256*4),
 * generated from color stops approximating the named reference colormaps.
 * At least these 10 ids must exist:
 *   viridis, plasma, magma, inferno, cividis, turbo, rainbow, jet, coolwarm, spectral
 */
export interface Palette {
  id: string;
  /** Display name shown in the UI selector. */
  name: string;
  rgba: Uint8Array;
}

export const PALETTES: Palette[] = [];

export function getPalette(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}
