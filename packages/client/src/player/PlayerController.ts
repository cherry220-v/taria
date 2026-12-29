import { Scene, UniversalCamera, Vector3 } from "@babylonjs/core";
import { VoxelPhysics } from "./VoxelPhysics.ts";
import { SoldierModel } from "./SoldierModel.ts";

const FLY_SPEED = 0.65;
const FLY_SPRINT_SPEED = 2.2;
const WALK_SPEED_MS = 4.6;   // ~2.6 роста игрока в секунду
const SPRINT_SPEED_MS = 7.4; // Бег на Shift

export class PlayerController {
  private model: SoldierModel;
  public readonly camera: UniversalCamera;
  public readonly physics = new VoxelPhysics({
    widthVoxels: 8,
    heightVoxels: 28,
    eyeHeightVoxels: 26,
    maxStepVoxels: 6
  });

  public noclip = true;
  private feetPos = new Vector3(8, 50, 8);

  private keys = new Set<string>();
  private hasSpawned = false;

  constructor(
    scene: Scene,
    canvas: HTMLCanvasElement,
    onModeChange?: (noclip: boolean) => void
  ) {
    this.model = new SoldierModel(scene, "player_model");
    this.camera = new UniversalCamera("player", new Vector3(8, 50, 8), scene);
    this.camera.setTarget(new Vector3(8, 35, 24));
    this.camera.attachControl(canvas, true);
    this.camera.minZ = 0.15;
    this.camera.maxZ = 1000;
    this.camera.speed = FLY_SPEED;
    this.camera.inertia = 0.65;
    this.camera.angularSensibility = 2200;

    this.model.root.setEnabled(false)

    this.bindNoclipKeys();

    canvas.addEventListener("click", () => canvas.requestPointerLock?.());

    window.addEventListener("keydown", (e) => {
      this.keys.add(e.code);

      if (e.code === "KeyN" && !e.repeat) {
        this.toggleNoclip();
        onModeChange?.(this.noclip);
      }
      if (e.code === "Space") {
        e.preventDefault();
        if (!this.noclip) this.physics.jump();
      }
    });

    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
    });
  }

  private bindNoclipKeys() {
    this.camera.keysUp = this.noclip ? new Array(87, 38) : new Array();
    this.camera.keysDown = this.noclip ? new Array(83, 40) : new Array();
    this.camera.keysLeft = this.noclip ? new Array(65, 37) : new Array();
    this.camera.keysRight = this.noclip ? new Array(68, 39) : new Array();
  }

  private toggleNoclip() {
    this.noclip = !this.noclip;
    this.bindNoclipKeys();

    if (!this.noclip) {
      // Переводим позицию глаз в позицию ног для физического AABB
      this.feetPos.set(
        this.camera.position.x,
        this.camera.position.y - this.physics.eyeHeightWorld,
        this.camera.position.z
      );
      this.physics.velocityY = 0;
      this.physics.grounded = false;
    }
  }

  public tryInitialSpawn(x: number, y: number, z: number) {
    if (this.hasSpawned) return;
    this.hasSpawned = true;
    this.feetPos.set(x, y, z);
    this.camera.position.set(x, y + this.physics.eyeHeightWorld, z);
    this.camera.setTarget(new Vector3(x, y + this.physics.eyeHeightWorld - 1.5, z + 10));
  }

  public update(dt: number, isSolidVoxel: (vx: number, vy: number, vz: number) => boolean) {
    const isSprinting = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");

    if (this.noclip) {
      this.camera.speed = isSprinting ? FLY_SPRINT_SPEED : FLY_SPEED;
      const vertical = (this.keys.has("Space") ? 1 : 0) -
        (this.keys.has("ControlLeft") || this.keys.has("ControlRight") ? 1 : 0);
      if (vertical !== 0) {
        this.camera.position.y += vertical * (isSprinting ? 28 : 10) * dt;
      }
      return;
    }

    // Физическая ходьба по вокселям (Noclip выключен)
    let forwardInput = 0;
    let strafeInput = 0;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) forwardInput += 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) forwardInput -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) strafeInput += 1;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) strafeInput -= 1;

    const forward = this.camera.getDirection(Vector3.Forward());
    forward.y = 0;
    if (forward.lengthSquared() > 1e-6) forward.normalize();

    const right = new Vector3(forward.z, 0, -forward.x);

    let moveX = forward.x * forwardInput + right.x * strafeInput;
    let moveZ = forward.z * forwardInput + right.z * strafeInput;
    const len = Math.hypot(moveX, moveZ);
    if (len > 1) {
      moveX /= len;
      moveZ /= len;
    }

    const speed = isSprinting ? SPRINT_SPEED_MS : WALK_SPEED_MS;
    this.physics.step(
      this.feetPos,
      { dx: moveX * speed * dt, dz: moveZ * speed * dt },
      dt,
      isSolidVoxel
    );
    this.model.update(this.feetPos, this.camera.rotation.y, this.camera.rotation.x, speed, dt)
    this.camera.position.set(
      this.feetPos.x,
      this.feetPos.y + this.physics.eyeHeightWorld + this.physics.cameraOffsetY,
      this.feetPos.z
    );
  }

  public getBounds() {
    const halfW = (this.physics.dims.widthVoxels * 0.5) * (1 / 16);
    const height = this.physics.dims.heightVoxels * (1 / 16);
    const x = this.noclip ? this.camera.position.x : this.feetPos.x;
    const y = this.noclip ? this.camera.position.y - this.physics.eyeHeightWorld : this.feetPos.y;
    const z = this.noclip ? this.camera.position.z : this.feetPos.z;

    return {
      minX: x - halfW,
      maxX: x + halfW,
      minY: y,
      maxY: y + height,
      minZ: z - halfW,
      maxZ: z + halfW
    };
  }

  public getNetworkState() {
    const x = this.noclip ? this.camera.position.x : this.feetPos.x;
    const y = this.noclip ? this.camera.position.y - this.physics.eyeHeightWorld : this.feetPos.y;
    const z = this.noclip ? this.camera.position.z : this.feetPos.z;

    const isMoving =
      this.keys.has("KeyW") || this.keys.has("KeyS") ||
      this.keys.has("KeyA") || this.keys.has("KeyD") ||
      this.keys.has("ArrowUp") || this.keys.has("ArrowDown") ||
      this.keys.has("ArrowLeft") || this.keys.has("ArrowRight");

    const isSprinting = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const speed = isMoving ? (isSprinting ? 7.4 : 4.6) : 0;

    return {
      x,
      y,
      z,
      yaw: this.camera.rotation.y,
      pitch: this.camera.rotation.x,
      speed
    };
  }

}
