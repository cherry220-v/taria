import {
  Scene,
  Mesh,
  VertexData,
  StandardMaterial,
  Color3,
  TransformNode,
  Vector3
} from "@babylonjs/core";
import { VOXEL_SIZE } from "@game/shared";

// Палитра цветов солдата
const PALETTE: Record<number, [number, number, number]> = {
  1: [0.85, 0.68, 0.54], // Кожа (лицо, кисти)
  2: [0.24, 0.30, 0.18], // Каска и бронежилет (олива)
  3: [0.33, 0.39, 0.25], // Форма / камуфляж (хаки)
  4: [0.16, 0.17, 0.19], // Берцы, ремень, визор/очки
  5: [0.42, 0.34, 0.24]  // Подсумки и рюкзак
};

interface VoxelPartSpec {
  name: string;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  // Точка сустава (pivot) в локальных координатах детали (в микро-вокселях)
  pivotX: number;
  pivotY: number;
  pivotZ: number;
  // Позиция сустава относительно корневой точки ног (в микро-вокселях)
  attachX: number;
  attachY: number;
  attachZ: number;
  fill: (voxels: Uint8Array, sx: number, sy: number, sz: number) => void;
}

/** Строит оптимизированный меш для воксельной детали с центром в (pivotX, pivotY, pivotZ) */
function buildPartMesh(spec: VoxelPartSpec, scene: Scene, mat: StandardMaterial): Mesh {
  const { sizeX, sizeY, sizeZ, pivotX, pivotY, pivotZ } = spec;
  const voxels = new Uint8Array(sizeX * sizeY * sizeZ);
  spec.fill(voxels, sizeX, sizeY, sizeZ);

  const get = (x: number, y: number, z: number) => {
    if (x < 0 || x >= sizeX || y < 0 || y >= sizeY || z < 0 || z >= sizeZ) return 0;
    return voxels[(y * sizeX + x) * sizeZ + z];
  };

  const positions: number[] = new Array();
  const indices: number[] = new Array();
  const normals: number[] = new Array();
  const colors: number[] = new Array();

  const addFace = (
    p0: number[], p1: number[], p2: number[], p3: number[],
    nx: number, ny: number, nz: number,
    colId: number, shade: number
  ) => {
    const base = positions.length / 3;
    const c = PALETTE[colId] || [0.5, 0.5, 0.5];
    const pts = new Array(p0, p1, p2, p3);
    for (const p of pts) {
      positions.push(p[0], p[1], p[2]);
      normals.push(nx, ny, nz);
      colors.push(c[0] * shade, c[1] * shade, c[2] * shade, 1);
    }
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };

  for (let y = 0; y < sizeY; y++) {
    for (let x = 0; x < sizeX; x++) {
      for (let z = 0; z < sizeZ; z++) {
        const id = get(x, y, z);
        if (id === 0) continue;

        const x0 = (x - pivotX) * VOXEL_SIZE;
        const y0 = (y - pivotY) * VOXEL_SIZE;
        const z0 = (z - pivotZ) * VOXEL_SIZE;
        const x1 = x0 + VOXEL_SIZE;
        const y1 = y0 + VOXEL_SIZE;
        const z1 = z0 + VOXEL_SIZE;

        if (get(x, y + 1, z) === 0) addFace([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, id, 1.04);
        if (get(x, y - 1, z) === 0) addFace([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, id, 0.55);
        if (get(x - 1, y, z) === 0) addFace([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, id, 0.84);
        if (get(x + 1, y, z) === 0) addFace([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, id, 0.84);
        if (get(x, y, z - 1) === 0) addFace([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, id, 0.92);
        if (get(x, y, z + 1) === 0) addFace([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, id, 0.92);
      }
    }
  }

  const mesh = new Mesh(spec.name, scene);
  const vd = new VertexData();
  vd.positions = new Float32Array(positions);
  vd.indices = new Uint16Array(indices);
  vd.normals = new Float32Array(normals);
  vd.colors = new Float32Array(colors);
  vd.applyToMesh(mesh, false);

  mesh.material = mat;
  mesh.isPickable = false;
  mesh.position.set(
    spec.attachX * VOXEL_SIZE,
    spec.attachY * VOXEL_SIZE,
    spec.attachZ * VOXEL_SIZE
  );
  return mesh;
}

export class SoldierModel {
  public readonly root: TransformNode;
  private head: Mesh;
  private leftArm: Mesh;
  private rightArm: Mesh;
  private leftLeg: Mesh;
  private rightLeg: Mesh;

  private walkPhase = 0;

  constructor(scene: Scene, name = "soldier") {
    this.root = new TransformNode(name, scene);

    const mat = new StandardMaterial(`${name}_mat`, scene);
    mat.diffuseColor = Color3.White();
    mat.specularColor = new Color3(0.05, 0.05, 0.05);
    mat.useVertexColors = true;

    const setVoxel = (v: Uint8Array, sx: number, sz: number, x: number, y: number, z: number, c: number) => {
      v[(y * sx + x) * sz + z] = c;
    };

    // Общая высота: Ноги (11) + Торс (11) + Голова (6) = 28 вокселей!
    // Общая ширина: Левая рука (2) + Торс (4) + Правая рука (2) = 8 вокселей!
    // Толщина: 5 вокселей!

    // 1. ГОЛОВА В КАСКЕ (5 x 6 x 5)
    this.head = buildPartMesh({
      name: `${name}_head`,
      sizeX: 5, sizeY: 6, sizeZ: 5,
      pivotX: 2.5, pivotY: 0, pivotZ: 2.5,
      attachX: 0, attachY: 22, attachZ: 0,
      fill: (v, sx, sy, sz) => {
        for (let y = 0; y < sy; y++) {
          for (let x = 0; x < sx; x++) {
            for (let z = 0; z < sz; z++) {
              // Верхние 2 слоя и затылок — каска (2), спереди — лицо (1) и тактические очки (4)
              if (y >= 4 || z === 0) setVoxel(v, sx, sz, x, y, z, 2);
              else if (y === 3 && z === sz - 1) setVoxel(v, sx, sz, x, y, z, 4); // Очки/визор
              else setVoxel(v, sx, sz, x, y, z, 1);
            }
          }
        }
      }
    }, scene, mat);

    // 2. ТОРС В БРОНЕЖИЛЕТЕ (4 x 11 x 5)
    const torso = buildPartMesh({
      name: `${name}_torso`,
      sizeX: 4, sizeY: 11, sizeZ: 5,
      pivotX: 2, pivotY: 0, pivotZ: 2.5,
      attachX: 0, attachY: 11, attachZ: 0,
      fill: (v, sx, sy, sz) => {
        for (let y = 0; y < sy; y++) {
          for (let x = 0; x < sx; x++) {
            for (let z = 0; z < sz; z++) {
              if (y === 0) setVoxel(v, sx, sz, x, y, z, 4); // Тактический ремень
              else if (y >= 2 && y <= 9 && (z === 0 || z === sz - 1)) setVoxel(v, sx, sz, x, y, z, 2); // Бронеплиты
              else if (y >= 2 && y <= 4 && z === sz - 1) setVoxel(v, sx, sz, x, y, z, 5); // Подсумки
              else setVoxel(v, sx, sz, x, y, z, 3); // Китель
            }
          }
        }
      }
    }, scene, mat);

    // 3. ЛЕВАЯ И ПРАВАЯ РУКИ (2 x 10 x 3)
    const makeArm = (partName: string, side: -1 | 1) => buildPartMesh({
      name: partName,
      sizeX: 2, sizeY: 10, sizeZ: 3,
      pivotX: 1, pivotY: 9, pivotZ: 1.5, // Сустав в плече сверху
      attachX: side * 3, attachY: 21, attachZ: 0,
      fill: (v, sx, sy, sz) => {
        for (let y = 0; y < sy; y++) {
          for (let x = 0; x < sx; x++) {
            for (let z = 0; z < sz; z++) {
              setVoxel(v, sx, sz, x, y, z, y <= 1 ? 1 : 3); // Кисть (кожа) + рукав
            }
          }
        }
      }
    }, scene, mat);

    this.leftArm = makeArm(`${name}_arm_l`, -1);
    this.rightArm = makeArm(`${name}_arm_r`, 1);

    // 4. ЛЕВАЯ И ПРАВАЯ НОГИ (2 x 11 x 4)
    const makeLeg = (partName: string, side: -1 | 1) => buildPartMesh({
      name: partName,
      sizeX: 2, sizeY: 11, sizeZ: 4,
      pivotX: 1, pivotY: 11, pivotZ: 2, // Сустав в бедре сверху
      attachX: side * 1, attachY: 11, attachZ: 0,
      fill: (v, sx, sy, sz) => {
        for (let y = 0; y < sy; y++) {
          for (let x = 0; x < sx; x++) {
            for (let z = 0; z < sz; z++) {
              setVoxel(v, sx, sz, x, y, z, y <= 2 ? 4 : 3); // Чёрные берцы (3 вокселя) + штаны
            }
          }
        }
      }
    }, scene, mat);

    this.leftLeg = makeLeg(`${name}_leg_l`, -1);
    this.rightLeg = makeLeg(`${name}_leg_r`, 1);

    // Привязываем все части к корневому узлу
    for (const part of [this.head, torso, this.leftArm, this.rightArm, this.leftLeg, this.rightLeg]) {
      part.parent = this.root;
    }
  }

  /** Обновляет позицию, поворот и анимацию ходьбы солдата */
  public update(feetPos: Vector3, yawRadians: number, pitchRadians: number, horizontalSpeed: number, dt: number) {
    this.root.position.copyFrom(feetPos);
    this.root.rotation.y = yawRadians;
    this.head.rotation.x = Math.max(-0.6, Math.min(0.6, pitchRadians));

    if (horizontalSpeed > 0.1) {
      this.walkPhase += dt * horizontalSpeed * 2.4;
      const swing = Math.sin(this.walkPhase) * 0.65;
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
      this.leftArm.rotation.x = -swing * 0.8;
      this.rightArm.rotation.x = swing * 0.8;
    } else {
      // Плавный возврат в стойку смирно
      this.walkPhase = 0;
      const damp = Math.pow(0.001, dt);
      this.leftLeg.rotation.x *= damp;
      this.rightLeg.rotation.x *= damp;
      this.leftArm.rotation.x *= damp;
      this.rightArm.rotation.x *= damp;
    }
  }

  public dispose() {
    this.root.dispose(false, true);
  }
}

