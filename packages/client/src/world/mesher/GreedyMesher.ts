import { CHUNK_SIZE, VOXEL_SIZE, AIR, VOXELS_PER_BLOCK, getToneIndex } from "@game/shared";
import { type DecodedChunk } from "./ChunkDecoder.ts";
import { getShadeColor } from "@game/shared";

export interface BuiltGeometry {
  positions: Float32Array;
  indices: Uint16Array | Uint32Array;
  normals: Float32Array;
  colors: Float32Array;
}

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

export function buildGreedyMesh(chunk: DecodedChunk, maskedBlocks?: Set<number>): BuiltGeometry {
  const { chunkX, chunkZ, minBlockY, step, dimXZ, dimY, voxels } = chunk;

  const strideY = dimXZ * dimXZ;
  const strideX = dimXZ;
  const cellSize = step * VOXEL_SIZE;

  const dims = new Array(dimXZ, dimY, dimXZ);
  const startWorld = new Array(
    chunkX * CHUNK_SIZE,
    minBlockY,
    chunkZ * CHUNK_SIZE
  );

  const getCell = (cx: number, cy: number, cz: number): number => {
    if (cx < 0 || cx >= dimXZ || cy < 0 || cy >= dimY || cz < 0 || cz >= dimXZ) {
      return AIR;
    }
    if (step === 1 && maskedBlocks && maskedBlocks.size > 0) {
      const packedBlock = ((cy >> 4) << 8) | ((cx >> 4) << 4) | (cz >> 4);
      if (maskedBlocks.has(packedBlock)) return AIR;
    }
    return voxels[cy * strideY + cx * strideX + cz];
  };

  const positions: number[] = new Array();
  const indices: number[] = new Array();
  const normals: number[] = new Array();
  const colors: number[] = new Array();

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;

    const x = new Array(0, 0, 0);
    const q = new Array(0, 0, 0);
    q[d] = 1;

    const mask = new Int16Array(dims[u] * dims[v]);

    for (x[d] = -1; x[d] < dims[d];) {
      let n = 0;
      for (x[v] = 0; x[v] < dims[v]; x[v]++) {
        for (x[u] = 0; x[u] < dims[u]; x[u]++) {
          const a = x[d] >= 0 ? getCell(x[0], x[1], x[2]) : AIR;
          const b = x[d] < dims[d] - 1 ? getCell(x[0] + q[0], x[1] + q[1], x[2] + q[2]) : AIR;

          if ((a !== AIR) === (b !== AIR)) {
            mask[n++] = 0;
          } else if (a !== AIR) {
            const tone = getToneIndex(
              chunkX * 16 + x[0],
              minBlockY * 16 + x[1],
              chunkZ * 16 + x[2]
            );
            mask[n++] = (a << 4) | tone;
          } else {
            const tone = getToneIndex(
              chunkX * 16 + x[0] + q[0],
              minBlockY * 16 + x[1] + q[1],
              chunkZ * 16 + x[2] + q[2]
            );
            mask[n++] = -((b << 4) | tone);
          }

        }
      }

      x[d]++;
      n = 0;

      for (let j = 0; j < dims[v]; j++) {
        for (let i = 0; i < dims[u];) {
          const c = mask[n];
          if (c !== 0) {
            let w = 1;
            while (i + w < dims[u] && mask[n + w] === c) {
              w++;
            }

            let h = 1;
            let done = false;
            while (j + h < dims[v]) {
              for (let k = 0; k < w; k++) {
                if (mask[n + k + h * dims[u]] !== c) {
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

            const isPositive = c > 0;
            const shade = d === 1 ? (isPositive ? 1.04 : 0.55) : (d === 0 ? 0.84 : 0.92);
            const absVal = Math.abs(c);
            const mat = absVal >> 4;
            const toneIdx = absVal & 15;
            const col = getShadeColor(mat, shade, toneIdx);

            const p0 = new Array(
              startWorld[0] + x[0] * cellSize,
              startWorld[1] + x[1] * cellSize,
              startWorld[2] + x[2] * cellSize
            );
            const p1 = new Array(
              startWorld[0] + (x[0] + du[0]) * cellSize,
              startWorld[1] + (x[1] + du[1]) * cellSize,
              startWorld[2] + (x[2] + du[2]) * cellSize
            );
            const p2 = new Array(
              startWorld[0] + (x[0] + du[0] + dv[0]) * cellSize,
              startWorld[1] + (x[1] + du[1] + dv[1]) * cellSize,
              startWorld[2] + (x[2] + du[2] + dv[2]) * cellSize
            );
            const p3 = new Array(
              startWorld[0] + (x[0] + dv[0]) * cellSize,
              startWorld[1] + (x[1] + dv[1]) * cellSize,
              startWorld[2] + (x[2] + dv[2]) * cellSize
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
                mask[n + k + l * dims[u]] = 0;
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
    indices: indices.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors)
  };
}
export function buildSingleBlockMesh(
  chunkX: number,
  chunkZ: number,
  minBlockY: number,
  dimY: number,
  voxels: Uint8Array,
  bx: number, // 0..15 внутри чанка
  by: number, // 0..(heightBlocks - 1) относительно minBlockY
  bz: number  // 0..15 внутри чанка
): BuiltGeometry {
  const dimXZ = CHUNK_SIZE * VOXELS_PER_BLOCK; // 256
  const strideY = dimXZ * dimXZ;
  const strideX = dimXZ;
  const cellSize = VOXEL_SIZE;

  const startVX = bx * VOXELS_PER_BLOCK;
  const startVY = by * VOXELS_PER_BLOCK;
  const startVZ = bz * VOXELS_PER_BLOCK;

  // Читаем из общего массива чанка, чтобы знать о соседних вокселях на границе 0 и 15
  const getCell = (lx: number, ly: number, lz: number): number => {
    const gx = startVX + lx;
    const gy = startVY + ly;
    const gz = startVZ + lz;
    if (gx < 0 || gx >= dimXZ || gy < 0 || gy >= dimY || gz < 0 || gz >= dimXZ) return AIR;
    return voxels[gy * strideY + gx * strideX + gz];
  };

  const startWorld = new Array(
    chunkX * CHUNK_SIZE + bx,
    minBlockY + by,
    chunkZ * CHUNK_SIZE + bz
  );

  const positions: number[] = new Array();
  const indices: number[] = new Array();
  const normals: number[] = new Array();
  const colors: number[] = new Array();

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;

    const x = new Array(0, 0, 0);
    const q = new Array(0, 0, 0);
    q[d] = 1;

    const mask = new Int16Array(VOXELS_PER_BLOCK * VOXELS_PER_BLOCK);

    for (x[d] = -1; x[d] < VOXELS_PER_BLOCK;) {
      let n = 0;
      for (x[v] = 0; x[v] < VOXELS_PER_BLOCK; x[v]++) {
        for (x[u] = 0; x[u] < VOXELS_PER_BLOCK; x[u]++) {
          const a = getCell(x[0], x[1], x[2]);
          const b = getCell(x[0] + q[0], x[1] + q[1], x[2] + q[2]);

          const aInBlock = x[d] >= 0;
          const bInBlock = x[d] < VOXELS_PER_BLOCK - 1;

          if ((a !== AIR) === (b !== AIR)) {
            mask[n++] = 0;
          } else if (a !== AIR && aInBlock) {
            mask[n++] = a;
          } else if (b !== AIR && bInBlock) {
            mask[n++] = -b;
          } else {
            mask[n++] = 0;
          }
        }
      }

      x[d]++;
      n = 0;

      for (let j = 0; j < VOXELS_PER_BLOCK; j++) {
        for (let i = 0; i < VOXELS_PER_BLOCK;) {
          const c = mask[n];
          if (c !== 0) {
            let w = 1;
            while (i + w < VOXELS_PER_BLOCK && mask[n + w] === c) w++;

            let h = 1;
            let done = false;
            while (j + h < VOXELS_PER_BLOCK) {
              for (let k = 0; k < w; k++) {
                if (mask[n + k + h * VOXELS_PER_BLOCK] !== c) {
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
              startWorld[0] + x[0] * cellSize,
              startWorld[1] + x[1] * cellSize,
              startWorld[2] + x[2] * cellSize
            );
            const p1 = new Array(
              startWorld[0] + (x[0] + du[0]) * cellSize,
              startWorld[1] + (x[1] + du[1]) * cellSize,
              startWorld[2] + (x[2] + du[2]) * cellSize
            );
            const p2 = new Array(
              startWorld[0] + (x[0] + du[0] + dv[0]) * cellSize,
              startWorld[1] + (x[1] + du[1] + dv[1]) * cellSize,
              startWorld[2] + (x[2] + du[2] + dv[2]) * cellSize
            );
            const p3 = new Array(
              startWorld[0] + (x[0] + dv[0]) * cellSize,
              startWorld[1] + (x[1] + dv[1]) * cellSize,
              startWorld[2] + (x[2] + dv[2]) * cellSize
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
                mask[n + k + l * VOXELS_PER_BLOCK] = 0;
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