import {
  Engine,
  Scene,
  HemisphericLight,
  DirectionalLight,
  Color3,
  Color4,
  Vector3
} from "@babylonjs/core";

export class GameEngine {
  public readonly canvas: HTMLCanvasElement;
  public readonly engine: Engine;
  public readonly scene: Scene;

  constructor(canvasId = "renderCanvas") {
    const el = document.getElementById(canvasId) as HTMLCanvasElement | null;
    if (!el) throw new Error(`Не найден <canvas id="${canvasId}">`);
    this.canvas = el;

    this.engine = new Engine(this.canvas, true, {
      preserveDrawingBuffer: false,
      stencil: false,
      powerPreference: "high-performance"
    });

    this.scene = new Scene(this.engine);
    this.setupEnvironment();
    this.setupLights();

    window.addEventListener("resize", () => this.engine.resize());
  }

  private setupEnvironment() {
    const sky = new Color3(0.624, 0.769, 0.910);
    this.scene.clearColor = new Color4(0.45, 0.62, 0.80, 1);
    this.scene.fogColor = new Color3(0.45, 0.62, 0.80);
    // this.scene.fogMode = Scene.FOGMODE_LINEAR;
    // this.scene.fogColor = sky.clone();
    // this.scene.fogStart = 45;
    // this.scene.fogEnd = 160;
  }

  private setupLights() {
    const ambient = new HemisphericLight("ambient", new Vector3(0, 1, 0), this.scene);
    ambient.intensity = 0.95;
    ambient.diffuse = new Color3(0.75, 0.84, 0.93);
    ambient.groundColor = new Color3(0.42, 0.36, 0.27);
    ambient.specular = Color3.Black();

    const sun = new DirectionalLight("sun", new Vector3(-0.5, -1, 0.3), this.scene);
    sun.intensity = 0.82;
    sun.diffuse = new Color3(1.0, 0.95, 0.82);
    sun.specular = Color3.Black();
  }
}
