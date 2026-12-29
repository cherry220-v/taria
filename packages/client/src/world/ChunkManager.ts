import { Scene, Mesh, VertexData, StandardMaterial, Color3, Vector3 } from "@babylonjs/core";
import {
  AIR,
  CHUNK_SIZE,
  CHUNK_HEIGHT_BLOCKS,
  VOXELS_PER_BLOCK,
  WATER,
  VoxelGroup,
  type ChunkBatchRequest,
  type ChunkRequest,
  type VoxelDeltaPacket
} from "@game/shared";
import { WorkerPool, type WorkerResult } from "./WorkerPool.ts";
import { buildBlockGroupGeometry } from "./mesher/VoxelGroupMesher.ts";

interface ChunkEntry {
  lodMesh: Mesh | null;
  groupKeys: Array<string>;
  detailed: boolean;
  triangles: number;
  minBlockY: number;
}

export class ChunkManager {
  private scene: Scene;
  private material: StandardMaterial;
  private pool: WorkerPool;

  private loadedChunks = new Map<string, ChunkEntry>();
  private voxelGroups = new Map<string, VoxelGroup>();
  private groupMeshes = new Map<string, Mesh>();

  private maskedBlocks = new Map<string, Set<number>>();
  private remeshTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private maskRevisions = new Map<string, number>();

  private compressedCache = new Map<string, Uint8Array>();
  private desiredChunks = new Set<string>();
  private desiredChunkDetails = new Map<string, boolean>();
  private completedQueue = new Array<WorkerResult>();
  private disposeQueue = new Array<Mesh>();
  private incomingPackets = new Array<Uint8Array>();

  public renderDistance = 3;
  public detailDistance = 1;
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
    this.material.specularColor = Color3.Black();
    this.material.useVertexColors = true;
    this.material.backFaceCulling = true;

    this.pool = new WorkerPool({
      onError: (msg) => this.callbacks.onLog(msg),

      onResult: (result) => {
        const key = `${result.chunkX},${result.chunkZ}`;

        if (!this.desiredChunks.has(key)) return;
        if (this.desiredChunkDetails.get(key) !== result.detailed) return;

        if (result.meshOnly) {
          const currentRevision = this.maskRevisions.get(key) ?? 0;
          if (result.maskRevision !== currentRevision) return;
        }

        this.completedQueue.push(result);
      },

      isJobValid: (job) => {
        const parts = job.requestKey.split(",");
        const key = `${parts[0]},${parts[1]}`;
        const loaded = this.loadedChunks.get(key);

        if (!this.isRequestDesired(job.requestKey)) return false;

        if (job.meshOnly) {
          return !!loaded?.detailed &&
            (job.maskRevision === (this.maskRevisions.get(key) ?? 0));
        }

        return !loaded || loaded.detailed !== job.detailed;
      },

      getJobDistance: (requestKey) => this.chunkDistanceSquared(requestKey)
    });
  }

  public isSolidVoxel(vx: number, vy: number, vz: number): boolean {
    if (vy < 0) return true;
    if (vy >= CHUNK_HEIGHT_BLOCKS * VOXELS_PER_BLOCK) return false;

    const cx = Math.floor(vx / (CHUNK_SIZE * VOXELS_PER_BLOCK));
    const cz = Math.floor(vz / (CHUNK_SIZE * VOXELS_PER_BLOCK));
    const chunk = this.loadedChunks.get(`${cx},${cz}`);

    if (!chunk || !chunk.detailed) return true;

    const bx = vx >> 4;
    const by = vy >> 4;
    const bz = vz >> 4;
    const group = this.voxelGroups.get(`${bx},${by},${bz}`);

    if (!group) return false;

    const mat = group.getVoxel(vx & 15, vy & 15, vz & 15);
    return mat !== AIR && mat !== WATER;
  }

  private getVoxelMaterial(vx: number, vy: number, vz: number): number {
    if (vy < 0 || vy >= CHUNK_HEIGHT_BLOCKS * VOXELS_PER_BLOCK) return AIR;
    const bx = vx >> 4;
    const by = vy >> 4;
    const bz = vz >> 4;
    const group = this.voxelGroups.get(`${bx},${by},${bz}`);
    if (!group) return AIR;
    return group.getVoxel(vx & 15, vy & 15, vz & 15);
  }

  public applyVoxelDelta(packet: VoxelDeltaPacket) {
    const { chunkX, chunkZ, edits } = packet;
    const chunkKey = `${chunkX},${chunkZ}`;
    const chunkEntry = this.loadedChunks.get(chunkKey);

    if (!chunkEntry || !chunkEntry.detailed) {
      this.compressedCache.delete(`${chunkX},${chunkZ},1`);
      this.compressedCache.delete(`${chunkX},${chunkZ},0`);
      return;
    }

    // Сначала исключаем изменяемые группы из общего меша.
    // Вызывается и для локальных действий, и для дельт от других игроков.
    for (const edit of edits) {
      this.activateVoxelGroup(edit.vx, edit.vy, edit.vz);
    }

    // Маскируем до изменения данных, но геометрию строим только после него.
    for (const edit of edits) this.activateVoxelGroup(edit.vx, edit.vy, edit.vz, false);

    let anyChanged = false;
    const groupsToRebuild = new Map<string, { bx: number; by: number; bz: number }>();

    const markGroup = (bx: number, by: number, bz: number) => {
      if (by < 0 || by >= CHUNK_HEIGHT_BLOCKS) return;
      const gKey = `${bx},${by},${bz}`;
      if (!groupsToRebuild.has(gKey)) {
        groupsToRebuild.set(gKey, { bx, by, bz });
      }
    };

    for (const edit of edits) {
      const bx = edit.vx >> 4;
      const by = edit.vy >> 4;
      const bz = edit.vz >> 4;
      const subX = edit.vx & 15;
      const subY = edit.vy & 15;
      const subZ = edit.vz & 15;

      const gKey = `${bx},${by},${bz}`;
      let group = this.voxelGroups.get(gKey);

      if (!group) {
        if (edit.material === AIR) continue;
        group = new VoxelGroup(
          gKey,
          bx * VOXELS_PER_BLOCK,
          by * VOXELS_PER_BLOCK,
          bz * VOXELS_PER_BLOCK,
          VOXELS_PER_BLOCK,
          VOXELS_PER_BLOCK,
          VOXELS_PER_BLOCK,
          "block",
          AIR
        );
        this.voxelGroups.set(gKey, group);
        chunkEntry.groupKeys.push(gKey);
      }

      const changed = group.setVoxel(subX, subY, subZ, edit.material);
      if (!changed) continue;

      anyChanged = true;
      markGroup(bx, by, bz);

      if (subX === 0) markGroup(bx - 1, by, bz);
      else if (subX === 15) markGroup(bx + 1, by, bz);

      if (subY === 0) markGroup(bx, by - 1, bz);
      else if (subY === 15) markGroup(bx, by + 1, bz);

      if (subZ === 0) markGroup(bx, by, bz - 1);
      else if (subZ === 15) markGroup(bx, by, bz + 1);
    }

    if (!anyChanged) return;

    // Детальный сжатый пакет оставляем неизменным как базу для worker.
    // Изменённые группы уже исключены из него через maskedBlocks.
    this.compressedCache.delete(`${chunkX},${chunkZ},0`);

    const chunksToRemesh = new Set<string>([chunkKey]);
    for (const g of groupsToRebuild.values()) {
      this.rebuildVoxelGroupMesh(g.bx, g.by, g.bz);
      chunksToRemesh.add(`${Math.floor(g.bx / CHUNK_SIZE)},${Math.floor(g.bz / CHUNK_SIZE)}`);
    }
    for (const key of chunksToRemesh) this.scheduleChunkRemesh(key);
  }

  public activateVoxelGroup(vx: number, vy: number, vz: number, buildMesh = true) {
    if (vy < 0 || vy >= CHUNK_HEIGHT_BLOCKS * VOXELS_PER_BLOCK) return;

    const blockX = Math.floor(vx / VOXELS_PER_BLOCK);
    const blockY = Math.floor(vy / VOXELS_PER_BLOCK);
    const blockZ = Math.floor(vz / VOXELS_PER_BLOCK);
    const candidates = new Set<string>();
    const add = (bx: number, by: number, bz: number) => candidates.add(`${bx},${by},${bz}`);

    add(blockX, blockY, blockZ);
    const lx = vx & 15, ly = vy & 15, lz = vz & 15;
    if (lx === 0) add(blockX - 1, blockY, blockZ);
    if (lx === 15) add(blockX + 1, blockY, blockZ);
    if (ly === 0) add(blockX, blockY - 1, blockZ);
    if (ly === 15) add(blockX, blockY + 1, blockZ);
    if (lz === 0) add(blockX, blockY, blockZ - 1);
    if (lz === 15) add(blockX, blockY, blockZ + 1);

    const chunksToRemesh = new Set<string>();
    for (const gKey of candidates) {
      const [worldBX, worldBY, worldBZ] = gKey.split(',').map(Number);
      const cx = Math.floor(worldBX / CHUNK_SIZE);
      const cz = Math.floor(worldBZ / CHUNK_SIZE);
      const chunkKey = `${cx},${cz}`;
      const entry = this.loadedChunks.get(chunkKey);
      if (!entry || !entry.detailed) continue;

      const localBX = worldBX - cx * CHUNK_SIZE;
      const localBZ = worldBZ - cz * CHUNK_SIZE;
      const localBY = worldBY - entry.minBlockY;
      if (localBY < 0 || localBY >= CHUNK_HEIGHT_BLOCKS) continue;

      let group = this.voxelGroups.get(gKey);
      if (!group) {
        group = new VoxelGroup(
          gKey,
          worldBX * VOXELS_PER_BLOCK,
          worldBY * VOXELS_PER_BLOCK,
          worldBZ * VOXELS_PER_BLOCK,
          VOXELS_PER_BLOCK, VOXELS_PER_BLOCK, VOXELS_PER_BLOCK,
          "air", AIR
        );
        this.voxelGroups.set(gKey, group);
        if (!entry.groupKeys.includes(gKey)) entry.groupKeys.push(gKey);
      }

      let masks = this.maskedBlocks.get(chunkKey);
      if (!masks) {
        masks = new Set<number>();
        this.maskedBlocks.set(chunkKey, masks);
      }
      masks.add((localBY << 8) | (localBX << 4) | localBZ);

      if (buildMesh && !this.groupMeshes.has(gKey)) {
        this.rebuildVoxelGroupMesh(worldBX, worldBY, worldBZ);
      }
      chunksToRemesh.add(chunkKey);
    }

    if (buildMesh) {
      for (const key of chunksToRemesh) this.scheduleChunkRemesh(key);
    }
  }

  /**
   * Перестраиваем общий меш не на каждый клик,
   * а через 280 мс после последнего действия.
   */
  private scheduleChunkRemesh(chunkKey: string) {
    const oldTimer = this.remeshTimers.get(chunkKey);

    if (oldTimer) clearTimeout(oldTimer);

    const revision = (this.maskRevisions.get(chunkKey) ?? 0) + 1;
    this.maskRevisions.set(chunkKey, revision);

    const timer = setTimeout(() => {
      this.remeshTimers.delete(chunkKey);

      const entry = this.loadedChunks.get(chunkKey);
      if (!entry || !entry.detailed) return;

      const packet = this.compressedCache.get(`${chunkKey},1`);
      if (!packet) return;

      const masks = Array.from(
        this.maskedBlocks.get(chunkKey) ?? []
      );

      const requestKey = `${chunkKey},1,mesh,${revision}`;

      this.pool.enqueue({
        requestKey,
        packetBuffer: packet.slice().buffer,
        detailed: true,
        meshOnly: true,
        maskedBlocks: masks,
        maskRevision: revision
      });

      this.pool.dispatch();
    }, 280);

    this.remeshTimers.set(chunkKey, timer);
  }


  private rebuildVoxelGroupMesh(
    worldBX: number,
    worldBY: number,
    worldBZ: number
  ) {
    const gKey = `${worldBX},${worldBY},${worldBZ}`;
    const group = this.voxelGroups.get(gKey);

    const oldMesh = this.groupMeshes.get(gKey);

    if (oldMesh) {
      oldMesh.dispose(false, true);
      this.groupMeshes.delete(gKey);
    }

    if (!group) return;

    const baseVX = worldBX * VOXELS_PER_BLOCK;
    const baseVY = worldBY * VOXELS_PER_BLOCK;
    const baseVZ = worldBZ * VOXELS_PER_BLOCK;

    const PAD = VOXELS_PER_BLOCK + 2;
    const padded = new Uint8Array(PAD * PAD * PAD);
    for (let ly = -1; ly <= VOXELS_PER_BLOCK; ly++) {
      for (let lx = -1; lx <= VOXELS_PER_BLOCK; lx++) {
        for (let lz = -1; lz <= VOXELS_PER_BLOCK; lz++) {
          const material =
            lx >= 0 && lx < VOXELS_PER_BLOCK &&
            ly >= 0 && ly < VOXELS_PER_BLOCK &&
            lz >= 0 && lz < VOXELS_PER_BLOCK
              ? group.getVoxel(lx, ly, lz)
              : this.getVoxelMaterial(baseVX + lx, baseVY + ly, baseVZ + lz);
          padded[((ly + 1) * PAD + (lx + 1)) * PAD + (lz + 1)] = material;
        }
      }
    }
    const geom = buildBlockGroupGeometry(
      worldBX, worldBY, worldBZ,
      (lx, ly, lz) => padded[((ly + 1) * PAD + (lx + 1)) * PAD + (lz + 1)]
    );

    if (geom.indices.length === 0) return;

    const mesh = new Mesh(`vg_${gKey}`, this.scene);
    const vd = new VertexData();

    vd.positions = geom.positions;
    vd.indices = geom.indices;
    vd.normals = geom.normals;
    vd.colors = geom.colors;

    vd.applyToMesh(mesh, false);

    mesh.material = this.material;
    mesh.isPickable = false;
    mesh.doNotSyncBoundingInfo = true;
    mesh.freezeWorldMatrix();

    this.groupMeshes.set(gKey, mesh);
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
    for (const key of new Array(...this.loadedChunks.keys())) {
      this.scheduleDisposeChunk(key);
    }
    this.voxelGroups.clear();
    for (const m of this.groupMeshes.values()) {
      this.disposeQueue.push(m);
    }
    this.groupMeshes.clear();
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

    // Полностью рассчитываем новую область до очистки старой: иначе
    // задачи отменяются на каждой итерации обхода чанков.
    const nextDesired = new Set<string>();
    const nextDetails = new Map<string, boolean>();
    for (let dx = -this.renderDistance; dx <= this.renderDistance; dx++) {
      for (let dz = -this.renderDistance; dz <= this.renderDistance; dz++) {
        const x = centerX + dx;
        const z = centerZ + dz;
        const key = `${x},${z}`;
        nextDesired.add(key);
        nextDetails.set(key, Math.max(Math.abs(dx), Math.abs(dz)) <= this.detailDistance);
      }
    }

    this.desiredChunks = nextDesired;
    this.desiredChunkDetails = nextDetails;

    for (const key of this.loadedChunks.keys()) {
      if (!nextDesired.has(key)) this.scheduleDisposeChunk(key);
    }
    for (const cacheKey of this.compressedCache.keys()) {
      const key = cacheKey.split(",").slice(0, 2).join(",");
      if (!nextDesired.has(key)) this.compressedCache.delete(cacheKey);
    }
    this.cancelStaleWork();

    const toRequest: Array<{ x: number; z: number; detailed: boolean; dist: number }> = [];
    for (const key of nextDesired) {
      const [x, z] = key.split(",").map(Number);
      const dx = x - centerX;
      const dz = z - centerZ;
      const detailed = nextDetails.get(key) ?? false;
      const requestKey = `${x},${z},${detailed ? 1 : 0}`;
      const loaded = this.loadedChunks.get(key);
      if (loaded && loaded.detailed === detailed) continue;
      if (this.hasQueuedJob(requestKey)) continue;

      const cached = this.compressedCache.get(requestKey);
      if (cached) {
        this.pool.enqueue({ requestKey, packetBuffer: cached.slice().buffer, detailed });
      } else {
        toRequest.push({ x, z, detailed, dist: dx * dx + dz * dz });
      }
    }

    toRequest.sort((a, b) => a.dist - b.dist);
    // Ограничиваем размер пакета, но отправляем его только после полного
    // расчёта области и не дублируем запросы на каждой итерации цикла.
    for (let offset = 0; offset < toRequest.length; offset += 200) {
      sendBatch({
        generation: this.requestGeneration,
        chunks: toRequest.slice(offset, offset + 200)
          .map(({ x, z, detailed }): ChunkRequest => ({ x, z, detailed })),
        renderDistance: this.renderDistance
      });
    }
    this.pool.dispatch();
  }
  public flushQueues() {
    this.processIncomingPackets();
    for (let i = 0; i < 12 && this.disposeQueue.length > 0; i++) {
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
    const deadline = performance.now() + 3.0;
    let builtDetailed = 0;
    let builtLod = 0;

    while (this.completedQueue.length > 0) {
      const next = this.completedQueue[0];
      if (!next) break;

      if (next.detailed) {
        if (builtDetailed >= 1 || builtLod > 0) break;
        builtDetailed++;
      } else {
        if (builtLod >= 4 || builtDetailed > 0) break;
        builtLod++;
      }

      this.completedQueue.shift();
      this.buildChunkMesh(next);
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
    this.incomingPackets = this.incomingPackets.filter((bytes) => {
      if (bytes.byteLength < 13) return false;
      const view = new DataView(bytes.buffer, bytes.byteOffset, 13);
      const key = `${view.getInt32(0, true)},${view.getInt32(4, true)}`;
      const isDetailed = view.getUint8(8) === 1;
      return this.desiredChunks.has(key) && this.desiredChunkDetails.get(key) === isDetailed;
    });
    for (let i = this.completedQueue.length - 1; i >= 0; i--) {
      const result = this.completedQueue[i];
      const key = `${result.chunkX},${result.chunkZ}`;
      if (!this.desiredChunks.has(key) || this.desiredChunkDetails.get(key) !== result.detailed) {
        this.completedQueue.splice(i, 1);
      }
    }
    this.pool.cancelStale((reqKey) => this.isRequestDesired(reqKey));
  }

  private scheduleDisposeChunk(key: string) {
    const entry = this.loadedChunks.get(key);
    if (!entry) return;
    this.triangles = Math.max(0, this.triangles - entry.triangles);
    if (entry.lodMesh) {
      this.disposeQueue.push(entry.lodMesh);
    }
    for (const gKey of entry.groupKeys) {
      this.voxelGroups.delete(gKey);
      const gm = this.groupMeshes.get(gKey);
      if (gm) {
        this.disposeQueue.push(gm);
        this.groupMeshes.delete(gKey);
      }
    }
    this.loadedChunks.delete(key);
    const timer = this.remeshTimers.get(key);
    if (timer) clearTimeout(timer);
    this.remeshTimers.delete(key);
    this.maskedBlocks.delete(key);
    this.maskRevisions.delete(key);
  }

  private buildChunkMesh(data: WorkerResult) {
    const {
      requestKey,
      detailed,
      meshOnly,
      maskRevision,
      chunkX,
      chunkZ,
      minBlockY,
      maxHeight,
      lodGeometry,
      blockGroups
    } = data;

    const key = `${chunkX},${chunkZ}`;

    if (
      !this.desiredChunks.has(key) ||
      this.desiredChunkDetails.get(key) !== detailed
    ) return;

    if (meshOnly) {
      if ((this.maskRevisions.get(key) ?? 0) !== maskRevision) return;

      const entry = this.loadedChunks.get(key);
      if (!entry || !entry.detailed) return;

      if (entry.lodMesh) {
        this.triangles = Math.max(
          0,
          this.triangles - entry.lodMesh.getTotalIndices() / 3
        );

        this.disposeQueue.push(entry.lodMesh);
        entry.lodMesh = null;
      }

      if (lodGeometry && lodGeometry.indices.length > 0) {
        const mesh = new Mesh(`chunk_${key}`, this.scene);
        const vd = new VertexData();

        vd.positions = lodGeometry.positions;
        vd.indices = lodGeometry.indices;
        vd.normals = lodGeometry.normals;
        vd.colors = lodGeometry.colors;
        vd.applyToMesh(mesh, false);

        mesh.material = this.material;
        mesh.isPickable = false;
        mesh.doNotSyncBoundingInfo = true;
        mesh.freezeWorldMatrix();

        entry.lodMesh = mesh;

        const tris = lodGeometry.indices.length / 3;
        this.triangles += tris;
      }

      return;
    }

    this.scheduleDisposeChunk(key);

    let totalTris = 0;
    let lodMesh: Mesh | null = null;
    const groupKeys: string[] = [];

    // Общий меш создаётся и для LOD, и для detailed.
    if (lodGeometry && lodGeometry.indices.length > 0) {
      lodMesh = new Mesh(`chunk_${key}`, this.scene);

      const vd = new VertexData();
      vd.positions = lodGeometry.positions;
      vd.indices = lodGeometry.indices;
      vd.normals = lodGeometry.normals;
      vd.colors = lodGeometry.colors;

      vd.applyToMesh(lodMesh, false);

      lodMesh.material = this.material;
      lodMesh.isPickable = false;
      lodMesh.doNotSyncBoundingInfo = true;
      lodMesh.freezeWorldMatrix();

      totalTris = lodGeometry.indices.length / 3;
    }

    // Только данные групп. Никаких Mesh здесь!
    if (detailed && blockGroups) {
      for (const bg of blockGroups) {
        const worldBX = chunkX * CHUNK_SIZE + bg.bx;
        const worldBY = bg.worldBlockY;
        const worldBZ = chunkZ * CHUNK_SIZE + bg.bz;

        const gKey = `${worldBX},${worldBY},${worldBZ}`;

        const group = new VoxelGroup(
          gKey,
          worldBX * VOXELS_PER_BLOCK,
          worldBY * VOXELS_PER_BLOCK,
          worldBZ * VOXELS_PER_BLOCK,
          VOXELS_PER_BLOCK,
          VOXELS_PER_BLOCK,
          VOXELS_PER_BLOCK,
          "block",
          bg.uniformMaterial
        );

        if (bg.voxels) {
          group.voxels = bg.voxels;
        }

        this.voxelGroups.set(gKey, group);
        groupKeys.push(gKey);
      }
    }

    this.loadedChunks.set(key, {
      lodMesh,
      groupKeys,
      detailed,
      triangles: totalTris,
      minBlockY
    });

    this.triangles += totalTris;

    if (chunkX === 0 && chunkZ === 0) {
      const center = CHUNK_SIZE / 2;
      const safeY = Number.isFinite(maxHeight) ? maxHeight + 4.5 : 40;

      this.callbacks.onSpawnReady(center, safeY, center);
    }
  }

}