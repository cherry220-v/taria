import { VoxelGroup, type VoxelGroupKind } from "./VoxelGroup.ts";
import { AIR } from "./index.ts";

export interface InteractionContext {
  playerId: string;
  heldItemId?: string;
  hitLocalVX: number;
  hitLocalVY: number;
  hitLocalVZ: number;
}

export interface InteractionResult {
  handled: boolean;
  message?: string;
  consumedItem?: boolean;
}

export class VoxelObject extends VoxelGroup {
  public readonly objectType: string;
  public state: Record<string, unknown> = {};

  constructor(
    id: string,
    objectType: string,
    originVX: number,
    originVY: number,
    originVZ: number,
    sizeX: number,
    sizeY: number,
    sizeZ: number,
    kind: VoxelGroupKind = "block",
    uniformMaterial: number = AIR
  ) {
    super(id, originVX, originVY, originVZ, sizeX, sizeY, sizeZ, kind, uniformMaterial);
    this.objectType = objectType;
  }

  public onInteract(_ctx: InteractionContext): InteractionResult {
    return { handled: false };
  }

  public onUse(_ctx: InteractionContext): InteractionResult {
    return { handled: false };
  }

  public onSpecialUse(_ctx: InteractionContext): InteractionResult {
    return { handled: false };
  }

  public onVoxelHit(
    lx: number,
    ly: number,
    lz: number,
    _damage: number,
    _toolType?: string
  ): { broken: boolean; droppedItemId?: string } {
    const changed = this.setVoxel(lx, ly, lz, AIR);
    return { broken: changed };
  }

  public onVoxelPlace(lx: number, ly: number, lz: number, materialId: number): boolean {
    return this.setVoxel(lx, ly, lz, materialId);
  }

  public onTick(_dtSeconds: number): void {
  }
}
