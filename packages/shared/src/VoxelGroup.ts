import { AIR } from "./index.ts";

export type VoxelGroupKind = "air" | "block" | "structure";

export interface StructureRef {
  archiveId: string;
  variantIndex: number;
  overrides: Map<number, number>;
}

export class VoxelGroup {
  public kind: VoxelGroupKind;
  public uniformMaterial: number;
  public voxels: Uint8Array | null = null;
  public structureRef?: StructureRef;
  public dirty = false;

  constructor(
    public readonly id: string,
    public originVX: number,
    public originVY: number,
    public originVZ: number,
    public readonly sizeX: number,
    public readonly sizeY: number,
    public readonly sizeZ: number,
    kind: VoxelGroupKind = "air",
    uniformMaterial: number = AIR
  ) {
    this.kind = kind;
    this.uniformMaterial = uniformMaterial;
  }

  protected localIndex(lx: number, ly: number, lz: number): number {
    return (ly * this.sizeX + lx) * this.sizeZ + lz;
  }

  public getVoxel(lx: number, ly: number, lz: number): number {
    if (lx < 0 || lx >= this.sizeX || ly < 0 || ly >= this.sizeY || lz < 0 || lz >= this.sizeZ) {
      return AIR;
    }
    if (this.kind === "air") return AIR;

    if (this.kind === "structure" && this.structureRef) {
      const idx = this.localIndex(lx, ly, lz);
      const overridden = this.structureRef.overrides.get(idx);
      if (overridden !== undefined) return overridden;
      return this.uniformMaterial;
    }

    if (!this.voxels) return this.uniformMaterial;
    return this.voxels[this.localIndex(lx, ly, lz)];
  }

  public setVoxel(lx: number, ly: number, lz: number, newMaterial: number): boolean {
    if (lx < 0 || lx >= this.sizeX || ly < 0 || ly >= this.sizeY || lz < 0 || lz >= this.sizeZ) {
      return false;
    }

    const idx = this.localIndex(lx, ly, lz);

    if (this.kind === "structure" && this.structureRef) {
      this.structureRef.overrides.set(idx, newMaterial);
      this.dirty = true;
      return true;
    }

    if (!this.voxels && this.uniformMaterial === newMaterial) {
      return false;
    }

    if (!this.voxels) {
      this.voxels = new Uint8Array(this.sizeX * this.sizeY * this.sizeZ);
      if (this.uniformMaterial !== AIR) {
        this.voxels.fill(this.uniformMaterial);
      }
      this.kind = "block";
    }

    if (this.voxels[idx] === newMaterial) return false;

    this.voxels[idx] = newMaterial;
    this.dirty = true;
    return true;
  }
}
