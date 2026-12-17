import {
  Engine,
  Scene,
  UniversalCamera,
  Vector3,
  HemisphericLight,
  DirectionalLight,
  Mesh,
  VertexData,
  Color3,
  Color4,
  StandardMaterial
} from "@babylonjs/core";
import { Client, type Room } from "@colyseus/sdk";
import { CHUNK_SIZE, type ChunkRequest } from "@game/shared";

const DETAIL_DISTANCE = 1;
const WORKER_COUNT = Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) - 1));

const $ = (id: string) => document.getElementById(id);
const canvas = $("renderCanvas") as HTMLCanvasElement | null;
if (!canvas) throw new Error("Не найден <canvas id='renderCanvas'>");

const engine = new Engine(canvas, true, {
  preserveDrawingBuffer: false,
  stencil: false,
  powerPreference: "high-performance"
});

const scene = new Scene(engine);

const SKY = new Color3(0.624, 0.769, 0.910);
scene.clearColor = new Color4(SKY.r, SKY.g, SKY.b, 1);
scene.fogMode = Scene.FOGMODE_LINEAR;
scene.fogColor = SKY.clone();
scene.fogStart = 45;
scene.fogEnd = 160;

const WALK_SPEED = 0.65;
const SPRINT_SPEED = 2.2;

const camera = new UniversalCamera("player", new Vector3(8, 85, 8), scene);
camera.setTarget(new Vector3(8, 70, 24));
camera.attachControl(canvas, true);
camera.minZ = 0.2;
camera.maxZ = 1000;
camera.speed = WALK_SPEED;
camera.inertia = 0.65;
camera.angularSensibility = 2200;
camera.keysUp = new Array(87, 38);
camera.keysDown = new Array(83, 40);
camera.keysLeft = new Array(65, 37);
camera.keysRight = new Array(68, 39);

const ambient = new HemisphericLight("ambient", new Vector3(0, 1, 0), scene);
ambient.intensity = 0.95;
ambient.diffuse = new Color3(0.75, 0.84, 0.93);
ambient.groundColor = new Color3(0.42, 0.36, 0.27);

const sun = new DirectionalLight("sun", new Vector3(-0.5, -1, 0.3), scene);
sun.intensity = 0.82;
sun.diffuse = new Color3(1.0, 0.95, 0.82);
sun.specular = new Color3(0.25, 0.23, 0.18);

const material = new StandardMaterial("chunks", scene);
material.diffuseColor = Color3.White();
material.specularColor = new Color3(0.04, 0.04, 0.04);
material.useVertexColors = true;
material.backFaceCulling = true;

interface WorkerResult {
  chunkX: number;
  chunkZ: number;
  maxHeight: number;
  positions: Float32Array;
  indices: Uint16Array | Uint32Array;
  normals: Float32Array;
  colors: Float32Array;
}

interface ChunkEntry {
  mesh: Mesh;
  detailed: boolean;
  triangles: number;
}

const loadedChunks = new Map<string, ChunkEntry>();
// Кеш сжатых пакетов: ключ `${x},${z},${detailed ? 1 : 0}`
const compressedCache = new Map<string, Uint8Array>();
const requestedChunks = new Set<string>();
const workerQueue = new Array<{ packetBuffer: ArrayBuffer; detailed: boolean }>();
const completedQueue = new Array<WorkerResult>();
const disposeQueue = new Array<Mesh>();

let renderDistance = Number(($("renderDistance") as HTMLInputElement)?.value || 3);
let triangles = 0;
let clientReceivedBytes = 0;
let noclip = true;
let flyUp = false;
let flyDown = false;
let isSprinting = false;
let hasSpawned = false;
let lastPhysicsTime = performance.now();

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (n < 1024) return `${Math.round(n)} Б`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1048576).toFixed(2)} МБ`;
}

function log(message: string) {
  const el = $("log");
  if (!el) return;
  const lines = el.textContent ? el.textContent.split("\n") : new Array();
  lines.unshift(`${new Date().toLocaleTimeString()} ${message}`);
  el.textContent = lines.slice(0, 40).join("\n");
}

function scheduleDisposeChunk(key: string) {
  const entry = loadedChunks.get(key);
  if (!entry) return;

  triangles = Math.max(0, triangles - entry.triangles);
  disposeQueue.push(entry.mesh);
  loadedChunks.delete(key);
}

function pruneFarChunks() {
  const centerX = Math.floor(camera.position.x / CHUNK_SIZE);
  const centerZ = Math.floor(camera.position.z / CHUNK_SIZE);
  const maxDist = renderDistance + 2;

  for (const key of loadedChunks.keys()) {
    const [cx, cz] = key.split(",").map(Number);
    if (Math.abs(cx - centerX) > maxDist || Math.abs(cz - centerZ) > maxDist) {
      scheduleDisposeChunk(key);
      compressedCache.delete(`${cx},${cz},1`);
      compressedCache.delete(`${cx},${cz},0`);
    }
  }
}

function buildChunkMesh(data: WorkerResult) {
  const { chunkX, chunkZ, maxHeight, positions, indices, normals, colors } = data;
  const key = `${chunkX},${chunkZ}`;

  const cx = Math.floor(camera.position.x / CHUNK_SIZE);
  const cz = Math.floor(camera.position.z / CHUNK_SIZE);

  if (Math.abs(chunkX - cx) > renderDistance + 2 || Math.abs(chunkZ - cz) > renderDistance + 2) {
    return;
  }

  scheduleDisposeChunk(key);

  if (indices.length === 0) return;

  const mesh = new Mesh(`chunk_${key}`, scene);
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  vertexData.colors = colors;
  vertexData.applyToMesh(mesh, false);

  mesh.material = material;
  mesh.isPickable = false;
  mesh.doNotSyncBoundingInfo = true;
  mesh.freezeWorldMatrix();

  const triCount = indices.length / 3;
  const isDetailed = Math.max(Math.abs(chunkX - cx), Math.abs(chunkZ - cz)) <= DETAIL_DISTANCE;

  loadedChunks.set(key, { mesh, detailed: isDetailed, triangles: triCount });
  triangles += triCount;

  if (!hasSpawned && chunkX === 0 && chunkZ === 0) {
    hasSpawned = true;
    const center = CHUNK_SIZE / 2;
    const safeY = Number.isFinite(maxHeight) ? maxHeight + 4.5 : 80;
    camera.position.set(center, safeY, center);
    camera.setTarget(new Vector3(center, safeY - 2, center + 10));
  }
}

const workers = Array.from({ length: WORKER_COUNT }, () => {
  const w = new Worker(new URL("./mesh-worker.ts", import.meta.url), { type: "module" });
  const state = { worker: w, busy: false };

  w.onmessage = (e: MessageEvent<WorkerResult>) => {
    state.busy = false;
    completedQueue.push(e.data);
    dispatchWorkers();
  };

  return state;
});

function dispatchWorkers() {
  for (const state of workers) {
    if (state.busy || workerQueue.length === 0) continue;
    const job = workerQueue.shift();
    if (!job) continue;

    state.busy = true;
    state.worker.postMessage(job, new Array(job.packetBuffer));
  }
}

function flushQueues() {
  for (let i = 0; i < 6 && disposeQueue.length > 0; i++) {
    disposeQueue.shift()?.dispose(false, true);
  }

  if (completedQueue.length === 0) return;

  const cx = Math.floor(camera.position.x / CHUNK_SIZE);
  const cz = Math.floor(camera.position.z / CHUNK_SIZE);
  completedQueue.sort((a, b) => {
    const da = (a.chunkX - cx) ** 2 + (a.chunkZ - cz) ** 2;
    const db = (b.chunkX - cx) ** 2 + (b.chunkZ - cz) ** 2;
    return da - db;
  });

  const deadline = performance.now() + 6;
  while (completedQueue.length > 0 && performance.now() < deadline) {
    const next = completedQueue.shift();
    if (next) buildChunkMesh(next);
  }
}

let activeRoom: Room | null = null;
let lastCenterX = NaN;
let lastCenterZ = NaN;

function updateChunksAroundCamera(force = false) {
  if (!activeRoom) return;

  const centerX = Math.floor(camera.position.x / CHUNK_SIZE);
  const centerZ = Math.floor(camera.position.z / CHUNK_SIZE);

  if (!force && centerX === lastCenterX && centerZ === lastCenterZ) return;
  lastCenterX = centerX;
  lastCenterZ = centerZ;

  pruneFarChunks();

  const toRequest = new Array<{ cx: number; cz: number; detailed: boolean; dist: number }>();

  for (let dx = -renderDistance; dx <= renderDistance; dx++) {
    for (let dz = -renderDistance; dz <= renderDistance; dz++) {
      const cx = centerX + dx;
      const cz = centerZ + dz;
      const key = `${cx},${cz}`;
      const wantDetailed = Math.max(Math.abs(dx), Math.abs(dz)) <= DETAIL_DISTANCE;
      const reqKey = `${cx},${cz},${wantDetailed ? 1 : 0}`;

      const existing = loadedChunks.get(key);
      const needsUpgrade = existing && existing.detailed !== wantDetailed;

      if ((!existing || needsUpgrade) && !requestedChunks.has(reqKey)) {
        const cached = compressedCache.get(reqKey);
        if (cached) {
          workerQueue.push({ packetBuffer: cached.slice().buffer, detailed: wantDetailed });
          dispatchWorkers();
        } else {
          requestedChunks.add(reqKey);
          toRequest.push({ cx, cz, detailed: wantDetailed, dist: dx * dx + dz * dz });
        }
      }
    }
  }

  toRequest.sort((a, b) => a.dist - b.dist);

  for (const item of toRequest) {
    const req: ChunkRequest = { x: item.cx, z: item.cz, detailed: item.detailed };
    activeRoom.send("get_chunk", req);
  }
}

setInterval(() => updateChunksAroundCamera(false), 80);

const client = new Client("ws://localhost:2567");
let isConnecting = false;

async function connect() {
  if (isConnecting) return;
  isConnecting = true;

  try {
    const room = await client.joinOrCreate("world");
    isConnecting = false;
    activeRoom = room;

    const connEl = $("connection");
    if (connEl) {
      connEl.textContent = "Связь с сервером установлена";
      connEl.style.color = "#8ee6a0";
    }
    log(`Подключено к миру. Workers: ${WORKER_COUNT}`);

    for (const key of loadedChunks.keys()) scheduleDisposeChunk(key);
    compressedCache.clear();
    requestedChunks.clear();
    workerQueue.length = 0;
    completedQueue.length = 0;
    lastCenterX = NaN;
    lastCenterZ = NaN;

    room.onMessage("chunk_data", (bytes: Uint8Array) => {
      clientReceivedBytes += bytes.byteLength;

      // Читаем заголовок 9 байт: chunkX (Int32), chunkZ (Int32), detailed (Uint8)
      const headerView = new DataView(bytes.buffer, bytes.byteOffset, 9);
      const chunkX = headerView.getInt32(0, true);
      const chunkZ = headerView.getInt32(4, true);
      const isDetailed = headerView.getUint8(8) === 1;
      const reqKey = `${chunkX},${chunkZ},${isDetailed ? 1 : 0}`;

      requestedChunks.delete(reqKey);

      const cx = Math.floor(camera.position.x / CHUNK_SIZE);
      const cz = Math.floor(camera.position.z / CHUNK_SIZE);
      if (Math.abs(chunkX - cx) > renderDistance + 2 || Math.abs(chunkZ - cz) > renderDistance + 2) {
        return;
      }
      const compressedPayload = bytes.slice(9);
      compressedCache.set(reqKey, compressedPayload);
      workerQueue.push({ packetBuffer: compressedPayload.slice().buffer, detailed: isDetailed });
      dispatchWorkers();
    });
    room.onMessage("server_stats", (stats: { rss: number; heapUsed: number }) => {
      if ($("serverRss")) $("serverRss")!.textContent = `${ fmt(stats.rss) } (Heap: ${ fmt(stats.heapUsed)
    })`;
    if ($("sentBytes")) $("sentBytes")!.textContent = fmt(clientReceivedBytes);
  });
  updateChunksAroundCamera(true);
  room.onLeave(() => {
    activeRoom = null;
    if (connEl) {
      connEl.textContent = "Реконнект к серверу...";
      connEl.style.color = "#ff9b9b";
    }
    log("Сервер перезагружается...");
    setTimeout(connect, 1000);
  });
} catch {
  isConnecting = false;
  setTimeout(connect, 1000);
}
}
connect();
window.addEventListener("keydown", (e) => {
  if (e.code === "KeyN" && !e.repeat) {
    noclip = !noclip;
    const hint = $("movementMode");
    if (hint) hint.textContent = noclip ? "NOCLIP" : "ПЕШКОМ";
    log(noclip ? "Noclip включён" : "Noclip выключен");
  }
  if (e.code === "Space") {
    e.preventDefault();
    flyUp = true;
  }
  if (e.code === "ControlLeft" || e.code === "ControlRight") {
    flyDown = true;
  }
  if (e.code === "F3") {
    e.preventDefault();
    const panel = $("panel");
    if (panel) panel.hidden = !panel.hidden;
  }
  if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
    isSprinting = true;
    camera.speed = SPRINT_SPEED;
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") flyUp = false;
  if (e.code === "ControlLeft" || e.code === "ControlRight") flyDown = false;
  if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
    isSprinting = false;
    camera.speed = WALK_SPEED;
  }
});
canvas.addEventListener("click", () => {
  canvas.requestPointerLock?.();
});
$("renderDistance")?.addEventListener("input", (e) => {
  renderDistance = Number((e.target as HTMLInputElement).value);
  if ($("distanceValue")) $("distanceValue")!.textContent = String(renderDistance);
});
$("renderDistance")?.addEventListener("change", () => {
  log(`Дальность прорисовки: ${ renderDistance }`);
  updateChunksAroundCamera(true);
});
setInterval(() => {
  let detailed = 0;
  let lod = 0;
  for (const c of loadedChunks.values()) {
    if (c.detailed) detailed++;
    else lod++;
  }
  if ($("geometry")) $("geometry")!.textContent = `${ loadedChunks.size } / ${triangles.toLocaleString("ru-RU")}`;
  if ($("lodCount")) $("lodCount")!.textContent = `${ detailed } / ${lod}`;
  if ($("queue")) $("queue")!.textContent = `${ workerQueue.length } / ${completedQueue.length}`;
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
  if ($("clientHeap")) {
    $("clientHeap")!.textContent = mem ? `${ fmt(mem.usedJSHeapSize) } / ${fmt(mem.totalJSHeapSize)}` : "—";
  }
}, 500);
engine.runRenderLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastPhysicsTime) / 1000);
  lastPhysicsTime = now;
  if (noclip) {
    const vertical = (flyUp ? 1 : 0) - (flyDown ? 1 : 0);
    if (vertical) {
      const vSpeed = isSprinting ? 28 : 10;
      camera.position.y += vertical * vSpeed * dt;
    }
  }
  flushQueues();
  scene.render();
  if ($("fps")) $("fps")!.textContent = engine.getFps().toFixed(0);
  if ($("position")) {
    const cx = Math.floor(camera.position.x / CHUNK_SIZE);
    const cz = Math.floor(camera.position.z / CHUNK_SIZE);
    $("position")!.textContent = `${ camera.position.x.toFixed(1) }, ${ camera.position.y.toFixed(1) }, ${ camera.position.z.toFixed(1) } [${ cx }, ${ cz }]`;
  }
});
window.addEventListener("resize", () => engine.resize());