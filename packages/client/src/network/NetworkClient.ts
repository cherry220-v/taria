import { Client, type Room } from "@colyseus/sdk";
import { type ChunkBatchRequest, type VoxelDeltaPacket, type VoxelEditRequest } from "@game/shared";

export interface ServerStats {
  rss: number;
  heapUsed: number;
}

export interface RemotePlayerPayload {
  sessionId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
}

export class NetworkClient {
  private client = new Client("ws://localhost:2567");
  private room: Room | null = null;
  private isConnecting = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  public receivedBytes = 0;

  constructor(
    private callbacks: {
      onConnected: () => void;
      onDisconnected: () => void;
      onChunkData: (bytes: Uint8Array) => void;
      onVoxelDelta: (packet: VoxelDeltaPacket) => void;
      onServerStats: (stats: ServerStats) => void;
      onPlayerUpdate: (data: RemotePlayerPayload) => void;
      onPlayerLeave: (sessionId: string) => void;
    }
  ) { }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null || this.isConnecting) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 1500);
  }

  public async connect() {
    if (this.isConnecting || this.room) return;
    this.isConnecting = true;

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    try {
      const room = await this.client.joinOrCreate("world");

      // Отключаем встроенный реконнект SDK в старый roomId, чтобы не плодить десятки параллельных попыток
      if (room.reconnection) {
        room.reconnection.maxRetries = 0;
      }

      this.isConnecting = false;
      this.room = room;

      room.onMessage("chunk_data", (bytes: Uint8Array) => {
        this.receivedBytes += bytes.byteLength;
        this.callbacks.onChunkData(bytes);
      });

      room.onMessage("voxel_delta", (packet: VoxelDeltaPacket) => {
        this.callbacks.onVoxelDelta(packet);
      });

      room.onMessage("server_stats", (stats: ServerStats) => {
        this.callbacks.onServerStats(stats);
      });

      room.onMessage("players_sync", (payload: { visible?: RemotePlayerPayload[]; hidden?: string[] }) => {
        if (Array.isArray(payload.visible)) {
          for (const p of payload.visible) {
            if (p.sessionId === room.sessionId) continue;
            this.callbacks.onPlayerUpdate(p);
          }
        }
        if (Array.isArray(payload.hidden)) {
          for (const hiddenId of payload.hidden) {
            if (hiddenId === room.sessionId) continue;
            this.callbacks.onPlayerLeave(hiddenId);
          }
        }
      });


      room.onLeave(() => {
        if (this.room === room) {
          this.room = null;
        }
        this.callbacks.onDisconnected();
        this.scheduleReconnect();
      });

      this.callbacks.onConnected();
    } catch {
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  public requestChunkBatch(batch: ChunkBatchRequest) {
    this.room?.send("request_chunks", batch);
  }

  public sendEditVoxels(edits: VoxelEditRequest[]) {
    this.room?.send("edit_voxels", edits);
  }

  public sendPlayerMove(data: { x: number; y: number; z: number; yaw: number; pitch: number; speed: number }) {
    this.room?.send("player_move", data);
  }
}
