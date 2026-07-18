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

/** [t, r, g, b] with t in [0,1] and rgb in 0-255. */
type Stop = readonly [number, number, number, number];

const LUT_SIZE = 256;

function buildLUT(stops: readonly Stop[]): Uint8Array {
  const out = new Uint8Array(LUT_SIZE * 4);
  for (let i = 0; i < LUT_SIZE; i++) {
    const t = i / (LUT_SIZE - 1);
    let seg = 0;
    while (seg < stops.length - 2 && t > stops[seg + 1][0]) seg++;
    const a = stops[seg];
    const b = stops[seg + 1];
    const span = b[0] - a[0];
    const f = span > 0 ? Math.min(1, Math.max(0, (t - a[0]) / span)) : 0;
    const o = i * 4;
    out[o] = Math.round(a[1] + (b[1] - a[1]) * f);
    out[o + 1] = Math.round(a[2] + (b[2] - a[2]) * f);
    out[o + 2] = Math.round(a[3] + (b[3] - a[3]) * f);
    out[o + 3] = 255;
  }
  return out;
}

function hsv(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const u = v * (1 - (1 - f) * s);
  let r: number;
  let g: number;
  let b: number;
  switch (((i % 6) + 6) % 6) {
    case 0: r = v; g = u; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = u; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = u; g = p; b = v; break;
    default: r = v; g = p; b = q; break;
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function hsvStops(count: number, hueFrom: number, hueTo: number): Stop[] {
  const stops: Stop[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const [r, g, b] = hsv(hueFrom + (hueTo - hueFrom) * t, 1, 1);
    stops.push([t, r, g, b]);
  }
  return stops;
}

// Stop tables approximate the published reference colormaps (matplotlib for
// viridis/plasma/magma/inferno/cividis/twilight, Google AI for turbo, Moreland
// for coolwarm, ColorBrewer for spectral, MATLAB for jet, classic HSV rainbow).
const VIRIDIS: readonly Stop[] = [
  [0, 68, 1, 84], [0.13, 71, 44, 122], [0.25, 59, 81, 139],
  [0.38, 44, 113, 142], [0.5, 33, 144, 141], [0.63, 39, 173, 129],
  [0.75, 92, 200, 99], [0.88, 170, 220, 50], [1, 253, 231, 37],
];

const PLASMA: readonly Stop[] = [
  [0, 13, 8, 135], [0.13, 75, 3, 161], [0.25, 125, 3, 168],
  [0.38, 168, 34, 150], [0.5, 203, 70, 121], [0.63, 229, 107, 93],
  [0.75, 248, 148, 65], [0.88, 253, 195, 40], [1, 240, 249, 33],
];

const MAGMA: readonly Stop[] = [
  [0, 0, 0, 4], [0.13, 28, 16, 68], [0.25, 79, 18, 123],
  [0.38, 129, 37, 129], [0.5, 181, 54, 122], [0.63, 229, 80, 100],
  [0.75, 251, 135, 97], [0.88, 254, 194, 135], [1, 252, 253, 191],
];

const INFERNO: readonly Stop[] = [
  [0, 0, 0, 4], [0.13, 31, 12, 72], [0.25, 85, 15, 109],
  [0.38, 136, 34, 106], [0.5, 186, 54, 85], [0.63, 227, 89, 51],
  [0.75, 249, 140, 10], [0.88, 249, 201, 50], [1, 252, 255, 164],
];

const CIVIDIS: readonly Stop[] = [
  [0, 0, 34, 78], [0.125, 30, 52, 99], [0.25, 57, 73, 107],
  [0.375, 80, 93, 112], [0.5, 102, 112, 112], [0.625, 127, 133, 105],
  [0.75, 156, 155, 93], [0.875, 190, 179, 77], [1, 254, 232, 56],
];

const TURBO: readonly Stop[] = [
  [0, 48, 18, 59], [0.125, 71, 85, 214], [0.25, 38, 158, 224],
  [0.375, 26, 204, 178], [0.5, 71, 232, 123], [0.625, 160, 240, 70],
  [0.75, 227, 214, 39], [0.875, 244, 130, 24], [1, 122, 4, 3],
];

const RAINBOW: readonly Stop[] = hsvStops(9, 0, 5 / 6);

const JET: readonly Stop[] = [
  [0, 0, 0, 128], [0.125, 0, 0, 255], [0.25, 0, 127, 255],
  [0.375, 0, 255, 255], [0.5, 127, 255, 127], [0.625, 255, 255, 0],
  [0.75, 255, 127, 0], [0.875, 255, 0, 0], [1, 128, 0, 0],
];

const COOLWARM: readonly Stop[] = [
  [0, 59, 76, 192], [0.125, 92, 112, 204], [0.25, 127, 149, 220],
  [0.375, 164, 182, 229], [0.5, 221, 221, 221], [0.625, 230, 172, 158],
  [0.75, 219, 116, 96], [0.875, 203, 60, 60], [1, 180, 4, 38],
];

const SPECTRAL: readonly Stop[] = [
  [0, 158, 1, 66], [0.1, 213, 62, 79], [0.2, 244, 109, 67],
  [0.3, 253, 174, 97], [0.4, 254, 224, 139], [0.5, 255, 255, 191],
  [0.6, 230, 245, 152], [0.7, 171, 221, 164], [0.8, 102, 194, 165],
  [0.9, 50, 136, 189], [1, 94, 79, 162],
];

// Cyclic: pale pink -> magenta/purple -> dark navy center -> back to pale pink.
const TWILIGHT: readonly Stop[] = [
  [0, 226, 217, 226], [0.1, 177, 148, 196], [0.25, 128, 60, 150],
  [0.4, 52, 45, 112], [0.5, 28, 22, 74], [0.6, 52, 45, 112],
  [0.75, 138, 54, 143], [0.9, 183, 152, 198], [1, 226, 217, 226],
];

function definePalettes(): Palette[] {
  const defs: ReadonlyArray<readonly [string, string, readonly Stop[]]> = [
    ['viridis', 'Viridis 翠绿', VIRIDIS],
    ['plasma', 'Plasma 等离子', PLASMA],
    ['magma', 'Magma 岩浆', MAGMA],
    ['inferno', 'Inferno 烈焰', INFERNO],
    ['cividis', 'Cividis 色觉友好', CIVIDIS],
    ['turbo', 'Turbo 涡轮', TURBO],
    ['rainbow', 'Rainbow 彩虹', RAINBOW],
    ['jet', 'Jet 喷射', JET],
    ['coolwarm', 'Coolwarm 冷暖', COOLWARM],
    ['spectral', 'Spectral 光谱', SPECTRAL],
    ['twilight', 'Twilight 暮色', TWILIGHT],
  ];
  return defs.map(([id, name, stops]) => ({ id, name, rgba: buildLUT(stops) }));
}

export const PALETTES: Palette[] = definePalettes();

export function getPalette(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}
