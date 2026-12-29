import { type BuiltGeometry } from "./mesher/GreedyMesher.ts";
import { type DecodedBlockGroupPayload } from "./mesh-worker.ts";

export interface WorkerResult {
  requestKey: string;
  detailed: boolean;
  meshOnly?: boolean;
  maskRevision?: number;
  chunkX: number;
  chunkZ: number;
  minBlockY: number;
  maxHeight: number;
  lodGeometry: BuiltGeometry | null;
  blockGroups: Array<DecodedBlockGroupPayload> | null;
}

export interface WorkerJob {
  requestKey: string;
  packetBuffer: ArrayBuffer;
  detailed: boolean;

  meshOnly?: boolean;
  maskedBlocks?: number[];
  maskRevision?: number;
}


interface WorkerState {
  worker: Worker;
  busy: boolean;
  requestKey: string | null;
}

export class WorkerPool {
  private workers = new Array<WorkerState>();
  private queue = new Array<WorkerJob>();
  public readonly workerCount: number;

  constructor(
    private callbacks: {
      onResult: (result: WorkerResult) => void;
      onError: (msg: string) => void;
      isJobValid: (job: WorkerJob) => boolean;
      getJobDistance: (requestKey: string) => number;
    }
  ) {
    this.workerCount = Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < this.workerCount; i++) {
      this.workers.push(this.createWorkerState());
    }
  }

  private createWorkerState(): WorkerState {
    const worker = new Worker(new URL("./mesh-worker.ts", import.meta.url), { type: "module" });
    const state: WorkerState = { worker, busy: false, requestKey: null };

    worker.onmessage = (event: MessageEvent<WorkerResult>) => {
      state.busy = false;
      state.requestKey = null;
      this.callbacks.onResult(event.data);
      this.dispatch();
    };

    worker.onerror = () => {
      this.callbacks.onError("Worker обработки чанка перезапущен после ошибки");
      this.replaceWorkerState(state);
      this.dispatch();
    };

    return state;
  }

  private replaceWorkerState(state: WorkerState) {
    const index = this.workers.indexOf(state);
    state.worker.terminate();
    if (index >= 0) this.workers[index] = this.createWorkerState();
  }

  public hasJob(requestKey: string): boolean {
    return (
      this.queue.some((job) => job.requestKey === requestKey) ||
      this.workers.some((state) => state.busy && state.requestKey === requestKey)
    );
  }

  public enqueue(job: WorkerJob) {
    if (!this.hasJob(job.requestKey)) {
      this.queue.push(job);
    }
  }

  public clearQueue() {
    this.queue.length = 0;
  }

  public get queueLength(): number {
    return this.queue.length;
  }

  public cancelStale(isDesired: (requestKey: string) => boolean) {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (!isDesired(this.queue[i].requestKey)) {
        this.queue.splice(i, 1);
      }
    }

    for (const state of new Array(...this.workers)) {
      if (state.busy && state.requestKey && !isDesired(state.requestKey)) {
        this.replaceWorkerState(state);
      }
    }
  }

  public dispatch() {
    this.queue.sort(
      (a, b) => this.callbacks.getJobDistance(a.requestKey) - this.callbacks.getJobDistance(b.requestKey)
    );

    for (const state of this.workers) {
      if (state.busy) continue;

      const jobIndex = this.queue.findIndex((job) => this.callbacks.isJobValid(job));
      if (jobIndex < 0) continue;

      const [job] = this.queue.splice(jobIndex, 1);
      if (!job) continue;

      state.busy = true;
      state.requestKey = job.requestKey;
      state.worker.postMessage(job, new Array(job.packetBuffer));
    }
  }
}
