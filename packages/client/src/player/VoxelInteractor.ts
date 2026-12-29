import {
  Scene,
  MeshBuilder,
  Mesh,
  Color3,
  StandardMaterial,
  Vector3,
  UniversalCamera
} from "@babylonjs/core";
import {
  VOXEL_SIZE,
  AIR,
  STONE,
  type VoxelEditRequest
} from "@game/shared";
import { raycastVoxels, type VoxelRaycastHit } from "./VoxelRaycaster.ts";

export class VoxelInteractor {
  private highlightBox: Mesh;
  private currentHit: VoxelRaycastHit | null = null;
  public selectedMaterial = STONE;
  public reachBlocks = 6.0;

  constructor(
    scene: Scene,
    private canvas: HTMLCanvasElement,
    private camera: UniversalCamera,
    private getPlayerBounds: () => {
      minX: number;
      maxX: number;
      minY: number;
      maxY: number;
      minZ: number;
      maxZ: number;
    },
    private onCommitEdits: (edits: VoxelEditRequest[]) => void
  ) {
    this.highlightBox = MeshBuilder.CreateBox(
      "voxel_highlight",
      { size: VOXEL_SIZE * 1.04 },
      scene
    );
    this.highlightBox.isPickable = false;

    const mat = new StandardMaterial("voxel_highlight_mat", scene);
    mat.diffuseColor = new Color3(1, 1, 1);
    mat.emissiveColor = new Color3(0.9, 0.95, 1.0);
    mat.alpha = 0.28;
    mat.backFaceCulling = false;
    this.highlightBox.material = mat;

    this.highlightBox.enableEdgesRendering();
    this.highlightBox.edgesWidth = 1.2;
    this.highlightBox.edgesColor = new Color3(0.05, 0.05, 0.05).toColor4(0.95);
    this.highlightBox.setEnabled(false);

    window.addEventListener("mousedown", (e) => this.handleMouseDown(e));
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  public update(isSolidVoxel: (vx: number, vy: number, vz: number) => boolean) {
    // Обновляем прицел всегда, когда курсор захвачен, или если мышь над канвасом
    const forward = this.camera.getDirection(Vector3.Forward());
    this.currentHit = raycastVoxels(
      this.camera.position,
      forward,
      this.reachBlocks,
      isSolidVoxel
    );

    if (this.currentHit) {
      this.highlightBox.setEnabled(true);
      this.highlightBox.position.set(
        (this.currentHit.hitVX + 0.5) * VOXEL_SIZE,
        (this.currentHit.hitVY + 0.5) * VOXEL_SIZE,
        (this.currentHit.hitVZ + 0.5) * VOXEL_SIZE
      );
    } else {
      this.highlightBox.setEnabled(false);
    }
  }

  private handleMouseDown(e: MouseEvent) {
    if (e.target !== this.canvas) return;

    if (document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
      return;
    }

    if (!this.currentHit) return;

    // ЛКМ — удалить попавший под прицел воксель.
    if (e.button === 0) {
      const { hitVX, hitVY, hitVZ } = this.currentHit;
      this.onCommitEdits([{ vx: hitVX, vy: hitVY, vz: hitVZ, material: AIR }]);
      return;
    }

    // ПКМ — установить материал в соседний воксель, только если он не пересекает игрока.
    if (e.button === 2) {
      const { placeVX, placeVY, placeVZ } = this.currentHit;
      if (placeVY < 0 || this.overlapsPlayer(placeVX, placeVY, placeVZ)) return;
      this.onCommitEdits([{
        vx: placeVX,
        vy: placeVY,
        vz: placeVZ,
        material: this.selectedMaterial
      }]);
    }
  }

  private buildBrushEdits(
    centerVX: number,
    centerVY: number,
    centerVZ: number,
    material: number,
    brushRadius: number,
    checkPlayerCollision: boolean
  ): VoxelEditRequest[] {
    const edits: VoxelEditRequest[] = new Array();

    for (let dy = -brushRadius; dy <= brushRadius; dy++) {
      for (let dx = -brushRadius; dx <= brushRadius; dx++) {
        for (let dz = -brushRadius; dz <= brushRadius; dz++) {
          const vx = centerVX + dx;
          const vy = centerVY + dy;
          const vz = centerVZ + dz;

          if (checkPlayerCollision && this.overlapsPlayer(vx, vy, vz)) continue;

          edits.push({ vx, vy, vz, material });
        }
      }
    }

    return edits;
  }


  private overlapsPlayer(vx: number, vy: number, vz: number): boolean {
    const b = this.getPlayerBounds();
    const eps = 1e-4;
    const x0 = vx * VOXEL_SIZE, x1 = (vx + 1) * VOXEL_SIZE;
    const y0 = vy * VOXEL_SIZE, y1 = (vy + 1) * VOXEL_SIZE;
    const z0 = vz * VOXEL_SIZE, z1 = (vz + 1) * VOXEL_SIZE;

    // Простое касание грани разрешено; запрещено только реальное пересечение AABB.
    return (
      x1 > b.minX + eps && x0 < b.maxX - eps &&
      y1 > b.minY + eps && y0 < b.maxY - eps &&
      z1 > b.minZ + eps && z0 < b.maxZ - eps
    );
  }
}
