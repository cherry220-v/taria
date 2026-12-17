import path from "node:path";
import { RegionFile, REGION_SIZE } from "./RegionFile.ts";
import { fileURLToPath } from "node:url";

interface PendingWrite {
  chunkX: number;
  chunkZ: number;
  detailed: boolean;
  data: Uint8Array;
}

const MAX_OPEN_REGIONS = 32;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../../../../");

export class WorldStorage {
  private worldDir: string;
  private openRegions = new Map<string, RegionFile>();
  private writeQueue = new Map<string, PendingWrite>();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private isFlushing = false;

  constructor(worldName = "test", flushIntervalMs = 2000) {
    this.worldDir = path.resolve(PROJECT_ROOT, "worlds", worldName, "regions");

    this.flushTimer = setInterval(() => {
      void this.flush();
    }, flushIntervalMs);
  }

  private getRegionCoords(chunkX: number, chunkZ: number) {
    const rx = Math.floor(chunkX / REGION_SIZE);
    const rz = Math.floor(chunkZ / REGION_SIZE);
    const localX = ((chunkX % REGION_SIZE) + REGION_SIZE) % REGION_SIZE;
    const localZ = ((chunkZ % REGION_SIZE) + REGION_SIZE) % REGION_SIZE;
    return { rx, rz, localX, localZ };
  }

  private getRegion(rx: number, rz: number, detailed: boolean): RegionFile {
    const suffix = detailed ? "det" : "lod";
    const key = `${rx},${rz},${suffix}`;
    let region = this.openRegions.get(key);

    if (region) {
      // Обновляем позицию в LRU-кэше
      this.openRegions.delete(key);
      this.openRegions.set(key, region);
      return region;
    }

    if (this.openRegions.size >= MAX_OPEN_REGIONS) {
      const oldestKey = this.openRegions.keys().next().value;
      if (oldestKey !== undefined) {
        const oldestRegion = this.openRegions.get(oldestKey);
        this.openRegions.delete(oldestKey);
        void oldestRegion?.close();
      }
    }

    const filePath = path.join(this.worldDir, `r.${rx}.${rz}.${suffix}.treg`);
    region = new RegionFile(filePath);
    this.openRegions.set(key, region);
    return region;
  }

  public async loadChunk(chunkX: number, chunkZ: number, detailed: boolean): Promise<Uint8Array | null> {
    const key = `${chunkX},${chunkZ},${detailed ? 1 : 0}`;
    // Если чанк ещё в очереди на запись — сразу отдаём свежую версию из памяти
    const pending = this.writeQueue.get(key);
    if (pending) return pending.data;

    const { rx, rz, localX, localZ } = this.getRegionCoords(chunkX, chunkZ);
    const region = this.getRegion(rx, rz, detailed);
    return region.readChunk(localX, localZ);
  }

  public enqueueSave(chunkX: number, chunkZ: number, detailed: boolean, data: Uint8Array): void {
    const key = `${chunkX},${chunkZ},${detailed ? 1 : 0}`;
    this.writeQueue.set(key, { chunkX, chunkZ, detailed, data });
  }

  public async flush(): Promise<void> {
    if (this.isFlushing || this.writeQueue.size === 0) return;
    this.isFlushing = true;

    try {
      const batch = Array.from(this.writeQueue.entries());
      this.writeQueue.clear();

      for (const [, item] of batch) {
        const { rx, rz, localX, localZ } = this.getRegionCoords(item.chunkX, item.chunkZ);
        const region = this.getRegion(rx, rz, item.detailed);
        await region.writeChunk(localX, localZ, item.data);
      }
    } finally {
      this.isFlushing = false;
    }
  }

  public async close(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flush();

    const closers = Array.from(this.openRegions.values()).map((r) => r.close());
    this.openRegions.clear();
    await Promise.all(closers);
  }
}
