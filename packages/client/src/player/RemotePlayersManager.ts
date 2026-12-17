import { Scene, Vector3 } from "@babylonjs/core";
import { SoldierModel } from "./SoldierModel.ts";
import { type RemotePlayerPayload } from "../network/NetworkClient.ts";

interface RemoteEntry {
  model: SoldierModel;
  currentPos: Vector3;
  targetPos: Vector3;
  yaw: number;
  pitch: number;
  speed: number;
}

export class RemotePlayersManager {
  private players = new Map<string, RemoteEntry>();

  constructor(private scene: Scene) {}
  public addPlayer(sessionId: string, state: any) {
    this.upsertPlayer({
      sessionId,
      x: state.x,
      y: state.y,
      z: state.z,
      yaw: state.yaw,
      pitch: state.pitch,
      speed: state.speed
    });
  }

  public upsertPlayer(data: RemotePlayerPayload) {
    const existing = this.players.get(data.sessionId);

    if (!existing) {
      const model = new SoldierModel(this.scene, `player_${data.sessionId}`);
      const startPos = new Vector3(data.x, data.y, data.z);
      this.players.set(data.sessionId, {
        model,
        currentPos: startPos.clone(),
        targetPos: startPos,
        yaw: data.yaw,
        pitch: data.pitch,
        speed: data.speed
      });
      return;
    }

    existing.targetPos.set(data.x, data.y, data.z);
    existing.yaw = data.yaw;
    existing.pitch = data.pitch;
    existing.speed = data.speed;
  }

  public removePlayer(sessionId: string) {
    const entry = this.players.get(sessionId);
    if (!entry) return;
    entry.model.dispose();
    this.players.delete(sessionId);
  }

  public clear() {
    for (const entry of this.players.values()) entry.model.dispose();
    this.players.clear();
  }

  public update(dt: number) {
    const lerpFactor = 1 - Math.exp(-15 * dt);

    for (const entry of this.players.values()) {
      Vector3.LerpToRef(entry.currentPos, entry.targetPos, lerpFactor, entry.currentPos);
      entry.model.update(entry.currentPos, entry.yaw, entry.pitch, entry.speed, dt);
    }
  }
}
