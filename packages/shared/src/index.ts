export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT_BLOCKS = 64; // Высота мира в блоках
export const VOXELS_PER_BLOCK = 16;
export const VOXEL_SIZE = 1 / VOXELS_PER_BLOCK;

export const AIR = 0;
export const GRASS = 1;
export const DIRT = 2;
export const STONE = 3;
export const SAND = 4;
export const SNOW = 5;
export const WATER = 6;

export * from "./VoxelGroup.ts";
export * from "./VoxelObject.ts";
export * from "./ChunkSection.ts";
export * from "./StructureArchive.ts"
export * from "./VoxelPalette.ts"

export interface ChunkRequest {
  x: number;
  z: number;
  detailed: boolean;
}

export interface ChunkBatchRequest {
  generation: number;
  chunks: ChunkRequest[];
  renderDistance?: number;
}

export interface VoxelEditRequest {
  vx: number;
  vy: number;
  vz: number;
  material: number; // AIR (0) для разрушения или ID блока (например, STONE = 3) для установки
}

export interface VoxelDeltaPacket {
  chunkX: number;
  chunkZ: number;
  version: number;
  edits: VoxelEditRequest[];
}