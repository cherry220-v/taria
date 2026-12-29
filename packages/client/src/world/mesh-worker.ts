
import { CHUNK_SIZE, VOXELS_PER_BLOCK, AIR } from "@game/shared";
import { decodeChunkPacket } from "./mesher/ChunkDecoder.ts";
import { buildGreedyMesh } from "./mesher/GreedyMesher.ts";

export interface DecodedBlockGroupPayload {
  bx: number;
  worldBlockY: number;
  bz: number;
  uniformMaterial: number;
  voxels: Uint8Array | null;
}

self.onmessage = async (e: MessageEvent) => {
  const {
    packetBuffer,
    detailed,
    requestKey,
    maskedBlocks = [],
    meshOnly = false,
    maskRevision = 0
  } = e.data as {
    packetBuffer: ArrayBuffer;
    detailed: boolean;
    requestKey: string;
    maskedBlocks?: number[];
    meshOnly?: boolean;
    maskRevision?: number;
  };

  const decoded = await decodeChunkPacket(packetBuffer);

  // Один общий меш на весь чанк.
  // maskedBlocks содержит блоки, которые временно рисуются отдельно.
  const geometry = buildGreedyMesh(
    decoded,
    new Set<number>(maskedBlocks)
  );

  const transferList: Transferable[] = [
    geometry.positions.buffer,
    geometry.indices.buffer,
    geometry.normals.buffer,
    geometry.colors.buffer
  ];

  let blockGroups: DecodedBlockGroupPayload[] | null = null;

  // Для meshOnly нужны только обновлённая геометрия и метаданные.
  if (detailed && !meshOnly) {
    const dimXZ = decoded.dimXZ;
    const strideY = dimXZ * dimXZ;
    const blockSize = VOXELS_PER_BLOCK;
    const heightBlocks = decoded.dimY / blockSize;

    blockGroups = [];

    for (let by = 0; by < heightBlocks; by++) {
      for (let bx = 0; bx < CHUNK_SIZE; bx++) {
        for (let bz = 0; bz < CHUNK_SIZE; bz++) {
          const startVX = bx * blockSize;
          const startVY = by * blockSize;
          const startVZ = bz * blockSize;

          const firstMat =
            decoded.voxels[
              startVY * strideY +
              startVX * dimXZ +
              startVZ
            ];

          let uniform = true;

          for (let ly = 0; ly < blockSize && uniform; ly++) {
            for (let lx = 0; lx < blockSize && uniform; lx++) {
              const offset =
                (startVY + ly) * strideY +
                (startVX + lx) * dimXZ +
                startVZ;

              for (let lz = 0; lz < blockSize; lz++) {
                if (decoded.voxels[offset + lz] !== firstMat) {
                  uniform = false;
                  break;
                }
              }
            }
          }

          if (uniform && firstMat === AIR) continue;

          let voxels: Uint8Array | null = null;

          // Однородные группы хранят только материал.
          // Смешанные группы получают компактный массив 16³.
          if (!uniform) {
            voxels = new Uint8Array(
              blockSize * blockSize * blockSize
            );

            for (let ly = 0; ly < blockSize; ly++) {
              for (let lx = 0; lx < blockSize; lx++) {
                const src =
                  (startVY + ly) * strideY +
                  (startVX + lx) * dimXZ +
                  startVZ;

                const dst = (ly * blockSize + lx) * blockSize;

                voxels.set(
                  decoded.voxels.subarray(src, src + blockSize),
                  dst
                );
              }
            }

            transferList.push(voxels.buffer);
          }

          blockGroups.push({
            bx,
            worldBlockY: decoded.minBlockY + by,
            bz,
            uniformMaterial: uniform ? firstMat : AIR,
            voxels
          });
        }
      }
    }
  }

  self.postMessage(
    {
      requestKey,
      detailed,
      meshOnly,
      maskRevision,
      chunkX: decoded.chunkX,
      chunkZ: decoded.chunkZ,
      minBlockY: decoded.minBlockY,
      maxHeight: decoded.maxHeight,
      lodGeometry: geometry,
      blockGroups
    },
    transferList
  );
};
