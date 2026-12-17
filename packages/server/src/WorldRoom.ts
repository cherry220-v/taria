import { Room, type Client } from "colyseus";
import { Schema, type } from "@colyseus/schema";
import { type ChunkRequest } from "@game/shared";
import { generatePackedChunk } from "./WorldGen.ts";
import { deflateSync } from "node:zlib";

class WorldState extends Schema {
  @type("number") seed: number = 42;
}

const MAX_CACHE_CHUNKS = 512;

export class WorldRoom extends Room<{ state: WorldState }> {
  state = new WorldState();
  private chunkCache = new Map<string, Uint8Array>();
  private totalSentBytes = 0;

  private getChunkBytes(x: number, z: number, detailed: boolean): Uint8Array {
    const key = `${x},${z},${detailed ? 1 : 0}`;
    let packet = this.chunkCache.get(key);

    if (!packet) {
      const raw = generatePackedChunk(x, z, this.state.seed, detailed);
      const compressed = deflateSync(raw, { level: 1 });

      // 9 байт заголовка: [x (Int32), z (Int32), detailed (Uint8)] + deflate-данные
      packet = new Uint8Array(9 + compressed.byteLength);
      const view = new DataView(packet.buffer);
      view.setInt32(0, x, true);
      view.setInt32(4, z, true);
      view.setUint8(8, detailed ? 1 : 0);
      packet.set(compressed, 9);

      if (this.chunkCache.size >= MAX_CACHE_CHUNKS) {
        const oldestKey = this.chunkCache.keys().next().value;
        if (oldestKey !== undefined) this.chunkCache.delete(oldestKey);
      }
      this.chunkCache.set(key, packet);
    }

    return packet;
  }

  onCreate() {
    this.onMessage("get_chunk", (client: Client, data: ChunkRequest) => {
      if (!data || typeof data.x !== "number" || typeof data.z !== "number") return;

      const bytes = this.getChunkBytes(data.x, data.z, Boolean(data.detailed));
      this.totalSentBytes += bytes.byteLength;
      client.sendBytes("chunk_data", bytes);
    });

    this.clock.setInterval(() => {
      const mem = process.memoryUsage();
      this.broadcast("server_stats", {
        cachedChunks: this.chunkCache.size,
        totalSentBytes: this.totalSentBytes,
        rss: mem.rss,
        heapUsed: mem.heapUsed
      });
    }, 1000);
  }

  onDispose() {
    this.chunkCache.clear();
  }
}
