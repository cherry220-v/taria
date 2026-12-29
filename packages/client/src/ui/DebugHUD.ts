import { Vector3 } from "@babylonjs/core";
import { CHUNK_SIZE } from "@game/shared";
import { type ServerStats } from "../network/NetworkClient.ts";

const $ = (id: string) => document.getElementById(id);

export class DebugHUD {
  constructor(onRenderDistanceChange: (dist: number) => void, onDetailDistanceChange: (dist: number) => void) {
    window.addEventListener("keydown", (e) => {
      if (e.code === "F3") {
        e.preventDefault();
        const panel = $("panel");
        if (panel) panel.hidden = !panel.hidden;
      }
    });

    const slider = $("renderDistance") as HTMLInputElement | null;
    slider?.addEventListener("input", () => {
      if ($("distanceValue")) $("distanceValue")!.textContent = slider.value;
    });

    const sliderD = $("detailDistance") as HTMLInputElement | null;
    sliderD?.addEventListener("input", () => {
      if ($("detailDistanceValue")) $("detailDistanceValue")!.textContent = sliderD.value;
    });

    slider?.addEventListener("change", () => {
      const val = Number(slider.value);
      this.log(`Дальность прорисовки: ${val}`);
      onRenderDistanceChange(val);
    });

    sliderD?.addEventListener("change", () => {
      const valD = Number(sliderD.value);
      this.log(`Дальность детализации чанков: ${valD}`);
      onDetailDistanceChange(valD);
    });

  }

  public getInitialRenderDistance(): number {
    return Number(($("renderDistance") as HTMLInputElement)?.value || 3);
  }

  public setConnectionStatus(connected: boolean, text: string) {
    const el = $("connection");
    if (!el) return;
    el.textContent = text;
    el.style.color = connected ? "#8ee6a0" : "#ff9b9b";
  }

  public setMovementMode(noclip: boolean) {
    const el = $("movementMode");
    if (el) el.textContent = noclip ? "NOCLIP" : "ПЕШКОМ";
    this.log(noclip ? "Noclip включён" : "Noclip выключен");
  }

  public log(message: string) {
    const el = $("log");
    if (!el) return;
    const lines = el.textContent ? el.textContent.split("\n") : new Array();
    lines.unshift(`${new Date().toLocaleTimeString()} ${message}`);
    el.textContent = lines.slice(0, 40).join("\n");
  }

  public updateFrame(fps: number, pos: Vector3) {
    if ($("fps")) $("fps")!.textContent = fps.toFixed(0);
    if ($("position")) {
      const cx = Math.floor(pos.x / CHUNK_SIZE);
      const cz = Math.floor(pos.z / CHUNK_SIZE);
      $("position")!.textContent = `${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)} [${cx}, ${cz}]`;
    }
  }

  public updateStats(
    chunkStats: {
      totalChunks: number;
      triangles: number;
      detailed: number;
      lod: number;
      workerQueue: number;
      completedQueue: number;
    },
    receivedBytes: number
  ) {
    if ($("geometry")) {
      $("geometry")!.textContent = `${chunkStats.totalChunks} / ${chunkStats.triangles.toLocaleString("ru-RU")}`;
    }
    if ($("lodCount")) {
      $("lodCount")!.textContent = `${chunkStats.detailed} / ${chunkStats.lod}`;
    }
    if ($("queue")) {
      $("queue")!.textContent = `${chunkStats.workerQueue} / ${chunkStats.completedQueue}`;
    }
    if ($("sentBytes")) {
      $("sentBytes")!.textContent = this.fmt(receivedBytes);
    }

    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
    if ($("clientHeap")) {
      $("clientHeap")!.textContent = mem ? `${this.fmt(mem.usedJSHeapSize)} / ${this.fmt(mem.totalJSHeapSize)}` : "—";
    }
  }

  public updateServerStats(stats: ServerStats) {
    if ($("serverRss")) {
      $("serverRss")!.textContent = `${this.fmt(stats.rss)} (Heap: ${this.fmt(stats.heapUsed)})`;
    }
  }

  private fmt(n: number): string {
    if (!Number.isFinite(n)) return "—";
    if (n < 1024) return `${Math.round(n)} Б`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} КБ`;
    return `${(n / 1048576).toFixed(2)} МБ`;
  }
}
