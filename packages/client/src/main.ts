import { GameEngine } from "./core/GameEngine.ts";
import { PlayerController } from "./player/PlayerController.ts";
import { ChunkManager } from "./world/ChunkManager.ts";
import { NetworkClient } from "./network/NetworkClient.ts";
import { DebugHUD } from "./ui/DebugHUD.ts";
import { RemotePlayersManager } from "./player/RemotePlayersManager.ts";
import { VoxelInteractor } from "./player/VoxelInteractor.ts";
import { PauseMenu } from "./ui/PauseMenu.ts";

const game = new GameEngine("renderCanvas");

const hud = new DebugHUD((newDistance) => {
  chunkManager.renderDistance = newDistance;
  chunkManager.updateArea((batch) => net.requestChunkBatch(batch), true);
},
(newDistance) => {
  chunkManager.detailDistance = newDistance;
  chunkManager.updateArea((batch) => net.requestChunkBatch(batch), true);
}
);

const player = new PlayerController(game.scene, game.canvas, (noclip) => {
  hud.setMovementMode(noclip);
});

const interactor = new VoxelInteractor(
  game.scene,
  game.canvas,
  player.camera,
  () => player.getBounds(),
  (edits) => {
    const byChunk = new Map<string, { cx: number; cz: number; list: typeof edits }>();
    for (const edit of edits) {
      const cx = Math.floor(edit.vx / 256);
      const cz = Math.floor(edit.vz / 256);
      const key = `${cx},${cz}`;
      let bucket = byChunk.get(key);
      if (!bucket) {
        bucket = { cx, cz, list: new Array() };
        byChunk.set(key, bucket);
      }
      bucket.list.push(edit);
    }

    for (const bucket of byChunk.values()) {
      chunkManager.applyVoxelDelta({ chunkX: bucket.cx, chunkZ: bucket.cz, version: Date.now(), edits: bucket.list });
    }
    net.sendEditVoxels(edits);
  }
);

const remotePlayers = new RemotePlayersManager(game.scene);
const chunkManager = new ChunkManager(
  game.scene,
  () => player.camera.position,
  {
    onLog: (msg) => hud.log(msg),
    onSpawnReady: (x, y, z) => player.tryInitialSpawn(x, y, z)
  }
);
chunkManager.renderDistance = hud.getInitialRenderDistance();

const net = new NetworkClient({
  onConnected: () => {
    hud.setConnectionStatus(true, "Связь с сервером установлена");
    hud.log(`Подключено к миру. Workers: ${chunkManager.getStats().workerCount}`);
    chunkManager.clearAll();
    remotePlayers.clear();
    chunkManager.updateArea((batch) => net.requestChunkBatch(batch), true);
  },
  onDisconnected: (code?: number) => {
    hud.setConnectionStatus(false, "Реконнект к серверу...");
    hud.log(`Отключено (код: ${code ?? "?"}). Переподключение...`);
    remotePlayers.clear();
  },
  onChunkData: (bytes) => {
    chunkManager.handleIncomingPacket(bytes);
  },
  onVoxelDelta: (packet) => {
    chunkManager.applyVoxelDelta(packet);
  },
  onServerStats: (stats) => {
    hud.updateServerStats(stats);
    if (document.getElementById("sentBytes")) {
      document.getElementById("sentBytes")!.textContent =
        net.receivedBytes < 1048576
          ? `${(net.receivedBytes / 1024).toFixed(1)} КБ`
          : `${(net.receivedBytes / 1048576).toFixed(2)} МБ`;
    }
  },
  onPlayerUpdate: (data) => {
    remotePlayers.upsertPlayer(data);
  },
  onPlayerLeave: (sessionId) => {
    remotePlayers.removePlayer(sessionId);
  }
});


net.connect();

setInterval(() => {
  chunkManager.updateArea((batch) => net.requestChunkBatch(batch), false);
}, 80);

setInterval(() => {
  hud.updateStats(chunkManager.getStats(), net.receivedBytes);
}, 500);

let targetFps = 60;
let lastFrameTime = performance.now();
let lastRenderTime = 0;
let lastSentState = "";
let lastNetworkSend = 0;
let currentScaling = 1.75
game.engine.setHardwareScalingLevel(currentScaling);
const pauseMenu = new PauseMenu(
  game.canvas,
  {
    renderDistance: chunkManager.renderDistance,
    detailDistance: chunkManager.detailDistance,
    scaling: currentScaling,
    fpsLimit: targetFps,
    sensitivity: 5,
    noclip: player.noclip
  },
  {
    onRenderDistanceChange: (val) => {
      chunkManager.renderDistance = val;
      chunkManager.updateArea((batch) => net.requestChunkBatch(batch), true);
    },
    onDetailDistanceChange: (val) => {
      chunkManager.detailDistance = val;
      chunkManager.updateArea((batch) => net.requestChunkBatch(batch), true);
    },
    onScalingChange: (scale) => {
      currentScaling = scale;
      game.engine.setHardwareScalingLevel(scale);
    },
    onFpsLimitChange: (fps) => {
      targetFps = fps;
    },
    onSensitivityChange: (sens) => {
      player.camera.angularSensibility = Math.round(5500 / sens);
    },
    onToggleNoclip: () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyN" }));
      return player.noclip;
    }
  }
);
game.engine.runRenderLoop(() => {
  const now = performance.now();

  if (targetFps > 0) {
    const minInterval = 1000 / targetFps;
    if (now - lastRenderTime < minInterval - 1) return;
  }
  lastRenderTime = now;

  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  if (!pauseMenu.opened) {
    player.update(dt, (vx, vy, vz) => chunkManager.isSolidVoxel(vx, vy, vz));
    interactor.update((vx, vy, vz) => chunkManager.isSolidVoxel(vx, vy, vz));
  }

  if (now - lastNetworkSend >= 50) {
    lastNetworkSend = now;
    const state = player.getNetworkState();
    const signature = `${state.x.toFixed(2)},${state.y.toFixed(2)},${state.z.toFixed(2)},${state.yaw.toFixed(2)},${state.pitch.toFixed(2)},${state.speed}`;
    if (signature !== lastSentState) {
      lastSentState = signature;
      net.sendPlayerMove(state);
    }
  }

  remotePlayers.update(dt);
  chunkManager.flushQueues();
  game.scene.render();

  hud.updateFrame(game.engine.getFps(), player.camera.position);
});