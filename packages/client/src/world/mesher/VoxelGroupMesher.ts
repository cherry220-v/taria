import { VOXELS_PER_BLOCK, VOXEL_SIZE, AIR, WATER, getShadeColor } from "@game/shared";
import { type BuiltGeometry } from "./GreedyMesher.ts";

function pushQuad(
  positions: number[],
  indices: number[],
  normals: number[],
  colors: number[],
  p0: number[],
  p1: number[],
  p2: number[],
  p3: number[],
  nx: number,
  ny: number,
  nz: number,
  col: number[]
) {
  const base = positions.length / 3;
  const pts = new Array(p0, p1, p2, p3);

  for (const p of pts) {
    positions.push(p[0], p[1], p[2]);
    normals.push(nx, ny, nz);
    colors.push(col[0], col[1], col[2], 1);
  }

  indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
}

export function buildBlockGroupGeometry(
  worldBlockX: number,
  worldBlockY: number,
  worldBlockZ: number,
  getVoxelAt: (lx: number, ly: number, lz: number) => number
): BuiltGeometry {
  const N = VOXELS_PER_BLOCK; // 16
  const startWorld = new Array(worldBlockX, worldBlockY, worldBlockZ);

  const positions: number[] = new Array();
  const indices: number[] = new Array();
  const normals: number[] = new Array();
  const colors: number[] = new Array();

  const isOpaque = (mat: number) => mat !== AIR && mat !== WATER;

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;

    const x = new Array(0, 0, 0);
    const q = new Array(0, 0, 0);
    q[d] = 1;

    const mask = new Int16Array(N * N);

    for (x[d] = -1; x[d] < N; ) {
      let n = 0;
      for (x[v] = 0; x[v] < N; x[v]++) {
        for (x[u] = 0; x[u] < N; x[u]++) {
          const a = getVoxelAt(x[0], x[1], x[2]);
          const b = getVoxelAt(x[0] + q[0], x[1] + q[1], x[2] + q[2]);

          const aInBlock = x[d] >= 0;
          const bInBlock = x[d] < N - 1;

          const aOpaque = isOpaque(a);
          const bOpaque = isOpaque(b);

          if (a === b || (aOpaque && bOpaque)) {
            mask[n++] = 0;
          } else if ((aOpaque || (a === WATER && b === AIR)) && aInBlock) {
            mask[n++] = a;
          } else if ((bOpaque || (b === WATER && a === AIR)) && bInBlock) {
            mask[n++] = -b;
          } else {
            mask[n++] = 0;
          }
        }
      }

      x[d]++;
      n = 0;

      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; ) {
          const c = mask[n];
          if (c !== 0) {
            let w = 1;
            while (i + w < N && mask[n + w] === c) w++;

            let h = 1;
            let done = false;
            while (j + h < N) {
              for (let k = 0; k < w; k++) {
                if (mask[n + k + h * N] !== c) {
                  done = true;
                  break;
                }
              }
              if (done) break;
              h++;
            }

            x[u] = i;
            x[v] = j;

            const du = new Array(0, 0, 0);
            const dv = new Array(0, 0, 0);
            du[u] = w;
            dv[v] = h;

            const mat = Math.abs(c);
            const isPositive = c > 0;
            const shade = d === 1 ? (isPositive ? 1.04 : 0.55) : (d === 0 ? 0.84 : 0.92);
            const col = getShadeColor(mat, shade);

            const p0 = new Array(
              startWorld[0] + x[0] * VOXEL_SIZE,
              startWorld[1] + x[1] * VOXEL_SIZE,
              startWorld[2] + x[2] * VOXEL_SIZE
            );
            const p1 = new Array(
              startWorld[0] + (x[0] + du[0]) * VOXEL_SIZE,
              startWorld[1] + (x[1] + du[1]) * VOXEL_SIZE,
              startWorld[2] + (x[2] + du[2]) * VOXEL_SIZE
            );
            const p2 = new Array(
              startWorld[0] + (x[0] + du[0] + dv[0]) * VOXEL_SIZE,
              startWorld[1] + (x[1] + du[1] + dv[1]) * VOXEL_SIZE,
              startWorld[2] + (x[2] + du[2] + dv[2]) * VOXEL_SIZE
            );
            const p3 = new Array(
              startWorld[0] + (x[0] + dv[0]) * VOXEL_SIZE,
              startWorld[1] + (x[1] + dv[1]) * VOXEL_SIZE,
              startWorld[2] + (x[2] + dv[2]) * VOXEL_SIZE
            );

            const norm = new Array(0, 0, 0);
            norm[d] = isPositive ? 1 : -1;

            if (isPositive) {
              pushQuad(positions, indices, normals, colors, p0, p1, p2, p3, norm[0], norm[1], norm[2], col);
            } else {
              pushQuad(positions, indices, normals, colors, p0, p3, p2, p1, norm[0], norm[1], norm[2], col);
            }

            for (let l = 0; l < h; l++) {
              for (let k = 0; k < w; k++) {
                mask[n + k + l * N] = 0;
              }
            }

            i += w;
            n += w;
          } else {
            i++;
            n++;
          }
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint16Array(indices),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors)
  };
}
