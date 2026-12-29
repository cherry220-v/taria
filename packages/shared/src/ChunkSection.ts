import { CHUNK_SIZE, VOXELS_PER_BLOCK, AIR } from "./index.ts";
import { VoxelGroup, type VoxelGroupKind } from "./VoxelGroup.ts";

export const SECTION_BLOCKS = 16; // 16x16x16 блоков в секции (256x256x256 микро-вокселей)
export const BLOCKS_PER_SECTION = SECTION_BLOCKS * SECTION_BLOCKS * SECTION_BLOCKS; // 4096

export class ChunkSection {
  private blocks: Array<VoxelGroup | null> | null = null;
  public uniformKind: VoxelGroupKind;
  public uniformMaterial: number;
  public dirty = false;

  constructor(
    public readonly chunkX: number,
    public readonly sectionY: number,
    public readonly chunkZ: number,
    uniformKind: VoxelGroupKind = "air",
    uniformMaterial: number = AIR
  ) {
    this.uniformKind = uniformKind;
    this.uniformMaterial = uniformMaterial;
  }

  public get isUniform(): boolean {
    return this.blocks === null;
  }

  private blockIndex(bx: number, by: number, bz: number): number {
    return (by * SECTION_BLOCKS + bx) * SECTION_BLOCKS + bz;
  }

  public split(): void {
    if (this.blocks !== null) return;

    this.blocks = new Array<VoxelGroup | null>(BLOCKS_PER_SECTION);
    const baseVX = this.chunkX * CHUNK_SIZE * VOXELS_PER_BLOCK;
    const baseVY = this.sectionY * SECTION_BLOCKS * VOXELS_PER_BLOCK;
    const baseVZ = this.chunkZ * CHUNK_SIZE * VOXELS_PER_BLOCK;

    for (let by = 0; by < SECTION_BLOCKS; by++) {
      for (let bx = 0; bx < SECTION_BLOCKS; bx++) {
        for (let bz = 0; bz < SECTION_BLOCKS; bz++) {
          const idx = this.blockIndex(bx, by, bz);

          if (this.uniformKind === "air" || this.uniformMaterial === AIR) {
            this.blocks[idx] = null;
          } else {
            const id = `${this.chunkX}:${this.sectionY}:${this.chunkZ}:${bx}:${by}:${bz}`;
            this.blocks[idx] = new VoxelGroup(
              id,
              baseVX + bx * VOXELS_PER_BLOCK,
              baseVY + by * VOXELS_PER_BLOCK,
              baseVZ + bz * VOXELS_PER_BLOCK,
              VOXELS_PER_BLOCK,
              VOXELS_PER_BLOCK,
              VOXELS_PER_BLOCK,
              this.uniformKind,
              this.uniformMaterial
            );
          }
        }
      }
    }
  }

  /** Читает микро-воксель внутри секции (lx, ly, lz в диапазоне 0..255) */
  public getVoxel(lx: number, ly: number, lz: number): number {
    if (this.blocks === null) {
      return this.uniformKind === "air" ? AIR : this.uniformMaterial;
    }

    const bx = lx >> 4;
    const by = ly >> 4;
    const bz = lz >> 4;
    const group = this.blocks[this.blockIndex(bx, by, bz)];

    if (!group) return AIR;
    return group.getVoxel(lx & 15, ly & 15, lz & 15);
  }

  /**
   * Записывает микро-воксель в секцию (lx, ly, lz в диапазоне 0..255).
   * Автоматически вызывает split() для мега-группы и Copy-on-Write для целевого блока.
   */
  public setVoxel(lx: number, ly: number, lz: number, newMaterial: number): boolean {
    if (this.blocks === null) {
      const currentMat = this.uniformKind === "air" ? AIR : this.uniformMaterial;
      if (currentMat === newMaterial) return false;

      this.split();
    }

    const bx = lx >> 4;
    const by = ly >> 4;
    const bz = lz >> 4;
    const bIdx = this.blockIndex(bx, by, bz);
    let group = this.blocks![bIdx];

    if (!group && newMaterial === AIR) {
      return false;
    }

    if (!group) {
      const baseVX = (this.chunkX * CHUNK_SIZE + bx) * VOXELS_PER_BLOCK;
      const baseVY = (this.sectionY * SECTION_BLOCKS + by) * VOXELS_PER_BLOCK;
      const baseVZ = (this.chunkZ * CHUNK_SIZE + bz) * VOXELS_PER_BLOCK;
      const id = `${this.chunkX}:${this.sectionY}:${this.chunkZ}:${bx}:${by}:${bz}`;

      group = new VoxelGroup(
        id,
        baseVX,
        baseVY,
        baseVZ,
        VOXELS_PER_BLOCK,
        VOXELS_PER_BLOCK,
        VOXELS_PER_BLOCK,
        "air",
        AIR
      );
      this.blocks![bIdx] = group;
    }

    const changed = group.setVoxel(lx & 15, ly & 15, lz & 15, newMaterial);
    if (changed) {
      this.dirty = true;
      if (newMaterial === AIR && this.isGroupEmpty(group)) {
        this.blocks![bIdx] = null;
      }
    }

    return changed;
  }

  public tryMergeIfEmpty(): boolean {
    if (this.blocks === null) return true;

    for (let i = 0; i < BLOCKS_PER_SECTION; i++) {
      if (this.blocks[i] !== null) return false;
    }

    this.blocks = null;
    this.uniformKind = "air";
    this.uniformMaterial = AIR;
    return true;
  }

  private isGroupEmpty(group: VoxelGroup): boolean {
    if (group.kind === "air" || (!group.voxels && group.uniformMaterial === AIR)) return true;
    if (!group.voxels) return false;

    for (let i = 0; i < group.voxels.length; i++) {
      if (group.voxels[i] !== AIR) return false;
    }
    return true;
  }
}
