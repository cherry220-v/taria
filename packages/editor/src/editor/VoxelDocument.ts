import { AIR, GRASS, DIRT, STONE, SAND, SNOW, WATER, StructureArchive } from "@game/shared";

export interface EditorMaterialDef {
  id: number;
  name: string;
  rgb: [number, number, number][];
}

export const EDITOR_MATERIALS: EditorMaterialDef[] = new Array(
  {
    id: GRASS,
    name: "Трава",
    rgb: [
      [0.56, 0.57, 0.25], // Тёплая оливковая (основная как на скрине)
      [0.52, 0.54, 0.23], // Чуть темнее оливковая
      [0.60, 0.60, 0.27], // Сухая золотисто-зелёная
      [0.48, 0.51, 0.22], // Приглушённая луговая
      [0.63, 0.61, 0.29], // Выгоревшая на солнце трава
      [0.45, 0.49, 0.21], // Сочная тёмно-оливковая
      [0.54, 0.56, 0.26]  // Нейтральный степной оттенок
    ]
  },
  {
    id: DIRT,
    name: "Земля",
    rgb: [
      [0.36, 0.24, 0.14], // Тёмный влажный чернозём/суглинок (как под дёрном на скрине)
      [0.33, 0.22, 0.13], // Глубокий тёмно-коричневый
      [0.39, 0.26, 0.15], // Тёплый коричневый грунт
      [0.31, 0.20, 0.12], // Тёмная торфяная земля
      [0.42, 0.29, 0.17], // Подсохшая верхняя земля
      [0.35, 0.23, 0.14]  // Плотный грунт
    ]
  },
  {
    id: STONE,
    name: "Камень",
    rgb: [
      [0.47, 0.48, 0.46], // Нейтральный тёплый сланец
      [0.43, 0.44, 0.43], // Тёмный камень
      [0.51, 0.51, 0.49], // Светлый известняковый оттенок
      [0.45, 0.46, 0.47], // Прохладный андезит
      [0.49, 0.48, 0.45], // Буроватый камень
      [0.41, 0.42, 0.41]  // Глубокая порода
    ]
  },
  {
    id: SAND,
    name: "Песок",
    rgb: [
      [0.83, 0.78, 0.63], // Светлый кремово-бежевый пляжный песок (как на скрине)
      [0.80, 0.75, 0.60], // Чуть более тёплый песок
      [0.86, 0.81, 0.66], // Выбеленный солнцем песок
      [0.77, 0.72, 0.57], // Влажный песок у кромки воды
      [0.84, 0.79, 0.65], // Мягкий известковый песок
      [0.79, 0.74, 0.58]  // Речной песок
    ]
  },
  {
    id: SNOW,
    name: "Снег",
    rgb: [
      [0.91, 0.93, 0.95], // Мягкий естественный снег (не выжигающий глаза)
      [0.88, 0.91, 0.94], // Снег в лёгкой тени (голубоватый)
      [0.94, 0.95, 0.97], // Свежий верхний наст
      [0.86, 0.89, 0.93], // Плотный слежавшийся снег
      [0.92, 0.94, 0.96]  // Светлый снежный оттенок
    ]
  },
  {
    id: WATER,
    name: "Вода",
    rgb: [
      [0.19, 0.52, 0.58], // Бирюзово-лазурное мелководье (как на скрине)
      [0.17, 0.48, 0.55], // Спокойная морская вода
      [0.22, 0.56, 0.61], // Светлая лагуна у берега
      [0.15, 0.43, 0.51], // Более глубокая вода
      [0.18, 0.50, 0.57]  // Прозрачный прибрежный тон
    ]
  },
  {
    id: 7,
    name: "Древесина (ствол)",
    rgb: [
      [0.34, 0.27, 0.19], // Серо-коричневая кора акации/дуба (как стволы на скрине)
      [0.30, 0.24, 0.17], // Тёмные трещины коры
      [0.38, 0.30, 0.21], // Светлые участки коры
      [0.32, 0.25, 0.18], // Приглушённая древесина
      [0.36, 0.28, 0.20], // Сухая кора
      [0.28, 0.22, 0.16]  // Глубокая тень коры
    ]
  },
  {
    id: 8,
    name: "Листва / Хвоя",
    rgb: [
      [0.38, 0.43, 0.18], // Оливково-болотная крона (как на деревьях на скрине)
      [0.34, 0.39, 0.16], // Тёмная внутренняя листва
      [0.43, 0.47, 0.20], // Освещённые кончики веток
      [0.36, 0.41, 0.17], // Приглушённая зелень
      [0.41, 0.45, 0.19], // Тёплая листва саванны
      [0.31, 0.36, 0.15]  // Глубокая тень кроны
    ]
  },
  {
    id: 9,
    name: "Железо / Металл",
    rgb: [
      [0.54, 0.56, 0.59], // Матовый кованый металл
      [0.50, 0.52, 0.55], // Тёмная сталь
      [0.58, 0.60, 0.63], // Светлая грань металла
      [0.52, 0.53, 0.55], // Слегка состаренное железо
      [0.48, 0.50, 0.52]  // Тёмный чугунный тон
    ]
  }
);


export interface EditableVariant {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
  weight: number;
  voxels: Uint8Array;
}

export class VoxelDocument {
  public variants = new Array<EditableVariant>();
  public activeIndex = 0;
  public selectedIndices = new Set<number>();
  private undoStack = new Array<Uint8Array>();

  public onChange?: () => void;

  constructor() {
    this.variants.push(this.createBlankVariant(32, 48, 32));
  }

  public createBlankVariant(sizeX: number, sizeY: number, sizeZ: number): EditableVariant {
    return {
      sizeX,
      sizeY,
      sizeZ,
      pivotX: Math.floor(sizeX / 2),
      pivotY: 0,
      pivotZ: Math.floor(sizeZ / 2),
      weight: 1.0,
      voxels: new Uint8Array(sizeX * sizeY * sizeZ)
    };
  }

  public get current(): EditableVariant {
    return this.variants[this.activeIndex];
  }

  public indexOf(x: number, y: number, z: number): number {
    const v = this.current;
    return (y * v.sizeX + x) * v.sizeZ + z;
  }

  public coordsOf(idx: number): { x: number; y: number; z: number } {
    const v = this.current;
    const z = idx % v.sizeZ;
    const rem = Math.floor(idx / v.sizeZ);
    const x = rem % v.sizeX;
    const y = Math.floor(rem / v.sizeX);
    return { x, y, z };
  }

  public getVoxel(x: number, y: number, z: number): number {
    const v = this.current;
    if (x < 0 || x >= v.sizeX || y < 0 || y >= v.sizeY || z < 0 || z >= v.sizeZ) return AIR;
    return v.voxels[this.indexOf(x, y, z)];
  }

  public pushUndo() {
    this.undoStack.push(this.current.voxels.slice());
    if (this.undoStack.length > 40) this.undoStack.shift();
  }

  public undo() {
    const prev = this.undoStack.pop();
    if (!prev || prev.length !== this.current.voxels.length) return;
    this.current.voxels.set(prev);
    this.selectedIndices.clear();
    this.onChange?.();
  }

  public setVoxel(x: number, y: number, z: number, mat: number, recordUndo = true) {
    const v = this.current;
    if (x < 0 || x >= v.sizeX || y < 0 || y >= v.sizeY || z < 0 || z >= v.sizeZ) return;
    const idx = this.indexOf(x, y, z);
    if (v.voxels[idx] === mat) return;

    if (recordUndo) this.pushUndo();
    v.voxels[idx] = mat;
    if (mat === AIR) this.selectedIndices.delete(idx);
    this.onChange?.();
  }

  public deleteSelected() {
    if (this.selectedIndices.size === 0) return;
    this.pushUndo();
    for (const idx of this.selectedIndices) {
      this.current.voxels[idx] = AIR;
    }
    this.selectedIndices.clear();
    this.onChange?.();
  }

  /** Перетаскивает все выделенные воксели на (dx, dy, dz) микро-вокселей */
  public moveSelected(dx: number, dy: number, dz: number): boolean {
    if (this.selectedIndices.size === 0 || (dx === 0 && dy === 0 && dz === 0)) return false;

    const v = this.current;
    const movingItems = new Array<{ nx: number; ny: number; nz: number; mat: number }>();

    for (const idx of this.selectedIndices) {
      const { x, y, z } = this.coordsOf(idx);
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      // Не даём вытащить выделение за пределы габаритов модели
      if (nx < 0 || nx >= v.sizeX || ny < 0 || ny >= v.sizeY || nz < 0 || nz >= v.sizeZ) {
        return false;
      }
      movingItems.push({ nx, ny, nz, mat: v.voxels[idx] });
    }

    this.pushUndo();

    for (const idx of this.selectedIndices) {
      v.voxels[idx] = AIR;
    }

    const nextSelection = new Set<number>();
    for (const item of movingItems) {
      const nIdx = this.indexOf(item.nx, item.ny, item.nz);
      v.voxels[nIdx] = item.mat;
      nextSelection.add(nIdx);
    }

    this.selectedIndices = nextSelection;
    this.onChange?.();
    return true;
  }

  public resizeCurrent(newX: number, newY: number, newZ: number) {
    const old = this.current;
    const nextVoxels = new Uint8Array(newX * newY * newZ);

    const copyX = Math.min(old.sizeX, newX);
    const copyY = Math.min(old.sizeY, newY);
    const copyZ = Math.min(old.sizeZ, newZ);

    for (let y = 0; y < copyY; y++) {
      for (let x = 0; x < copyX; x++) {
        for (let z = 0; z < copyZ; z++) {
          const oldIdx = (y * old.sizeX + x) * old.sizeZ + z;
          const newIdx = (y * newX + x) * newZ + z;
          nextVoxels[newIdx] = old.voxels[oldIdx];
        }
      }
    }

    old.sizeX = newX;
    old.sizeY = newY;
    old.sizeZ = newZ;
    old.voxels = nextVoxels;
    this.selectedIndices.clear();
    this.undoStack.length = 0;
    this.onChange?.();
  }

  public async exportToTstruct(): Promise<Uint8Array> {
    return StructureArchive.pack(
      this.variants.map((v) => ({
        sizeX: v.sizeX,
        sizeY: v.sizeY,
        sizeZ: v.sizeZ,
        pivotX: v.pivotX,
        pivotY: v.pivotY,
        pivotZ: v.pivotZ,
        weight: v.weight,
        voxels: v.voxels
      }))
    );
  }

  public async importFromTstruct(buffer: ArrayBuffer): Promise<void> {
    const archive = new StructureArchive(buffer);
    const loaded = new Array<EditableVariant>();

    for (let i = 0; i < archive.variants.length; i++) {
      const data = await archive.getVariant(i);
      loaded.push({
        sizeX: data.sizeX,
        sizeY: data.sizeY,
        sizeZ: data.sizeZ,
        pivotX: data.pivotX,
        pivotY: data.pivotY,
        pivotZ: data.pivotZ,
        weight: data.weight,
        voxels: data.voxels
      });
    }

    if (loaded.length > 0) {
      this.variants = loaded;
      this.activeIndex = 0;
      this.selectedIndices.clear();
      this.undoStack.length = 0;
      this.onChange?.();
    }
  }
}
