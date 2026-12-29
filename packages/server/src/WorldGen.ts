import {
  CHUNK_SIZE,
  CHUNK_HEIGHT_BLOCKS,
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

const WATER_LEVEL_VY = 24 * VOXELS_PER_BLOCK;

function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x | 0, 0x1f1f1f1f)
    ^ Math.imul(y | 0, 0x5f356495)
    ^ Math.imul(z | 0, 0x6c8e9cf5);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967295;
}

function smooth01(t: number): number {
  return t * t * (3 - 2 * t);
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = smooth01(x - ix), fy = smooth01(y - iy), fz = smooth01(z - iz);
  const a = hash3(ix, iy, iz), b = hash3(ix + 1, iy, iz);
  const c = hash3(ix, iy + 1, iz), d = hash3(ix + 1, iy + 1, iz);
  const e = hash3(ix, iy, iz + 1), f = hash3(ix + 1, iy, iz + 1);
  const g = hash3(ix, iy + 1, iz + 1), h = hash3(ix + 1, iy + 1, iz + 1);
  const x00 = a + (b - a) * fx, x10 = c + (d - c) * fx;
  const x01 = e + (f - e) * fx, x11 = g + (h - g) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function ridgedNoise(x: number, y: number, z: number): number {
  const n = noise3(x, y, z);
  const ridge = 1.0 - Math.abs(n * 2.0 - 1.0);
  return ridge * ridge;
}

const worldEdits = new Map<string, Map<number, number>>();

function packLocalKey(lx: number, vy: number, lz: number): number {
  return (vy << 16) | (lx << 8) | lz;
}

export function applyServerVoxelEdit(vx: number, vy: number, vz: number, material: number) {
  const dimXZ = CHUNK_SIZE * VOXELS_PER_BLOCK;
  const cx = Math.floor(vx / dimXZ);
  const cz = Math.floor(vz / dimXZ);
  const lx = ((vx % dimXZ) + dimXZ) % dimXZ;
  const lz = ((vz % dimXZ) + dimXZ) % dimXZ;

  const chunkKey = `${cx},${cz}`;
  let map = worldEdits.get(chunkKey);
  if (!map) {
    map = new Map();
    worldEdits.set(chunkKey, map);
  }
  map.set(packLocalKey(lx, vy, lz), material);
}

export function isWorldVoxelSolid(vx: number, vy: number, vz: number, seed: number): boolean {
  if (vy < 0) return true;
  if (vy >= CHUNK_HEIGHT_BLOCKS * VOXELS_PER_BLOCK) return false;

  const dimXZ = CHUNK_SIZE * VOXELS_PER_BLOCK;
  const cx = Math.floor(vx / dimXZ);
  const cz = Math.floor(vz / dimXZ);
  const edits = worldEdits.get(`${cx},${cz}`);

  if (edits) {
    const lx = ((vx % dimXZ) + dimXZ) % dimXZ;
    const lz = ((vz % dimXZ) + dimXZ) % dimXZ;
    const overridden = edits.get(packLocalKey(lx, vy, lz));
    if (overridden !== undefined) {
      return overridden !== AIR && overridden !== WATER;
    }
  }

  const surfVY = surfaceVoxelY(vx * VOXEL_SIZE, vz * VOXEL_SIZE, seed);
  return vy < surfVY;
}

function surfaceVoxelY(wx: number, wz: number, seed: number): number {
  const ox = (seed % 10000) * 13.7;
  const oz = (seed % 10000) * 29.3;

  const baseX = wx + ox;
  const baseZ = wz + oz;

  const warpX = (noise3(baseX * 0.012, 1.3, baseZ * 0.012) - 0.5) * 18.0;
  const warpZ = (noise3(baseX * 0.012, 5.7, baseZ * 0.012) - 0.5) * 18.0;
  const sx = baseX + warpX;
  const sz = baseZ + warpZ;

  const contNoise = noise3(sx * 0.006, 2.1, sz * 0.006);
  const continental = (contNoise - 0.45) * 14.0;
  const inlandMask = smoothstep(0.38, 0.65, contNoise);

  const ridgeMain = ridgedNoise(sx * 0.015, 8.2, sz * 0.015);
  const ridgeDetail = ridgedNoise(sx * 0.038, 12.4, sz * 0.038);
  const mountains = (ridgeMain * 0.75 + ridgeDetail * ridgeMain * 0.4) * 26.0 * inlandMask;

  const hills = (noise3(sx * 0.035, 11.3, sz * 0.035) - 0.5) * 6.0;
  const microDetail = (noise3(sx * 0.14, 14.7, sz * 0.14) - 0.5) * 1.2;

  const heightBlocks = Math.max(4, Math.min(CHUNK_HEIGHT_BLOCKS - 2, 28 + continental + mountains + hills + microDetail));
  return Math.round(heightBlocks * VOXELS_PER_BLOCK);

}

/**
 * Генерирует и сжимает чанк:
 * - detailed = true: полная сетка 16x16x16 на блок + RLE смешанных блоков (~40-60 КБ после deflate)
 * - detailed = false: грубый LOD 4x4x4 на блок + RLE (~2-4 КБ после deflate)
 */
export function generatePackedChunk(chunkX: number, chunkZ: number, seed: number, detailed: boolean): Uint8Array {
  const step = detailed ? 1 : 4;
  const subPerBlock = VOXELS_PER_BLOCK / step; // 16 для detailed, 4 для LOD
  const voxelsInBlock = subPerBlock * subPerBlock * subPerBlock;

  const chunkCellsXZ = CHUNK_SIZE * subPerBlock;
  const startVX = chunkX * CHUNK_SIZE * VOXELS_PER_BLOCK;
  const startVZ = chunkZ * CHUNK_SIZE * VOXELS_PER_BLOCK;

  const gridDim = chunkCellsXZ + 2;
  const surfMap = new Int32Array(gridDim * gridDim);
  const slopeMap = new Uint8Array(chunkCellsXZ * chunkCellsXZ);

  let minVY = Infinity;
  let maxVY = -Infinity;

  for (let gx = 0; gx < gridDim; gx++) {
    for (let gz = 0; gz < gridDim; gz++) {
      const vx = startVX + (gx - 1) * step;
      const vz = startVZ + (gz - 1) * step;

      let sy: number;
      if (detailed) {
        sy = surfaceVoxelY(vx * VOXEL_SIZE, vz * VOXEL_SIZE, seed);
      } else {
        const half = (step - 1) * VOXEL_SIZE;
        const wx = vx * VOXEL_SIZE;
        const wz = vz * VOXEL_SIZE;
        const h00 = surfaceVoxelY(wx, wz, seed);
        const h10 = surfaceVoxelY(wx + half, wz, seed);
        const h01 = surfaceVoxelY(wx, wz + half, seed);
        const h11 = surfaceVoxelY(wx + half, wz + half, seed);
        sy = surfaceVoxelY(wx, wz, seed);
      }

      surfMap[gx * gridDim + gz] = sy;

      if (gx >= 1 && gx < gridDim - 1 && gz >= 1 && gz < gridDim - 1) {
        if (sy < minVY) minVY = sy;
        if (sy > maxVY) maxVY = sy;
      }
    }
  }


  const getSurf = (lx: number, lz: number) => surfMap[(lx + 1) * gridDim + (lz + 1)];

  for (let lx = 0; lx < chunkCellsXZ; lx++) {
    for (let lz = 0; lz < chunkCellsXZ; lz++) {
      const sC = getSurf(lx, lz);
      const slope = Math.max(
        Math.abs(sC - getSurf(lx - 1, lz)),
        Math.abs(sC - getSurf(lx + 1, lz)),
        Math.abs(sC - getSurf(lx, lz - 1)),
        Math.abs(sC - getSurf(lx, lz + 1))
      ) / step;
      slopeMap[lx * chunkCellsXZ + lz] = slope;
    }
  }
  const edits = worldEdits.get(`${chunkX},${chunkZ}`);
  if (edits) {
    for (const packedKey of edits.keys()) {
      const vy = packedKey >>> 16;
      if (vy < minVY) minVY = vy;
      if (vy > maxVY) maxVY = vy;
    }
  }
  const topLimitVY = Math.max(maxVY, WATER_LEVEL_VY);
  const minBlockY = Math.max(0, Math.floor((minVY - 8) / VOXELS_PER_BLOCK));
  const maxBlockY = Math.min(CHUNK_HEIGHT_BLOCKS - 1, Math.floor((topLimitVY + VOXELS_PER_BLOCK) / VOXELS_PER_BLOCK));

  const heightBlocks = maxBlockY - minBlockY + 1;
  // Буфер растёт по фактическому объёму RLE. Предварительное выделение
  // worst-case для всего чанка раздувало RAM на ровном месте.
  let rawOut = new Uint8Array(Math.max(1024, Math.min(65536,
    20 + heightBlocks * CHUNK_SIZE * CHUNK_SIZE * 8)));
  const ensureCapacity = (required: number) => {
    if (required <= rawOut.length) return;
    let capacity = rawOut.length;
    while (capacity < required) capacity = Math.max(capacity * 2, required);
    const grown = new Uint8Array(capacity);
    grown.set(rawOut.subarray(0, writeOffset));
    rawOut = grown;
  };

  const header = new Int32Array(rawOut.buffer, 0, 5);
  header[0] = chunkX;
  header[1] = chunkZ;
  header[2] = minBlockY;
  header[3] = maxBlockY;
  header[4] = step;

  let writeOffset = 20;
  const blockVoxels = new Uint8Array(voxelsInBlock);
  const editsByBlock = new Map<string, Array<{ lx: number; vy: number; lz: number; material: number }>>();
  if (edits) {
    for (const [packedKey, material] of edits) {
      const vy = packedKey >>> 16;
      const lx = (packedKey >>> 8) & 0xff;
      const lz = packedKey & 0xff;
      const key = `${Math.floor(lx / VOXELS_PER_BLOCK)},${Math.floor(vy / VOXELS_PER_BLOCK)},${Math.floor(lz / VOXELS_PER_BLOCK)}`;
      let list = editsByBlock.get(key);
      if (!list) editsByBlock.set(key, list = []);
      list.push({ lx, vy, lz, material });
    }
  }

  for (let by = minBlockY; by <= maxBlockY; by++) {
    const blockBottomVY = by * VOXELS_PER_BLOCK;
    const blockTopVY = blockBottomVY + VOXELS_PER_BLOCK;

    for (let bx = 0; bx < CHUNK_SIZE; bx++) {
      for (let bz = 0; bz < CHUNK_SIZE; bz++) {
        let blockMinSurf = Infinity;
        let blockMaxSurf = -Infinity;

        for (let vxL = 0; vxL < subPerBlock; vxL++) {
          const lx = bx * subPerBlock + vxL;
          for (let vzL = 0; vzL < subPerBlock; vzL++) {
            const lz = bz * subPerBlock + vzL;
            const s = getSurf(lx, lz);
            if (s < blockMinSurf) blockMinSurf = s;
            if (s > blockMaxSurf) blockMaxSurf = s;
          }
        }

        // Индекс edits построен один раз: проверка блока O(1), без полного
        // прохода по всем изменениям для каждого storage-блока.
        const blockEdits = editsByBlock.get(`${bx},${by},${bz}`);
        const blockHasEdits = !!blockEdits;

        if (!blockHasEdits && blockBottomVY >= blockMaxSurf && blockBottomVY >= WATER_LEVEL_VY) {
          ensureCapacity(writeOffset + 2);
          rawOut[writeOffset++] = 0;
          rawOut[writeOffset++] = AIR;
          continue;
        }
        if (!blockHasEdits && blockTopVY < blockMinSurf - 12) {
          ensureCapacity(writeOffset + 2);
          rawOut[writeOffset++] = 0;
          rawOut[writeOffset++] = STONE;
          continue;
        }

        let firstMat = -1;
        let isUniform = true;
        let ptr = 0;

        for (let vyL = 0; vyL < subPerBlock; vyL++) {
          const vy = blockBottomVY + vyL * step;
          for (let vxL = 0; vxL < subPerBlock; vxL++) {
            const lx = bx * subPerBlock + vxL;
            for (let vzL = 0; vzL < subPerBlock; vzL++) {
              const lz = bz * subPerBlock + vzL;
              const surfVY = getSurf(lx, lz);
              const slope = slopeMap[lx * chunkCellsXZ + lz];

              let mat = STONE;
              if (vy >= surfVY) {
                mat = vy < WATER_LEVEL_VY ? WATER : AIR;
              } else {
                const depth = surfVY - vy;
                const grassThickness = 3 * step;

                if (surfVY >= 36 * VOXELS_PER_BLOCK && slope <= 4 && depth <= step) mat = SNOW;
                else if (slope >= 3) mat = STONE;
                else if (surfVY <= WATER_LEVEL_VY + 6 && depth <= 5) mat = SAND;
                else if (depth <= grassThickness) mat = GRASS;
                else if (depth <= grassThickness + 8) mat = DIRT;
              }


              blockVoxels[ptr++] = mat;
              if (firstMat === -1) firstMat = mat;
              else if (mat !== firstMat) isUniform = false;
            }
          }
        }

        // Накладываем реальные изменения на сгенерированные воксели.
        // При LOD изменение попадает в соответствующую агрегированную ячейку.
        if (blockEdits) {
          for (const edit of blockEdits) {
            const vxL = Math.floor((edit.lx - bx * VOXELS_PER_BLOCK) / step);
            const vyL = Math.floor((edit.vy - blockBottomVY) / step);
            const vzL = Math.floor((edit.lz - bz * VOXELS_PER_BLOCK) / step);
            if (vxL < 0 || vxL >= subPerBlock || vyL < 0 || vyL >= subPerBlock || vzL < 0 || vzL >= subPerBlock) continue;
            blockVoxels[(vyL * subPerBlock + vxL) * subPerBlock + vzL] = edit.material;
          }
          firstMat = blockVoxels[0];
          isUniform = true;
          for (let i = 1; i < voxelsInBlock; i++) {
            if (blockVoxels[i] !== firstMat) { isUniform = false; break; }
          }
        }

        // Резервируем место только под текущий блок, а не под worst-case
        // всего чанка. Это сохраняет защиту от переполнения без пиков RAM.
        ensureCapacity(writeOffset + 3 + voxelsInBlock * 3);
        if (isUniform) {
          rawOut[writeOffset++] = 0;
          rawOut[writeOffset++] = firstMat;
        } else {
          // RLE-упаковка смешанного блока: [флаг=1, кол-во_пар (Uint16), (длина (Uint16), материал (Uint8))...]
          rawOut[writeOffset++] = 1;
          const countPos = writeOffset;
          writeOffset += 2; // Резервируем 2 байта под количество RLE-серий

          let runCount = 0;
          let i = 0;
          while (i < voxelsInBlock) {
            const mat = blockVoxels[i];
            let runLen = 1;
            while (i + runLen < voxelsInBlock && blockVoxels[i + runLen] === mat) {
              runLen++;
            }
            rawOut[writeOffset++] = runLen & 0xff;
            rawOut[writeOffset++] = (runLen >> 8) & 0xff;
            rawOut[writeOffset++] = mat;
            runCount++;
            i += runLen;
          }

          rawOut[countPos] = runCount & 0xff;
          rawOut[countPos + 1] = (runCount >> 8) & 0xff;
        }
      }
    }
  }

  return rawOut.slice(0, writeOffset);
}
