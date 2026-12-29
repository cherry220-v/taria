import { deflateSync } from "node:zlib";
import { generatePackedChunk } from "../WorldGen.ts";
import { WorldStorage } from "../storage/WorldStorage.ts";

const MAX_RAM_CHUNKS = 512;

export class ChunkManager {
  private memoryCache = new Map<string, Uint8Array>();
  private inFlightLoads = new Map<string, Promise<Uint8Array>>();
  private storage: WorldStorage;

  constructor(private seed: number, worldName = "default") {
    this.storage = new WorldStorage(worldName);
  }

  public get cachedCount(): number {
    return this.memoryCache.size;
  }

  public async getChunkPayload(x: number, z: number, detailed: boolean): Promise<Uint8Array> {
    const key = `${x},${z},${detailed ? 1 : 0}`;

    // 1. Быстрый поиск в RAM-кэше
    const inRam = this.memoryCache.get(key);
    if (inRam) {
      this.memoryCache.delete(key);
      this.memoryCache.set(key, inRam);
      return inRam;
    }

    // 2. Дедупликация параллельных запросов на один и тот же чанк
    const existingPromise = this.inFlightLoads.get(key);
    if (existingPromise) return existingPromise;

    const loadPromise = (async () => {
      try {
        // 3. Попытка загрузить готовый сжатый пакет с диска
        let compressed = await this.storage.loadChunk(x, z, detailed);

        // 4. Если на диске ещё нет — генерируем, сжимаем и ставим в очередь записи на диск
        if (!compressed) {
          const raw = generatePackedChunk(x, z, this.seed, detailed);
          compressed = deflateSync(raw, { level: 1 });
          this.storage.enqueueSave(x, z, detailed, compressed);
        }

        this.putInMemory(key, compressed);
        return compressed;
      } finally {
        this.inFlightLoads.delete(key);
      }
    })();

    this.inFlightLoads.set(key, loadPromise);
    return loadPromise;
  }

  public saveModifiedChunk(x: number, z: number, detailed: boolean, compressedPayload: Uint8Array): void {
    const key = `${x},${z},${detailed ? 1 : 0}`;
    this.putInMemory(key, compressedPayload);
    this.storage.enqueueSave(x, z, detailed, compressedPayload);
  }

  private putInMemory(key: string, data: Uint8Array): void {
    if (this.memoryCache.size >= MAX_RAM_CHUNKS) {
      const oldestKey = this.memoryCache.keys().next().value;
      if (oldestKey !== undefined) this.memoryCache.delete(oldestKey);
    }
    this.memoryCache.set(key, data);
  }

  public invalidateChunk(x: number, z: number): void {
    this.memoryCache.delete(`${x},${z},1`);
    this.memoryCache.delete(`${x},${z},0`);

    void this.getChunkPayload(x, z, true).then((freshCompressed) => {
      this.storage.enqueueSave(x, z, true, freshCompressed);
    });
  }

  public async shutdown(): Promise<void> {
    await this.storage.close();
    this.memoryCache.clear();
  }
}
