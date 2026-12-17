import { Vector3 } from "@babylonjs/core";
import { VOXELS_PER_BLOCK, VOXEL_SIZE } from "@game/shared";

export interface PlayerDimensions {
  widthVoxels: number;     // 8 вокселей (0.5 блока — ширина в плечах)
  heightVoxels: number;    // 28 вокселей (1.75 блока — полный рост)
  eyeHeightVoxels: number; // 26 вокселей (1.625 блока — уровень глаз)
  maxStepVoxels: number;   // 6 вокселей (0.375 блока — авто-шаг по склонам без прыжка)
}

export class VoxelPhysics {
  public readonly dims: PlayerDimensions;
  public velocityY = 0;
  public grounded = false;

  private visualStepOffsetY = 0;
  private readonly gravity = 26.0;
  private readonly jumpVelocity = 8.6;

  constructor(dims?: Partial<PlayerDimensions>) {
    this.dims = {
      widthVoxels: dims?.widthVoxels ?? 8,
      heightVoxels: dims?.heightVoxels ?? 28,
      eyeHeightVoxels: dims?.eyeHeightVoxels ?? 26,
      maxStepVoxels: dims?.maxStepVoxels ?? 6
    };
  }

  public get eyeHeightWorld(): number {
    return this.dims.eyeHeightVoxels * VOXEL_SIZE;
  }

  public get cameraOffsetY(): number {
    return this.visualStepOffsetY;
  }

  public jump() {
    if (this.grounded) {
      this.velocityY = this.jumpVelocity;
      this.grounded = false;
    }
  }

  public step(
    feetPos: Vector3,
    moveDeltaXZ: { dx: number; dz: number },
    dt: number,
    isSolidVoxel: (vx: number, vy: number, vz: number) => boolean
  ) {
    const halfW = (this.dims.widthVoxels * 0.5) * VOXEL_SIZE;
    const height = this.dims.heightVoxels * VOXEL_SIZE;
    const maxStep = this.dims.maxStepVoxels * VOXEL_SIZE;

    // 1. Вертикальное движение (гравитация и приземление)
    this.velocityY -= this.gravity * dt;
    const dy = this.velocityY * dt;

    if (dy !== 0) {
      const nextY = feetPos.y + dy;
      if (!this.collidesAABB(feetPos.x, nextY, feetPos.z, halfW, height, isSolidVoxel)) {
        feetPos.y = nextY;
        this.grounded = false;
      } else {
        if (dy < 0) {
          // Ставим ноги ровно на верхнюю грань опорного микро-вокселя
          feetPos.y = Math.ceil((feetPos.y + dy) * VOXELS_PER_BLOCK) * VOXEL_SIZE;
          this.grounded = true;
        }
        this.velocityY = 0;
      }
    }

    // 2. Плавный шаг по X и Z с Auto-Step
    if (moveDeltaXZ.dx !== 0) {
      this.moveAxisWithStep(feetPos, moveDeltaXZ.dx, 0, halfW, height, maxStep, isSolidVoxel);
    }
    if (moveDeltaXZ.dz !== 0) {
      this.moveAxisWithStep(feetPos, 0, moveDeltaXZ.dz, halfW, height, maxStep, isSolidVoxel);
    }

    // 3. Сглаживание камеры после подъёма на ступеньку
    if (Math.abs(this.visualStepOffsetY) > 0.0001) {
      this.visualStepOffsetY *= Math.pow(0.0005, dt);
    } else {
      this.visualStepOffsetY = 0;
    }
  }

  private moveAxisWithStep(
    feetPos: Vector3,
    dx: number,
    dz: number,
    halfW: number,
    height: number,
    maxStep: number,
    isSolidVoxel: (vx: number, vy: number, vz: number) => boolean
  ) {
    const targetX = feetPos.x + dx;
    const targetZ = feetPos.z + dz;

    if (!this.collidesAABB(targetX, feetPos.y, targetZ, halfW, height, isSolidVoxel)) {
      feetPos.x = targetX;
      feetPos.z = targetZ;
      return;
    }

    // Пробуем приподняться по 1 микро-вокселю вверх до maxStep (6 вокселей)
    for (let lift = VOXEL_SIZE; lift <= maxStep + 1e-5; lift += VOXEL_SIZE) {
      const liftedY = feetPos.y + lift;

      // Проверяем потолок над головой (высота 28 вокселей)
      if (this.collidesAABB(feetPos.x, liftedY, feetPos.z, halfW, height, isSolidVoxel)) {
        break;
      }

      if (!this.collidesAABB(targetX, liftedY, targetZ, halfW, height, isSolidVoxel)) {
        feetPos.x = targetX;
        feetPos.z = targetZ;
        feetPos.y = liftedY;
        this.grounded = true;
        this.visualStepOffsetY -= lift;
        return;
      }
    }
  }

  private collidesAABB(
    x: number,
    y: number,
    z: number,
    halfW: number,
    height: number,
    isSolidVoxel: (vx: number, vy: number, vz: number) => boolean
  ): boolean {
    const eps = 1e-4;
    const minVX = Math.floor((x - halfW + eps) * VOXELS_PER_BLOCK);
    const maxVX = Math.floor((x + halfW - eps) * VOXELS_PER_BLOCK);
    const minVY = Math.floor((y + eps) * VOXELS_PER_BLOCK);
    const maxVY = Math.floor((y + height - eps) * VOXELS_PER_BLOCK);
    const minVZ = Math.floor((z - halfW + eps) * VOXELS_PER_BLOCK);
    const maxVZ = Math.floor((z + halfW - eps) * VOXELS_PER_BLOCK);

    for (let vy = minVY; vy <= maxVY; vy++) {
      for (let vx = minVX; vx <= maxVX; vx++) {
        for (let vz = minVZ; vz <= maxVZ; vz++) {
          if (isSolidVoxel(vx, vy, vz)) return true;
        }
      }
    }
    return false;
  }
}
