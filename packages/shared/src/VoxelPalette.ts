import { GRASS, DIRT, STONE, SAND, SNOW, WATER } from "@game/shared";

let cachedVariants: Record<number, Array<[number, number, number]>> | null = null;

function getVariantsMap(): Record<number, Array<[number, number, number]>> {
  if (cachedVariants) return cachedVariants;

  cachedVariants = {
    [GRASS]: new Array(
      [0.56, 0.57, 0.25],
      [0.52, 0.54, 0.23],
      [0.60, 0.60, 0.27],
      [0.48, 0.51, 0.22],
      [0.63, 0.61, 0.29],
      [0.45, 0.49, 0.21],
      [0.54, 0.56, 0.26]
    ),
    [DIRT]: new Array(
      [0.36, 0.24, 0.14],
      [0.33, 0.22, 0.13],
      [0.39, 0.26, 0.15],
      [0.31, 0.20, 0.12],
      [0.42, 0.29, 0.17],
      [0.35, 0.23, 0.14]
    ),
    [STONE]: new Array(
      [0.47, 0.48, 0.46],
      [0.43, 0.44, 0.43],
      [0.51, 0.51, 0.49],
      [0.45, 0.46, 0.47],
      [0.49, 0.48, 0.45],
      [0.41, 0.42, 0.41]
    ),
    [SAND]: new Array(
      [0.83, 0.78, 0.63],
      [0.80, 0.75, 0.60],
      [0.86, 0.81, 0.66],
      [0.77, 0.72, 0.57],
      [0.84, 0.79, 0.65],
      [0.79, 0.74, 0.58]
    ),
    [SNOW]: new Array(
      [0.91, 0.93, 0.95],
      [0.88, 0.91, 0.94],
      [0.94, 0.95, 0.97],
      [0.86, 0.89, 0.93],
      [0.92, 0.94, 0.96]
    ),
    [WATER]: new Array(
      [0.19, 0.52, 0.58],
      [0.17, 0.48, 0.55],
      [0.22, 0.56, 0.61],
      [0.15, 0.43, 0.51],
      [0.18, 0.50, 0.57]
    ),
    7: new Array(
      [0.34, 0.27, 0.19],
      [0.30, 0.24, 0.17],
      [0.38, 0.30, 0.21],
      [0.32, 0.25, 0.18],
      [0.36, 0.28, 0.20]
    ),
    8: new Array(
      [0.38, 0.43, 0.18],
      [0.34, 0.39, 0.16],
      [0.43, 0.47, 0.20],
      [0.36, 0.41, 0.17],
      [0.41, 0.45, 0.19]
    )
  };

  return cachedVariants;
}

const FALLBACK_TONES: Array<[number, number, number]> = new Array([0.55, 0.55, 0.55]);

export function getToneIndex(wx: number, wy: number, wz: number): number {
  let h = Math.imul(wx, 374761393) ^ Math.imul(wy, 668265263) ^ Math.imul(wz, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) & 7;
}

export function getShadeColor(mat: number, shade: number, toneIdx = 0): [number, number, number] {
  const list = getVariantsMap()[mat] ?? FALLBACK_TONES;
  const base = list[toneIdx % list.length];
  return [
    Math.min(1, base[0] * shade),
    Math.min(1, base[1] * shade),
    Math.min(1, base[2] * shade)
  ];
}
