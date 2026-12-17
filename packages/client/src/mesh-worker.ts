import {
  CHUNK_SIZE,
  VOXELS_PER_BLOCK,
  VOXEL_SIZE,
  AIR,
  GRASS,
  DIRT,
  STONE,
  SAND,
  SNOW,
  WATER
} from "@game/shared";

const COLORS: Record<number, number[]> = {
  [GRASS]: new Array(0.32, 0.58, 0.22),
  [DIRT]: new Array(0.50, 0.36, 0.22),
  [STONE]: new Array(0.52, 0.53, 0.56),
  [SAND]: new Array(0.84, 0.78, 0.54),
  [SNOW]: new Array(0.94, 0.96, 0.99),
  [WATER]: new Array(0.16, 0.45, 0.78)
};

function getShadeColor(mat: number, dirFactor: number): number[] {
  const base = COLORS[mat] || COLORS[STONE];
  return new Array(
    Math.min(1, base[0] * dirFactor),
    Math.min(1, base[1] * dirFactor),
    Math.min(1, base[2] * dirFactor)
  );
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

self.onmessage = async (e: MessageEvent) => {
  const { packetBuffer, detailed, requestKey } = e.data as {
    packetBuffer: ArrayBuffer;
    detailed: boolean;
    requestKey: string;
  };

  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  writer.write(new Uint8Array(packetBuffer));
  writer.close();

  const rawBuffer = await new Response(ds.readable).arrayBuffer();

  // Читаем 20 байт заголовка из WorldGen.ts
  const header = new Int32Array(rawBuffer, 0, 5);
  const chunkX = header[0];
  const chunkZ = header[1];
  const minBlockY = header[2];
  const maxBlockY = header[3];
  const step = header[4]; // 1 для detailed, 4 для LOD

  const payload = new Uint8Array(rawBuffer, 20);

  const subPerBlock = VOXELS_PER_BLOCK / step;
  const dimXZ = CHUNK_SIZE * subPerBlock;
  const heightBlocks = maxBlockY - minBlockY + 1;
  const dimY = heightBlocks * subPerBlock;

  const voxels = new Uint8Array(dimXZ * dimY * dimXZ);
  const strideY = dimXZ * dimXZ;
  const strideX = dimXZ;

  let readOffset = 0;
  let maxSolidLocalCellY = 0;

  for (let by = 0; by < heightBlocks; by++) {
    for (let bx = 0; bx < CHUNK_SIZE; bx++) {
      for (let bz = 0; bz < CHUNK_SIZE; bz++) {
        const flag = payload[readOffset++];

        if (flag === 0) {
          const mat = payload[readOffset++];
          if (mat !== AIR) {
            const topY = (by + 1) * subPerBlock;
            if (topY > maxSolidLocalCellY) maxSolidLocalCellY = topY;

            for (let vyL = 0; vyL < subPerBlock; vyL++) {
              const ly = by * subPerBlock + vyL;
              for (let vxL = 0; vxL < subPerBlock; vxL++) {
                const lx = bx * subPerBlock + vxL;
                const rowStart = ly * strideY + lx * strideX + bz * subPerBlock;
                voxels.fill(mat, rowStart, rowStart + subPerBlock);
              }
            }
          }
        } else {
          // Распаковка RLE-серий смешанного блока
          const runCount = payload[readOffset] | (payload[readOffset + 1] << 8);
          readOffset += 2;

          let vyL = 0;
          let vxL = 0;
          let vzL = 0;

          for (let r = 0; r < runCount; r++) {
            const runLen = payload[readOffset] | (payload[readOffset + 1] << 8);
            const mat = payload[readOffset + 2];
            readOffset += 3;

            for (let k = 0; k < runLen; k++) {
              if (mat !== AIR) {
                const ly = by * subPerBlock + vyL;
                const lx = bx * subPerBlock + vxL;
                const lz = bz * subPerBlock + vzL;
                voxels[ly * strideY + lx * strideX + lz] = mat;
                if (ly + 1 > maxSolidLocalCellY) maxSolidLocalCellY = ly + 1;
              }

              vzL++;
              if (vzL === subPerBlock) {
                vzL = 0;
                vxL++;
                if (vxL === subPerBlock) {
                  vxL = 0;
                  vyL++;
                }
              }
            }
          }
        }
      }
    }
  }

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

    for (x[d] = -1; x[d] < dims[d]; ) {
      let n = 0;
      for (x[v] = 0; x[v] < dims[v]; x[v]++) {
        for (x[u] = 0; x[u] < dims[u]; x[u]++) {
          const a = x[d] >= 0 ? getCell(x[0], x[1], x[2]) : AIR;
          const b = x[d] < dims[d] - 1 ? getCell(x[0] + q[0], x[1] + q[1], x[2] + q[2]) : AIR;

          if ((a !== AIR) === (b !== AIR)) {
            mask[n++] = 0;
          } else if (a !== AIR) {
            mask[n++] = a;
          } else {
            mask[n++] = -b;
          }
        }
      }

      x[d]++;
      n = 0;

      for (let j = 0; j < dims[v]; j++) {
        for (let i = 0; i < dims[u]; ) {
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

  const posArr = new Float32Array(positions);
  const idxArr = indices.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  const normArr = new Float32Array(normals);
  const colArr = new Float32Array(colors);
  const maxHeight = minBlockY + maxSolidLocalCellY * cellSize;

  (self as unknown as Worker).postMessage(
    { requestKey, detailed, chunkX, chunkZ, maxHeight, positions: posArr, indices: idxArr, normals: normArr, colors: colArr },
    new Array(posArr.buffer, idxArr.buffer, normArr.buffer, colArr.buffer)
  );
};
