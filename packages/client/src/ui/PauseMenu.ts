import { type Scene, type Engine, type UniversalCamera } from "@babylonjs/core";

export interface PauseMenuCallbacks {
  onRenderDistanceChange: (val: number) => void;
  onDetailDistanceChange: (val: number) => void;
  onScalingChange: (scale: number) => void;
  onFpsLimitChange: (fps: number) => void;
  onSensitivityChange: (sens: number) => void;
  onToggleNoclip: () => boolean;
}

export class PauseMenu {
  private overlay: HTMLDivElement;
  private isOpen = false;
  private noclipBtn: HTMLButtonElement;

  constructor(
    private canvas: HTMLCanvasElement,
    initialValues: {
      renderDistance: number;
      detailDistance: number;
      scaling: number;
      fpsLimit: number;
      sensitivity: number;
      noclip: boolean;
    },
    private callbacks: PauseMenuCallbacks
  ) {
    this.overlay = document.createElement("div");
    Object.assign(this.overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(12, 15, 20, 0.72)",
      backdropFilter: "blur(6px)",
      display: "none",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "1000",
      fontFamily: "system-ui, -apple-system, sans-serif",
      color: "#e6ebf2"
    });

    const card = document.createElement("div");
    Object.assign(card.style, {
      width: "360px",
      background: "#1b2028",
      border: "1px solid #2e3644",
      borderRadius: "12px",
      padding: "20px",
      display: "flex",
      flexDirection: "column",
      gap: "12px",
      boxShadow: "0 16px 40px rgba(0,0,0,0.5)"
    });

    const title = document.createElement("h2");
    title.textContent = "Пауза и настройки";
    title.style.margin = "0 0 4px 0";
    title.style.fontSize = "18px";
    card.appendChild(title);

    const resumeBtn = document.createElement("button");
    resumeBtn.textContent = "Продолжить игру [ESC]";
    Object.assign(resumeBtn.style, {
      padding: "10px",
      background: "#26844b",
      border: "1px solid #32a35e",
      borderRadius: "6px",
      color: "#fff",
      fontWeight: "600",
      cursor: "pointer"
    });
    resumeBtn.onclick = () => this.closeAndLock();
    card.appendChild(resumeBtn);

    const addSlider = (
      labelText: string,
      min: number,
      max: number,
      step: number,
      initial: number,
      format: (v: number) => string,
      onChange: (v: number) => void
    ) => {
      const row = document.createElement("div");
      row.style.display = "flex";
      row.style.flexDirection = "column";
      row.style.gap = "4px";

      const head = document.createElement("div");
      head.style.display = "flex";
      head.style.justifyContent = "space-between";
      head.style.fontSize = "13px";

      const lbl = document.createElement("span");
      lbl.textContent = labelText;

      const valSpan = document.createElement("span");
      valSpan.textContent = format(initial);
      valSpan.style.color = "#63a4ff";

      head.append(lbl, valSpan);

      const input = document.createElement("input");
      input.type = "range";
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(initial);
      input.style.width = "100%";
      input.oninput = () => {
        const v = Number(input.value);
        valSpan.textContent = format(v);
        onChange(v);
      };

      row.append(head, input);
      card.appendChild(row);
    };

    addSlider("Дальность прорисовки", 2, 24, 1, initialValues.renderDistance, (v) => String(v), (v) =>
      this.callbacks.onRenderDistanceChange(v)
    );
    addSlider("Дальность детализации", 1, 6, 1, initialValues.detailDistance, (v) => String(v), (v) =>
      this.callbacks.onDetailDistanceChange(v)
    );
    addSlider("Скейлинг рендера (GPU)", 1.0, 2.5, 0.25, initialValues.scaling, (v) => v.toFixed(2) + "x", (v) =>
      this.callbacks.onScalingChange(v)
    );
    addSlider("Чувствительность мыши", 1, 15, 1, initialValues.sensitivity, (v) => String(v), (v) =>
      this.callbacks.onSensitivityChange(v)
    );

    // Выбор лимита FPS
    const fpsRow = document.createElement("div");
    fpsRow.style.display = "flex";
    fpsRow.style.justifyContent = "space-between";
    fpsRow.style.alignItems = "center";
    fpsRow.style.fontSize = "13px";

    const fpsLabel = document.createElement("span");
    fpsLabel.textContent = "Лимит FPS";

    const fpsSelect = document.createElement("select");
    Object.assign(fpsSelect.style, {
      background: "#252c37",
      border: "1px solid #353f4f",
      color: "#e6ebf2",
      padding: "5px 8px",
      borderRadius: "6px"
    });
    const fpsOptions = new Array(
      { label: "30 FPS", val: 30 },
      { label: "60 FPS", val: 60 },
      { label: "120 FPS", val: 120 },
      { label: "Без лимита", val: 0 }
    );
    for (const optData of fpsOptions) {
      const opt = document.createElement("option");
      opt.value = String(optData.val);
      opt.textContent = optData.label;
      if (optData.val === initialValues.fpsLimit) opt.selected = true;
      fpsSelect.appendChild(opt);
    }
    fpsSelect.onchange = () => this.callbacks.onFpsLimitChange(Number(fpsSelect.value));
    fpsRow.append(fpsLabel, fpsSelect);
    card.appendChild(fpsRow);

    // Кнопка Noclip
    this.noclipBtn = document.createElement("button");
    Object.assign(this.noclipBtn.style, {
      padding: "8px",
      background: "#252c37",
      border: "1px solid #353f4f",
      borderRadius: "6px",
      color: "#e6ebf2",
      cursor: "pointer"
    });
    this.updateNoclipText(initialValues.noclip);
    this.noclipBtn.onclick = () => {
      const active = this.callbacks.onToggleNoclip();
      this.updateNoclipText(active);
    };
    card.appendChild(this.noclipBtn);

    this.overlay.appendChild(card);
    document.body.appendChild(this.overlay);

    document.addEventListener("pointerlockchange", () => {
      const isLocked = document.pointerLockElement === this.canvas;
      if (!isLocked && !this.isOpen) {
        this.open();
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.code === "Escape" && this.isOpen) {
        e.preventDefault();
        this.closeAndLock();
      }
    });
  }

  public updateNoclipText(active: boolean) {
    if (this.noclipBtn) {
      this.noclipBtn.textContent = "Режим полёта (Noclip): " + (active ? "ВКЛ" : "ВЫКЛ");
    }
  }

  public open() {
    this.isOpen = true;
    this.overlay.style.display = "flex";
  }

  public closeAndLock() {
    this.isOpen = false;
    this.overlay.style.display = "none";
    this.canvas.requestPointerLock?.();
  }

  public get opened(): boolean {
    return this.isOpen;
  }
}
