import { CHUNK_SIZE, VOXELS_PER_BLOCK, VOXEL_SIZE, AIR } from "@game/shared";

export interface DecodedChunk {
  chunkX: number;
  chunkZ: number;
  minBlockY: number;
  step: number;
  dimXZ: number;
  dimY: number;
  voxels: Uint8Array;
  maxHeight: number;
}

export async function decodeChunkPacket(packetBuffer: ArrayBuffer): Promise<DecodedChunk> {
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
  const maxHeight = minBlockY + maxSolidLocalCellY * cellSize;

  return { chunkX, chunkZ, minBlockY, step, dimXZ, dimY, voxels, maxHeight };
}
