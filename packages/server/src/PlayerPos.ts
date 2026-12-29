import { VOXELS_PER_BLOCK, VOXEL_SIZE } from "@game/shared";

export interface ServerPlayerPos {
  sessionId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
  renderDistance: number;
}

const SOLID_VOXELS_TO_BLOCK = 3;

export function hasLineOfSight(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  isSolidVoxel: (vx: number, vy: number, vz: number) => boolean
): boolean {
  let vx = Math.floor(x0 * VOXELS_PER_BLOCK);
  let vy = Math.floor(y0 * VOXELS_PER_BLOCK);
  let vz = Math.floor(z0 * VOXELS_PER_BLOCK);

  const endVX = Math.floor(x1 * VOXELS_PER_BLOCK);
  const endVY = Math.floor(y1 * VOXELS_PER_BLOCK);
  const endVZ = Math.floor(z1 * VOXELS_PER_BLOCK);

  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  const tDeltaX = stepX !== 0 ? Math.abs(VOXEL_SIZE / dx) : Infinity;
  const tDeltaY = stepY !== 0 ? Math.abs(VOXEL_SIZE / dy) : Infinity;
  const tDeltaZ = stepZ !== 0 ? Math.abs(VOXEL_SIZE / dz) : Infinity;

  let tMaxX =
    stepX > 0 ? ((vx + 1) * VOXEL_SIZE - x0) / dx :
    stepX < 0 ? (vx * VOXEL_SIZE - x0) / dx : Infinity;

  let tMaxY =
    stepY > 0 ? ((vy + 1) * VOXEL_SIZE - y0) / dy :
    stepY < 0 ? (vy * VOXEL_SIZE - y0) / dy : Infinity;

  let tMaxZ =
    stepZ > 0 ? ((vz + 1) * VOXEL_SIZE - z0) / dz :
    stepZ < 0 ? (vz * VOXEL_SIZE - z0) / dz : Infinity;

  let consecutiveSolid = 0;
  const manhattanSteps = Math.abs(endVX - vx) + Math.abs(endVY - vy) + Math.abs(endVZ - vz);
  const maxSteps = manhattanSteps + 4;

  for (let i = 0; i < maxSteps; i++) {
    if (
      Math.abs(vx - endVX) <= 1 &&
      Math.abs(vy - endVY) <= 1 &&
      Math.abs(vz - endVZ) <= 1
    ) {
      return true;
    }

    if (tMaxX < tMaxY) {
      if (tMaxX < tMaxZ) {
        vx += stepX;
        tMaxX += tDeltaX;
      } else {
        vz += stepZ;
        tMaxZ += tDeltaZ;
      }
    } else {
      if (tMaxY < tMaxZ) {
        vy += stepY;
        tMaxY += tDeltaY;
      } else {
        vz += stepZ;
        tMaxZ += tDeltaZ;
      }
    }

    if (isSolidVoxel(vx, vy, vz)) {
      consecutiveSolid++;
      if (consecutiveSolid >= SOLID_VOXELS_TO_BLOCK) {
        return false;
      }
    } else {
      consecutiveSolid = 0;
    }
  }

  return true;
}

export function canPlayerSeeTarget(
  observer: ServerPlayerPos,
  target: ServerPlayerPos,
  isSolidVoxel: (vx: number, vy: number, vz: number) => boolean
): boolean {
  const dx = target.x - observer.x;
  const dy = target.y - observer.y;
  const dz = target.z - observer.z;
  const distSq = dx * dx + dy * dy + dz * dz;

  // Вплотную (ближе 3 блоков) всегда считаем видимым (слышно шаги, нет ложного отсечения)
  if (distSq <= 9) return true;

  const maxDistBlocks = observer.renderDistance * 16;
  if (distSq > maxDistBlocks * maxDistBlocks) return false;

  const eyeX = observer.x;
  const eyeY = observer.y + 26 * VOXEL_SIZE;
  const eyeZ = observer.z;

  // Вектор плеч цели перпендикулярно линии взгляда (±4 микро-вокселя)
  const horizLen = Math.hypot(dx, dz) || 1;
  const sideX = (-dz / horizLen) * (4 * VOXEL_SIZE);
  const sideZ = (dx / horizLen) * (4 * VOXEL_SIZE);

  // Проверяем 5 точек на теле цели: макушка, центр груди, левое плечо, правое плечо, ноги
  const points: Array<[number, number, number]> = [
    [target.x, target.y + 27 * VOXEL_SIZE, target.z],          // Голова
    [target.x, target.y + 16 * VOXEL_SIZE, target.z],          // Центр груди
    [target.x + sideX, target.y + 18 * VOXEL_SIZE, target.z + sideZ], // Левое плечо
    [target.x - sideX, target.y + 18 * VOXEL_SIZE, target.z - sideZ], // Правое плечо
    [target.x, target.y + 4 * VOXEL_SIZE, target.z]            // Ноги
  ];

  for (const [px, py, pz] of points) {
    if (hasLineOfSight(eyeX, eyeY, eyeZ, px, py, pz, isSolidVoxel)) {
      return true;
    }
  }

  return false;
}
