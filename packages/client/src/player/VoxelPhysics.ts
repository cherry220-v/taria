import { Vector3 } from "@babylonjs/core";
import { VOXELS_PER_BLOCK, VOXEL_SIZE } from "@game/shared";

export interface PlayerDimensions {
  widthVoxels: number;
  heightVoxels: number;
  eyeHeightVoxels: number;
  maxStepVoxels: number;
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
    if (!this.grounded) return;
    this.velocityY = this.jumpVelocity;
    this.grounded = false;
  }

  public step(
    feetPos: Vector3,
    moveDeltaXZ: { dx: number; dz: number },
    dt: number,
    isSolidVoxel: (vx: number, vy: number, vz: number) => boolean
  ) {
    dt = Math.max(0, Math.min(dt, 0.05));
    const halfW = this.dims.widthVoxels * 0.5 * VOXEL_SIZE;
    const height = this.dims.heightVoxels * VOXEL_SIZE;
    const maxStep = this.dims.maxStepVoxels * VOXEL_SIZE;

    // Если блок появился в текущем AABB игрока, выталкиваем его в ближайшее свободное место сверху.
    if (this.collidesAABB(feetPos.x, feetPos.y, feetPos.z, halfW, height, isSolidVoxel)) {
      for (let lift = VOXEL_SIZE; lift <= 2.0; lift += VOXEL_SIZE) {
        if (!this.collidesAABB(feetPos.x, feetPos.y + lift, feetPos.z, halfW, height, isSolidVoxel)) {
          feetPos.y += lift;
          this.velocityY = 0;
          this.grounded = false;
          this.visualStepOffsetY = 0;
          break;
        }
      }
    }

    // Вертикальное перемещение с поиском фактической границы столкновения.
    this.velocityY -= this.gravity * dt;
    const dy = this.velocityY * dt;
    if (Math.abs(dy) > 1e-8) {
      const fromY = feetPos.y;
      const toY = fromY + dy;
      if (!this.collidesAABB(feetPos.x, toY, feetPos.z, halfW, height, isSolidVoxel)) {
        feetPos.y = toY;
        this.grounded = false;
      } else {
        let safeY = fromY;
        let blockedY = toY;
        for (let i = 0; i < 14; i++) {
          const mid = (safeY + blockedY) * 0.5;
          if (this.collidesAABB(feetPos.x, mid, feetPos.z, halfW, height, isSolidVoxel)) {
            blockedY = mid;
          } else {
            safeY = mid;
          }
        }
        feetPos.y = safeY;
        if (dy < 0) this.grounded = true;
        this.velocityY = 0;
      }
    }

    if (moveDeltaXZ.dx !== 0) {
      this.moveAxisWithStep(feetPos, moveDeltaXZ.dx, 0, halfW, height, maxStep, isSolidVoxel);
    }
    if (moveDeltaXZ.dz !== 0) {
      this.moveAxisWithStep(feetPos, 0, moveDeltaXZ.dz, halfW, height, maxStep, isSolidVoxel);
    }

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

    // Авто-шаг только при наличии опоры, иначе стены не превращаются в лестницы в воздухе.
    if (!this.grounded || this.velocityY > 0) return;

    for (let lift = VOXEL_SIZE; lift <= maxStep + 1e-5; lift += VOXEL_SIZE) {
      const liftedY = feetPos.y + lift;
      if (this.collidesAABB(feetPos.x, liftedY, feetPos.z, halfW, height, isSolidVoxel)) break;
      if (!this.collidesAABB(targetX, liftedY, targetZ, halfW, height, isSolidVoxel)) {
        feetPos.x = targetX;
        feetPos.z = targetZ;
        feetPos.y = liftedY;
        this.velocityY = 0;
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
