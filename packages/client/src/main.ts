import { GameEngine } from "./core/GameEngine.ts";
import { PlayerController } from "./player/PlayerController.ts";
import { ChunkManager } from "./world/ChunkManager.ts";
import { NetworkClient } from "./network/NetworkClient.ts";
import { DebugHUD } from "./ui/DebugHUD.ts";
import { RemotePlayersManager } from "./player/RemotePlayersManager.ts";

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

let lastFrameTime = performance.now();
let lastSentState = "";
let lastNetworkSend = 0;

game.engine.runRenderLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  player.update(dt, (vx, vy, vz) => chunkManager.isSolidVoxel(vx, vy, vz));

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
