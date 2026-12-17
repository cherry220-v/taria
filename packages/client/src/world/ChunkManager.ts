import { Scene, Mesh, VertexData, StandardMaterial, Color3, Vector3 } from "@babylonjs/core";
import { AIR, CHUNK_SIZE, VOXELS_PER_BLOCK, WATER, type ChunkBatchRequest, type ChunkRequest } from "@game/shared";
import { WorkerPool, type WorkerResult } from "./WorkerPool.ts";

const DETAIL_DISTANCE = 1;

interface ChunkEntry {
  mesh: Mesh;
  detailed: boolean;
  triangles: number;
}

export class ChunkManager {
  private scene: Scene;
  private material: StandardMaterial;
  private pool: WorkerPool;

  private loadedChunks = new Map<string, ChunkEntry>();
  private collisionGrid = new Map<string, { minBlockY: number; dimY: number; voxels: Uint8Array }>()
  private compressedCache = new Map<string, Uint8Array>();
  private desiredChunks = new Set<string>();
  private desiredChunkDetails = new Map<string, boolean>();
  private completedQueue: WorkerResult[] = new Array();
  private disposeQueue: Mesh[] = new Array();

  private incomingPackets: Uint8Array[] = new Array();

  public renderDistance = 3;
  public detailDistance = DETAIL_DISTANCE;
  public triangles = 0;
  public requestGeneration = 0;

  private lastCenterX = NaN;
  private lastCenterZ = NaN;

  constructor(
    scene: Scene,
    private getCamPos: () => Vector3,
    private callbacks: {
      onLog: (msg: string) => void;
      onSpawnReady: (x: number, y: number, z: number) => void;
    }
  ) {
    this.scene = scene;

    this.material = new StandardMaterial("chunks", scene);
    this.material.diffuseColor = Color3.White();
    this.material.specularColor = new Color3(0.04, 0.04, 0.04);
    // this.material.useVertexColors = true;
    this.material.backFaceCulling = true;

    this.pool = new WorkerPool({
      onError: (msg) => this.callbacks.onLog(msg),
      onResult: (result) => {
        const resultKey = `${result.chunkX},${result.chunkZ}`;
        if (this.desiredChunks.has(resultKey) && this.desiredChunkDetails.get(resultKey) === result.detailed) {
          this.completedQueue.push(result);
        }
      },
      isJobValid: (job) => {
        const key = job.requestKey.split(",").slice(0, 2).join(",");
        const loaded = this.loadedChunks.get(key);
        return this.isRequestDesired(job.requestKey) && (!loaded || loaded.detailed !== job.detailed);
      },
      getJobDistance: (requestKey) => this.chunkDistanceSquared(requestKey)
    });
  }

  public getStats() {
    let detailed = 0;
    let lod = 0;
    for (const c of this.loadedChunks.values()) {
      if (c.detailed) detailed++;
      else lod++;
    }
    return {
      totalChunks: this.loadedChunks.size,
      triangles: this.triangles,
      detailed,
      lod,
      workerQueue: this.pool.queueLength,
      completedQueue: this.completedQueue.length,
      workerCount: this.pool.workerCount
    };
  }

  public clearAll() {
    for (const key of this.loadedChunks.keys()) {
      this.scheduleDisposeChunk(key);
    }
    this.compressedCache.clear();
    this.desiredChunks.clear();
    this.desiredChunkDetails.clear();
    this.pool.clearQueue();
    this.completedQueue.length = 0;
    this.incomingPackets.length = 0;
    this.requestGeneration++;
    this.lastCenterX = NaN;
    this.lastCenterZ = NaN;
  }
  public handleIncomingPacket(bytes: Uint8Array) {
    this.incomingPackets.push(bytes);
  }

  private processIncomingPackets() {
    for (let i = 0; i < 6 && this.incomingPackets.length > 0; i++) {
      const bytes = this.incomingPackets.shift()!;
      if (bytes.byteLength < 13) continue;

      const headerView = new DataView(bytes.buffer, bytes.byteOffset, 13);
      const chunkX = headerView.getInt32(0, true);
      const chunkZ = headerView.getInt32(4, true);
      const isDetailed = headerView.getUint8(8) === 1;
      const responseGeneration = headerView.getUint32(9, true);

      if (responseGeneration > this.requestGeneration) continue;

      const chunkKey = `${chunkX},${chunkZ}`;
      const reqKey = `${chunkKey},${isDetailed ? 1 : 0}`;

      if (!this.desiredChunks.has(chunkKey) || this.desiredChunkDetails.get(chunkKey) !== isDetailed) continue;
      const current = this.loadedChunks.get(chunkKey);
      if (current && current.detailed === isDetailed) continue;

      const payloadCopy = bytes.slice(13);
      this.compressedCache.set(reqKey, payloadCopy);

      if (!this.hasQueuedJob(reqKey)) {
        this.pool.enqueue({
          requestKey: reqKey,
          packetBuffer: payloadCopy.slice().buffer,
          detailed: isDetailed
        });
      }
    }
    this.pool.dispatch();
  }

  public updateArea(sendBatch: (batch: ChunkBatchRequest) => void, force = false) {
    const camPos = this.getCamPos();
    const centerX = Math.floor(camPos.x / CHUNK_SIZE);
    const centerZ = Math.floor(camPos.z / CHUNK_SIZE);

    if (!force && centerX === this.lastCenterX && centerZ === this.lastCenterZ) return;

    this.lastCenterX = centerX;
    this.lastCenterZ = centerZ;
    this.requestGeneration++;

    const nextDesired = new Set<string>();
    const toRequest = new Array<{ x: number; z: number; detailed: boolean; dist: number }>();

    for (let dx = -this.renderDistance; dx <= this.renderDistance; dx++) {
      for (let dz = -this.renderDistance; dz <= this.renderDistance; dz++) {
        nextDesired.add(`${centerX + dx},${centerZ + dz}`);
      }
    }

    this.desiredChunks.clear();
    this.desiredChunkDetails.clear();

    for (const key of nextDesired) {
      this.desiredChunks.add(key);
      const [x, z] = key.split(",").map(Number);
      const dx = x - centerX;
      const dz = z - centerZ;
      this.desiredChunkDetails.set(key, Math.max(Math.abs(dx), Math.abs(dz)) <= this.detailDistance);
    }

    for (const key of [...this.loadedChunks.keys()]) {
      if (!this.desiredChunks.has(key)) this.scheduleDisposeChunk(key);
    }
    for (const cacheKey of [...this.compressedCache.keys()]) {
      const key = cacheKey.split(",").slice(0, 2).join(",");
      if (!this.desiredChunks.has(key)) this.compressedCache.delete(cacheKey);
    }

    this.cancelStaleWork();

    for (const key of this.desiredChunks) {
      const [x, z] = key.split(",").map(Number);
      const dx = x - centerX;
      const dz = z - centerZ;
      const wantDetailed = this.desiredChunkDetails.get(key) ?? false;
      const reqKey = `${x},${z},${wantDetailed ? 1 : 0}`;
      const existing = this.loadedChunks.get(key);
      const alreadyCorrect = existing && existing.detailed === wantDetailed;

      if (alreadyCorrect || this.hasQueuedJob(reqKey)) continue;

      const cached = this.compressedCache.get(reqKey);
      if (cached) {
        this.pool.enqueue({
          requestKey: reqKey,
          packetBuffer: cached.slice().buffer,
          detailed: wantDetailed
        });
      } else {
        toRequest.push({ x, z, detailed: wantDetailed, dist: dx * dx + dz * dz });
      }
    }

    toRequest.sort((a, b) => a.dist - b.dist);
    const batch: ChunkBatchRequest = {
      generation: this.requestGeneration,
      chunks: toRequest.map(({ x, z, detailed }): ChunkRequest => ({ x, z, detailed }))
    };

    sendBatch(batch);
    this.pool.dispatch();
  }
  public isSolidVoxel(vx: number, vy: number, vz: number): boolean {
    const dimXZ = CHUNK_SIZE * VOXELS_PER_BLOCK; // 256
    const cx = Math.floor(vx / dimXZ);
    const cz = Math.floor(vz / dimXZ);
    const entry = this.collisionGrid.get(`${cx},${cz}`);

    if (!entry) return false;

    const ly = vy - entry.minBlockY * VOXELS_PER_BLOCK;
    if (ly < 0) return true;
    if (ly >= entry.dimY) return false;

    const lx = ((vx % dimXZ) + dimXZ) % dimXZ;
    const lz = ((vz % dimXZ) + dimXZ) % dimXZ;
    const mat = entry.voxels[ly * dimXZ * dimXZ + lx * dimXZ + lz];

    return mat !== AIR && mat !== WATER;
  }

  public flushQueues() {
    this.processIncomingPackets();
    for (let i = 0; i < 6 && this.disposeQueue.length > 0; i++) {
      this.disposeQueue.shift()?.dispose(false, true);
    }

    if (this.completedQueue.length === 0) return;

    const camPos = this.getCamPos();
    const cx = Math.floor(camPos.x / CHUNK_SIZE);
    const cz = Math.floor(camPos.z / CHUNK_SIZE);

    this.completedQueue.sort((a, b) => {
      const da = (a.chunkX - cx) ** 2 + (a.chunkZ - cz) ** 2;
      const db = (b.chunkX - cx) ** 2 + (b.chunkZ - cz) ** 2;
      return da - db;
    });

    const deadline = performance.now() + 2.5;
    while (this.completedQueue.length > 0 && performance.now() < deadline) {
      const next = this.completedQueue.shift();
      if (next) this.buildChunkMesh(next);
    }
  }

  private chunkDistanceSquared(key: string): number {
    const [x, z] = key.split(",").map(Number);
    const camPos = this.getCamPos();
    const cx = Math.floor(camPos.x / CHUNK_SIZE);
    const cz = Math.floor(camPos.z / CHUNK_SIZE);
    return (x - cx) ** 2 + (z - cz) ** 2;
  }

  private hasQueuedJob(requestKey: string): boolean {
    return (
      this.pool.hasJob(requestKey) ||
      this.completedQueue.some((result) => result.requestKey === requestKey)
    );
  }

  private isRequestDesired(requestKey: string): boolean {
    const parts = requestKey.split(",");
    const key = `${parts[0]},${parts[1]}`;
    return this.desiredChunks.has(key) && this.desiredChunkDetails.get(key) === (parts[2] === "1");
  }

  private cancelStaleWork() {
    for (let i = this.completedQueue.length - 1; i >= 0; i--) {
      const result = this.completedQueue[i];
      const key = `${result.chunkX},${result.chunkZ}`;
      if (!this.desiredChunks.has(key) || this.desiredChunkDetails.get(key) !== result.detailed) {
        this.completedQueue.splice(i, 1);
      }
    }
    this.incomingPackets = this.incomingPackets.filter((bytes) => {
      if (bytes.byteLength < 13) return false;
      const view = new DataView(bytes.buffer, bytes.byteOffset, 13);
      const key = `${view.getInt32(0, true)},${view.getInt32(4, true)}`;
      const isDetailed = view.getUint8(8) === 1;
      return this.desiredChunks.has(key) && this.desiredChunkDetails.get(key) === isDetailed;
    });

    this.pool.cancelStale((reqKey) => this.isRequestDesired(reqKey));
  }

  private scheduleDisposeChunk(key: string) {
    const entry = this.loadedChunks.get(key);
    if (!entry) return;

    this.triangles = Math.max(0, this.triangles - entry.triangles);
    this.disposeQueue.push(entry.mesh);
    this.loadedChunks.delete(key);
  }

  private buildChunkMesh(data: WorkerResult) {
    const { requestKey, detailed, chunkX, chunkZ, maxHeight, positions, indices, normals, colors } = data;
    const key = `${chunkX},${chunkZ}`;

    if (
      !this.desiredChunks.has(key) ||
      this.desiredChunkDetails.get(key) !== detailed ||
      requestKey.split(",").slice(0, 2).join(",") !== key
    ) {
      return;
    }
    if (data.detailed && data.voxels) {
      this.collisionGrid.set(key, {
        minBlockY: data.minBlockY,
        dimY: data.dimY,
        voxels: data.voxels
      });
    }
    this.scheduleDisposeChunk(key);
    if (indices.length === 0) return;

    const mesh = new Mesh(`chunk_${key}`, this.scene);
    const vertexData = new VertexData();
    vertexData.positions = positions;
    vertexData.indices = indices;
    vertexData.normals = normals;
    vertexData.colors = colors;
    vertexData.applyToMesh(mesh, false);

    mesh.material = this.material;
    mesh.isPickable = false;
    mesh.doNotSyncBoundingInfo = true;
    mesh.freezeWorldMatrix();

    const triCount = indices.length / 3;
    this.loadedChunks.set(key, { mesh, detailed, triangles: triCount });
    this.triangles += triCount;

    if (chunkX === 0 && chunkZ === 0) {
      const center = CHUNK_SIZE / 2;
      const safeY = Number.isFinite(maxHeight) ? maxHeight + 4.5 : 80;
      this.callbacks.onSpawnReady(center, safeY, center);
    }
  }
}