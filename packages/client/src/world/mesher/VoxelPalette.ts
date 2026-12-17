import { GRASS, DIRT, STONE, SAND, SNOW, WATER } from "@game/shared";

const COLORS: Record<number, number[]> = {
  [GRASS]: new Array(0.32, 0.58, 0.22),
  [DIRT]: new Array(0.50, 0.36, 0.22),
  [STONE]: new Array(0.52, 0.53, 0.56),
  [SAND]: new Array(0.84, 0.78, 0.54),
  [SNOW]: new Array(0.94, 0.96, 0.99),
  [WATER]: new Array(0.16, 0.45, 0.78)
};

export function getShadeColor(mat: number, dirFactor: number): number[] {
  const base = COLORS[mat] || COLORS[STONE];
  return new Array(
    Math.min(1, base[0] * dirFactor),
    Math.min(1, base[1] * dirFactor),
    Math.min(1, base[2] * dirFactor)
  );
}
