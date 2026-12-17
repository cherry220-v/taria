import fs from "node:fs/promises";
import path from "node:path";

export const REGION_SIZE = 16; // 16x16 чанков в одном регионе (256 слотов)
const SLOTS_COUNT = REGION_SIZE * REGION_SIZE;
const HEADER_BYTES = SLOTS_COUNT * 8; // 2048 байт: [offset (Uint32), length (Uint32)]

export class RegionFile {
  private handle: fs.FileHandle | null = null;
  private offsets = new Uint32Array(SLOTS_COUNT);
  private lengths = new Uint32Array(SLOTS_COUNT);
  private fileSize = HEADER_BYTES;
  private initPromise: Promise<void> | null = null;
  // Цепочка промисов для сериализации записи в файл без гонок за offset
  private writeChain: Promise<void> = Promise.resolve();

  constructor(public readonly filePath: string) {}

  private slotIndex(localX: number, localZ: number): number {
    return localX * REGION_SIZE + localZ;
  }

  public async open(): Promise<void> {
    if (this.handle) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });

      try {
        this.handle = await fs.open(this.filePath, "r+");
        const stat = await this.handle.stat();
        this.fileSize = Math.max(HEADER_BYTES, stat.size);

        if (stat.size >= HEADER_BYTES) {
          const headerBuf = Buffer.allocUnsafe(HEADER_BYTES);
          await this.handle.read(headerBuf, 0, HEADER_BYTES, 0);
          const view = new DataView(headerBuf.buffer, headerBuf.byteOffset, HEADER_BYTES);

          for (let i = 0; i < SLOTS_COUNT; i++) {
            this.offsets[i] = view.getUint32(i * 8, true);
            this.lengths[i] = view.getUint32(i * 8 + 4, true);
          }
        } else {
          await this.writeHeader();
        }
      } catch (err: any) {
        if (err.code === "ENOENT") {
          this.handle = await fs.open(this.filePath, "w+");
          this.fileSize = HEADER_BYTES;
          await this.writeHeader();
        } else {
          throw err;
        }
      }
    })();

    return this.initPromise;
  }

  private async writeHeader(): Promise<void> {
    if (!this.handle) return;
    const headerBuf = Buffer.allocUnsafe(HEADER_BYTES);
    const view = new DataView(headerBuf.buffer, headerBuf.byteOffset, HEADER_BYTES);

    for (let i = 0; i < SLOTS_COUNT; i++) {
      view.setUint32(i * 8, this.offsets[i], true);
      view.setUint32(i * 8 + 4, this.lengths[i], true);
    }

    await this.handle.write(headerBuf, 0, HEADER_BYTES, 0);
  }

  public async readChunk(localX: number, localZ: number): Promise<Uint8Array | null> {
    await this.open();
    if (!this.handle) return null;

    const idx = this.slotIndex(localX, localZ);
    const offset = this.offsets[idx];
    const length = this.lengths[idx];

    if (length === 0 || offset < HEADER_BYTES) return null;

    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await this.handle.read(buf, 0, length, offset);
    if (bytesRead < length) return null;

    return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
  }

  public writeChunk(localX: number, localZ: number, data: Uint8Array): Promise<void> {
    this.writeChain = this.writeChain.then(async () => {
      await this.open();
      if (!this.handle) return;

      const idx = this.slotIndex(localX, localZ);
      const existingOffset = this.offsets[idx];
      const existingLength = this.lengths[idx];

      // Если новые данные помещаются в старый слот — перезаписываем на месте без роста файла
      let targetOffset: number;
      if (existingLength >= data.byteLength && existingOffset >= HEADER_BYTES) {
        targetOffset = existingOffset;
      } else {
        targetOffset = this.fileSize;
        this.fileSize += data.byteLength;
      }

      await this.handle.write(data, 0, data.byteLength, targetOffset);

      this.offsets[idx] = targetOffset;
      this.lengths[idx] = data.byteLength;

      // Обновляем 8 байт конкретного слота в заголовке
      const slotBuf = Buffer.allocUnsafe(8);
      const view = new DataView(slotBuf.buffer, slotBuf.byteOffset, 8);
      view.setUint32(0, targetOffset, true);
      view.setUint32(4, data.byteLength, true);
      await this.handle.write(slotBuf, 0, 8, idx * 8);
    });

    return this.writeChain;
  }

  public async close(): Promise<void> {
    await this.writeChain;
    if (this.handle) {
      await this.handle.close();
      this.handle = null;
      this.initPromise = null;
    }
  }
}
