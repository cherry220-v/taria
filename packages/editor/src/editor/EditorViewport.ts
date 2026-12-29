import {
  Engine,
  Scene,
  ArcRotateCamera,
  Vector3,
  HemisphericLight,
  DirectionalLight,
  Color3,
  Color4,
  MeshBuilder,
  LinesMesh,
  Mesh,
  StandardMaterial
} from "@babylonjs/core";
import { VOXEL_SIZE, VOXELS_PER_BLOCK } from "@game/shared";

export class EditorViewport {
  public readonly engine: Engine;
  public readonly scene: Scene;
  public readonly camera: ArcRotateCamera;

  private floorGridMesh: LinesMesh | null = null;
  private blockBoundsMesh: LinesMesh | null = null;
  private pivotMarker: Mesh;

  constructor(public readonly canvas: HTMLCanvasElement) {
    this.engine = new Engine(canvas, true, { preserveDrawingBuffer: true });
    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.11, 0.13, 0.16, 1);

    this.camera = new ArcRotateCamera("editorCam", -Math.PI / 4, Math.PI / 3, 4.5, new Vector3(1, 1, 1), this.scene);
    this.camera.attachControl(canvas, true);
    this.camera.panningSensibility = 450;
    this.camera.wheelPrecision = 40;
    this.camera.minZ = 0.05;
    this.camera.lowerRadiusLimit = 0.4;
    this.camera.upperRadiusLimit = 40;
    this.camera.inputs.attached.pointers.buttons = new Array(1, 2);

    const hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), this.scene);
    hemi.intensity = 0.95;

    const dir = new DirectionalLight("dir", new Vector3(-0.6, -1, 0.4), this.scene);
    dir.intensity = 0.65;

    // Маркер точки опоры (Pivot)
    this.pivotMarker = MeshBuilder.CreateSphere("pivotMarker", { diameter: VOXEL_SIZE * 1.4 }, this.scene);
    const pMat = new StandardMaterial("pivotMat", this.scene);
    pMat.emissiveColor = new Color3(1, 0.35, 0.2);
    this.pivotMarker.material = pMat;
    this.pivotMarker.isPickable = false;

    window.addEventListener("resize", () => this.engine.resize());
  }

  public rebuildGuides(
    sizeX: number,
    sizeY: number,
    sizeZ: number,
    pivotX: number,
    pivotY: number,
    pivotZ: number
  ) {
    this.floorGridMesh?.dispose();
    this.blockBoundsMesh?.dispose();

    const maxX = sizeX * VOXEL_SIZE;
    const maxY = sizeY * VOXEL_SIZE;
    const maxZ = sizeZ * VOXEL_SIZE;

    const floorLines = new Array<Vector3[]>();
    for (let x = 0; x <= sizeX; x++) {
      const wx = x * VOXEL_SIZE;
      floorLines.push(new Array(new Vector3(wx, 0, 0), new Vector3(wx, 0, maxZ)));
    }
    for (let z = 0; z <= sizeZ; z++) {
      const wz = z * VOXEL_SIZE;
      floorLines.push(new Array(new Vector3(0, 0, wz), new Vector3(maxX, 0, wz)));
    }
    this.floorGridMesh = MeshBuilder.CreateLineSystem("floorGrid", { lines: floorLines }, this.scene);
    this.floorGridMesh.color = new Color3(0.28, 0.33, 0.42);
    this.floorGridMesh.isPickable = false;

    const blockLines = new Array<Vector3[]>();
    const blocksX = Math.ceil(sizeX / VOXELS_PER_BLOCK);
    const blocksY = Math.ceil(sizeY / VOXELS_PER_BLOCK);
    const blocksZ = Math.ceil(sizeZ / VOXELS_PER_BLOCK);

    for (let bx = 0; bx <= blocksX; bx++) {
      const wx = Math.min(maxX, bx * VOXELS_PER_BLOCK * VOXEL_SIZE);
      for (let by = 0; by <= blocksY; by++) {
        const wy = Math.min(maxY, by * VOXELS_PER_BLOCK * VOXEL_SIZE);
        blockLines.push(new Array(new Vector3(wx, wy, 0), new Vector3(wx, wy, maxZ)));
      }
      for (let bz = 0; bz <= blocksZ; bz++) {
        const wz = Math.min(maxZ, bz * VOXELS_PER_BLOCK * VOXEL_SIZE);
        blockLines.push(new Array(new Vector3(wx, 0, wz), new Vector3(wx, maxY, wz)));
      }
    }
    for (let by = 0; by <= blocksY; by++) {
      const wy = Math.min(maxY, by * VOXELS_PER_BLOCK * VOXEL_SIZE);
      for (let bz = 0; bz <= blocksZ; bz++) {
        const wz = Math.min(maxZ, bz * VOXELS_PER_BLOCK * VOXEL_SIZE);
        blockLines.push(new Array(new Vector3(0, wy, wz), new Vector3(maxX, wy, wz)));
      }
    }

    this.blockBoundsMesh = MeshBuilder.CreateLineSystem("blockBounds", { lines: blockLines }, this.scene);
    this.blockBoundsMesh.color = new Color3(0.95, 0.72, 0.22);
    this.blockBoundsMesh.isPickable = false;

    this.pivotMarker.position.set(
      (pivotX + 0.5) * VOXEL_SIZE,
      pivotY * VOXEL_SIZE,
      (pivotZ + 0.5) * VOXEL_SIZE
    );
  }

  public setGuidesVisibility(showFloor: boolean, showBlocks: boolean, showPivot: boolean) {
    this.floorGridMesh?.setEnabled(showFloor);
    this.blockBoundsMesh?.setEnabled(showBlocks);
    this.pivotMarker.setEnabled(showPivot);
  }
}
