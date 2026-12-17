import { Room, type Client } from "colyseus";
import { Schema, type } from "@colyseus/schema";
import { type ChunkBatchRequest, type ChunkRequest } from "@game/shared";
import { isWorldVoxelSolid } from "./WorldGen.ts";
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
  private clientQueues = new Map<string, { generation: number; items: ChunkRequest[]; inFlight: number }>();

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
      if (!batch || typeof batch.generation !== "number" || !Array.isArray(batch.chunks)) return;

      const current = this.clientQueues.get(client.sessionId);
      if (current && batch.generation < current.generation) return;

      this.clientQueues.set(client.sessionId, {
        generation: batch.generation,
        items: [...batch.chunks],
        inFlight: current?.inFlight ?? 0
      });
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
