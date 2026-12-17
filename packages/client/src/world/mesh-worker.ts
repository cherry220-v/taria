import { decodeChunkPacket } from "./mesher/ChunkDecoder.ts";
import { buildGreedyMesh } from "./mesher/GreedyMesher.ts";

self.onmessage = async (e: MessageEvent) => {
  const { packetBuffer, detailed, requestKey } = e.data as {
    packetBuffer: ArrayBuffer;
    detailed: boolean;
    requestKey: string;
  };

  const decoded = await decodeChunkPacket(packetBuffer);
  const geometry = buildGreedyMesh(decoded);
  const collisionVoxels = detailed ? decoded.voxels : null;
  const transferList = new Array(
    geometry.positions.buffer,
    geometry.indices.buffer,
    geometry.normals.buffer,
    geometry.colors.buffer
  );
  if (collisionVoxels) transferList.push(collisionVoxels.buffer);

  (self as unknown as Worker).postMessage(
    {
      requestKey,
      detailed,
      chunkX: decoded.chunkX,
      chunkZ: decoded.chunkZ,
      minBlockY: decoded.minBlockY,
      dimY: decoded.dimY,
      maxHeight: decoded.maxHeight,
      voxels: collisionVoxels,
      ...geometry
    },
    transferList
  );
};
