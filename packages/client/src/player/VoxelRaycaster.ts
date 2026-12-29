import { Vector3 } from "@babylonjs/core";
import { VOXELS_PER_BLOCK, VOXEL_SIZE } from "@game/shared";

export interface VoxelRaycastHit {
  hitVX: number;
  hitVY: number;
  hitVZ: number;

  placeVX: number;
  placeVY: number;
  placeVZ: number;
}

export function raycastVoxels(
  origin: Vector3,
  direction: Vector3,
  maxDistanceBlocks: number,
  isSolidVoxel: (vx: number, vy: number, vz: number) => boolean
): VoxelRaycastHit | null {
  const dir = direction.clone().normalize();
  if (dir.lengthSquared() < 1e-6) return null;

  let vx = Math.floor(origin.x * VOXELS_PER_BLOCK);
  let vy = Math.floor(origin.y * VOXELS_PER_BLOCK);
  let vz = Math.floor(origin.z * VOXELS_PER_BLOCK);

  let prevVX = vx;
  let prevVY = vy;
  let prevVZ = vz;

  const stepX = dir.x > 0 ? 1 : dir.x < 0 ? -1 : 0;
  const stepY = dir.y > 0 ? 1 : dir.y < 0 ? -1 : 0;
  const stepZ = dir.z > 0 ? 1 : dir.z < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(VOXEL_SIZE / dir.x) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(VOXEL_SIZE / dir.y) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(VOXEL_SIZE / dir.z) : Infinity;

  let tMaxX =
    stepX > 0 ? ((vx + 1) * VOXEL_SIZE - origin.x) / dir.x :
    stepX < 0 ? (vx * VOXEL_SIZE - origin.x) / dir.x : Infinity;

  let tMaxY =
    stepY > 0 ? ((vy + 1) * VOXEL_SIZE - origin.y) / dir.y :
    stepY < 0 ? (vy * VOXEL_SIZE - origin.y) / dir.y : Infinity;

  let tMaxZ =
    stepZ > 0 ? ((vz + 1) * VOXEL_SIZE - origin.z) / dir.z :
    stepZ < 0 ? (vz * VOXEL_SIZE - origin.z) / dir.z : Infinity;

  const maxSteps = Math.ceil(maxDistanceBlocks * VOXELS_PER_BLOCK * 1.8);

  for (let i = 0; i < maxSteps; i++) {
    prevVX = vx;
    prevVY = vy;
    prevVZ = vz;

    let dist = 0;
    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        dist = tMaxX;
        vx += stepX;
        tMaxX += tDeltaX;
      } else {
        dist = tMaxZ;
        vz += stepZ;
        tMaxZ += tDeltaZ;
      }
    } else {
      if (tMaxY < tMaxZ) {
        dist = tMaxY;
        vy += stepY;
        tMaxY += tDeltaY;
      } else {
        dist = tMaxZ;
        vz += stepZ;
        tMaxZ += tDeltaZ;
      }
    }

    if (dist > maxDistanceBlocks) return null;

    if (isSolidVoxel(vx, vy, vz)) {
      return {
        hitVX: vx,
        hitVY: vy,
        hitVZ: vz,
        placeVX: prevVX,
        placeVY: prevVY,
        placeVZ: prevVZ
      };
    }
  }

  return null;
}
