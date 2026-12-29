import { Room, type Client } from "colyseus";
import { Schema, type } from "@colyseus/schema";
import { CHUNK_HEIGHT_BLOCKS, CHUNK_SIZE, VOXEL_SIZE, VOXELS_PER_BLOCK, type ChunkBatchRequest, type ChunkRequest, type VoxelDeltaPacket, type VoxelEditRequest } from "@game/shared";
import { applyServerVoxelEdit, isWorldVoxelSolid } from "./WorldGen.ts";
import { canPlayerSeeTarget, type ServerPlayerPos } from "./PlayerPos.ts";
import { ChunkManager } from "./world/ChunkManager.ts";

class WorldState extends Schema {
  @type("number") seed: number = 42;
}

export class WorldRoom extends Room<{ state: WorldState }> {
  autoDispose = false;
  private worldName = "test";
  state = new WorldState(this.worldName);

  private chunkManager = new ChunkManager(this.state.seed, this.worldName);
  private clientQueues = new Map<string, {
    generation: number;
    items: ChunkRequest[];
    inFlight: number;
    requested: Set<string>;
  }>();
  private players = new Map<string, ServerPlayerPos>();
  private lastSeenTime = new Map<string, Map<string, number>>();
  private totalSentBytes = 0;

  private async buildClientPacket(x: number, z: number, detailed: boolean, generation: number): Promise<Uint8Array> {
    const compressed = await this.chunkManager.getChunkPayload(x, z, detailed);

    const packet = new Uint8Array(13 + compressed.byteLength);
    const view = new DataView(packet.buffer);
    view.setInt32(0, x, true);
    view.setInt32(4, z, true);
    view.setUint8(8, detailed ? 1 : 0);
    view.setUint32(9, generation, true);
    packet.set(compressed, 13);

    return packet;
  }

  onCreate() {

    this.onMessage("request_chunks", (client: Client, batch: ChunkBatchRequest) => {
      if (
        !batch ||
        typeof batch.generation !== "number" ||
        !Array.isArray(batch.chunks)
      ) return;

      const current = this.clientQueues.get(client.sessionId);

      // Игнорируем устаревшие поколения.
      if (current && batch.generation < current.generation) return;

      let queue = current;

      // Новое поколение: сбрасываем старую очередь,
      // но сохраняем счётчик выполняющихся задач.
      if (!queue || batch.generation > queue.generation) {
        queue = {
          generation: batch.generation,
          items: [],
          inFlight: current?.inFlight ?? 0,
          requested: new Set<string>()
        };
        const player = this.players.get(client.sessionId);
        if (player) player.renderDistance = batch.renderDistance;
        this.clientQueues.set(client.sessionId, queue);
      }

      for (const chunk of batch.chunks) {
        const key = `${chunk.x},${chunk.z},${chunk.detailed ? 1 : 0}`;

        if (queue.requested.has(key)) continue;

        queue.requested.add(key);
        queue.items.push(chunk);
      }
    });

    this.onMessage(
      "player_move",
      (client: Client, data: { x: number; y: number; z: number; yaw: number; pitch: number; speed: number }) => {
        const player = this.players.get(client.sessionId);
        if (!player || !data) return;

        player.x = data.x;
        player.y = data.y;
        player.z = data.z;
        player.yaw = data.yaw;
        player.pitch = data.pitch;
        player.speed = data.speed;
      }
    );

    this.onMessage("edit_voxels", (client: Client, edits: VoxelEditRequest[]) => {
      const player = this.players.get(client.sessionId);
      if (!player || !Array.isArray(edits) || edits.length === 0) return;

      const dimXZ = CHUNK_SIZE * VOXELS_PER_BLOCK;
      const byChunk = new Map<string, { cx: number; cz: number; list: VoxelEditRequest[] }>();

      for (const edit of edits) {
        if (edit.vy < 1 || edit.vy >= CHUNK_HEIGHT_BLOCKS * VOXELS_PER_BLOCK) continue;

        // Античит: проверяем дистанцию от игрока до изменяемого вокселя (не дальше 7 блоков)
        const wx = edit.vx * VOXEL_SIZE;
        const wy = edit.vy * VOXEL_SIZE;
        const wz = edit.vz * VOXEL_SIZE;
        const distSq = (wx - player.x) ** 2 + (wy - (player.y + 1.5)) ** 2 + (wz - player.z) ** 2;
        if (distSq > 49) continue;

        applyServerVoxelEdit(edit.vx, edit.vy, edit.vz, edit.material);

        const cx = Math.floor(edit.vx / dimXZ);
        const cz = Math.floor(edit.vz / dimXZ);
        const key = `${cx},${cz}`;

        let bucket = byChunk.get(key);
        if (!bucket) {
          bucket = { cx, cz, list: new Array() };
          byChunk.set(key, bucket);
        }
        bucket.list.push(edit);
      }

      // Инвалидируем кеш изменённых чанков и рассылаем дельту ТОЛЬКО тем клиентам, кто видит этот чанк
      for (const [chunkKey, bucket] of byChunk.entries()) {
        this.chunkManager.invalidateChunk(bucket.cx, bucket.cz);

        const packet: VoxelDeltaPacket = {
          chunkX: bucket.cx,
          chunkZ: bucket.cz,
          version: Date.now(),
          edits: bucket.list
        };

        for (const otherClient of this.clients) {
          const otherPlayer = this.players.get(otherClient.sessionId);
          if (!otherPlayer) continue;

          const pCX = Math.floor(otherPlayer.x / CHUNK_SIZE);
          const pCZ = Math.floor(otherPlayer.z / CHUNK_SIZE);
          const maxDist = otherPlayer.renderDistance + 2;

          // Отправляем только если чанк находится в области видимости/влияния этого клиента
          if (Math.abs(bucket.cx - pCX) <= maxDist && Math.abs(bucket.cz - pCZ) <= maxDist) {
            otherClient.send("voxel_delta", packet);
          }
        }
      }
    });


    this.clock.setInterval(() => {
      for (const client of this.clients) {
        const queue = this.clientQueues.get(client.sessionId);
        if (!queue || queue.items.length === 0 || queue.inFlight >= 4) continue;

        while (queue.items.length > 0 && queue.inFlight < 4) {
          const req = queue.items.shift()!;
          const targetGen = queue.generation;
          queue.inFlight++;

          void this.buildClientPacket(req.x, req.z, Boolean(req.detailed), targetGen)
            .then((packet) => {
              const latest = this.clientQueues.get(client.sessionId);
              if (!latest || latest.generation !== targetGen) return;

              this.totalSentBytes += packet.byteLength;
              client.sendBytes("chunk_data", packet);
            })
            .catch((err) => {
              console.error(`[SERVER] Ошибка загрузки чанка [${req.x}, ${req.z}]:`, err);
            })
            .finally(() => {
              const latest = this.clientQueues.get(client.sessionId);
              if (latest) latest.inFlight = Math.max(0, latest.inFlight - 1);
            });
        }
      }
    }, 16);

    this.clock.setInterval(() => {
      this.broadcastVisiblePlayers();
    }, 50);

    this.clock.setInterval(() => {
      const mem = process.memoryUsage();
      this.broadcast("server_stats", {
        cachedChunks: this.chunkManager.cachedCount,
        totalSentBytes: this.totalSentBytes,
        rss: mem.rss,
        heapUsed: mem.heapUsed
      });
    }, 1000);
  }

  private broadcastVisiblePlayers() {
    const activeIds = new Set(this.clients.map((c) => c.sessionId));
    for (const id of this.players.keys()) {
      if (!activeIds.has(id)) {
        this.players.delete(id);
        this.lastSeenTime.delete(id);
      }
    }

    if (this.clients.length < 2) return;

    const now = Date.now();
    const GRACE_MS = 450;
    const checkSolid = (vx: number, vy: number, vz: number) =>
      isWorldVoxelSolid(vx, vy, vz, this.state.seed);

    for (const client of this.clients) {
      const observer = this.players.get(client.sessionId);
      if (!observer) continue;

      let seenMap = this.lastSeenTime.get(client.sessionId);
      if (!seenMap) {
        seenMap = new Map();
        this.lastSeenTime.set(client.sessionId, seenMap);
      }

      const visibleUpdates = new Array<Omit<ServerPlayerPos, "renderDistance">>();
      const hiddenIds = new Array<string>();

      for (const [otherId, target] of this.players.entries()) {
        if (otherId === client.sessionId) continue;

        const directSight = canPlayerSeeTarget(observer, target, checkSolid);
        if (directSight) {
          seenMap.set(otherId, now);
        }

        const lastTime = seenMap.get(otherId);
        if (lastTime !== undefined && now - lastTime <= GRACE_MS) {
          visibleUpdates.push({
            sessionId: target.sessionId,
            x: target.x,
            y: target.y,
            z: target.z,
            yaw: target.yaw,
            pitch: target.pitch,
            speed: target.speed
          });
        } else if (lastTime !== undefined) {
          seenMap.delete(otherId);
          hiddenIds.push(otherId);
        }
      }

      if (visibleUpdates.length > 0 || hiddenIds.length > 0) {
        client.send("players_sync", {
          visible: visibleUpdates,
          hidden: hiddenIds
        });
      }
    }
  }

  onJoin(client: Client) {
    this.players.set(client.sessionId, {
      sessionId: client.sessionId,
      x: 8,
      y: 40,
      z: 8,
      yaw: 0,
      pitch: 0,
      speed: 0,
      renderDistance: 6
    });
    this.lastSeenTime.set(client.sessionId, new Map());
  }

  onLeave(client: Client, consented: boolean) {
    console.log(`[SERVER] Игрок ${client.sessionId} вышел. Согласованно (consented): ${consented}`);
    this.players.delete(client.sessionId);
    this.lastSeenTime.delete(client.sessionId);
    this.clientQueues.delete(client.sessionId);

    this.broadcast("players_sync", { visible: [], hidden: [client.sessionId] });
  }

  onUncaughtException(err: Error, methodName: string) {
    console.error(`[SERVER CRASH] Ошибка в методе ${methodName}:`, err);
  }

  async onDispose() {
    await this.chunkManager.shutdown();
    this.clientQueues.clear();
    this.players.clear();
    this.lastSeenTime.clear();
  }
}
