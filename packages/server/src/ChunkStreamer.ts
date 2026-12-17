export interface ChunkTask {
  key: string;
  x: number;
  z: number;
  detailed: boolean;
  priority: number;
  generationId: number;
  abort: AbortController;
}

export class ClientChunkStreamer {
  public generationId = 0;
  private sent = new Map<string, boolean>();
  private activeTasks = new Map<string, ChunkTask>();
  private queue: ChunkTask[] = new Array();

  public updateArea(
    camX: number,
    camZ: number,
    dirX: number,
    dirZ: number,
    renderDistance: number,
    detailDistance: number
  ): { unloadKeys: string[] } {
    this.generationId++;
    const gen = this.generationId;

    const centerX = Math.floor(camX / 16);
    const centerZ = Math.floor(camZ / 16);
    const desired = new Map<string, { x: number; z: number; detailed: boolean; priority: number }>();

    for (let dx = -renderDistance; dx <= renderDistance; dx++) {
      for (let dz = -renderDistance; dz <= renderDistance; dz++) {
        const cx = centerX + dx;
        const cz = centerZ + dz;
        const key = `${cx},${cz}`;
        const detailed = Math.max(Math.abs(dx), Math.abs(dz)) <= detailDistance;

        const distSq = dx * dx + dz * dz;
        const forwardBias = (dx * dirX + dz * dirZ) * 2.5;
        const priority = distSq - forwardBias;

        desired.set(key, { x: cx, z: cz, detailed, priority });
      }
    }

    for (const [key, task] of this.activeTasks.entries()) {
      const next = desired.get(key);
      if (!next || next.detailed !== task.detailed) {
        task.abort.abort();
        this.activeTasks.delete(key);
      } else {
        task.generationId = gen;
        task.priority = next.priority;
      }
    }

    this.queue = this.queue.filter((t) => !t.abort.signal.aborted);

    const unloadKeys: string[] = new Array();
    for (const key of this.sent.keys()) {
      const [cx, cz] = key.split(",").map(Number);
      if (Math.abs(cx - centerX) > renderDistance + 2 || Math.abs(cz - centerZ) > renderDistance + 2) {
        this.sent.delete(key);
        unloadKeys.push(key);
      }
    }

    for (const [key, item] of desired.entries()) {
      const alreadySentDetailed = this.sent.get(key);
      if (alreadySentDetailed === item.detailed) continue;
      if (this.activeTasks.has(key)) continue;

      const task: ChunkTask = {
        key,
        x: item.x,
        z: item.z,
        detailed: item.detailed,
        priority: item.priority,
        generationId: gen,
        abort: new AbortController()
      };

      this.activeTasks.set(key, task);
      this.queue.push(task);
    }

    this.queue.sort((a, b) => a.priority - b.priority);

    return { unloadKeys };
  }

  public popNextTasks(maxCount: number): ChunkTask[] {
    const batch: ChunkTask[] = new Array();
    while (batch.length < maxCount && this.queue.length > 0) {
      const task = this.queue.shift()!;
      if (!task.abort.signal.aborted) {
        batch.push(task);
      }
    }
    return batch;
  }

  public markCompleted(task: ChunkTask): boolean {
    this.activeTasks.delete(task.key);
    if (task.abort.signal.aborted) return false;
    this.sent.set(task.key, task.detailed);
    return true;
  }
}
