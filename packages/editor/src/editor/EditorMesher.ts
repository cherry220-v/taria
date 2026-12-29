import {
  Scene,
  Mesh,
  VertexData,
  StandardMaterial,
  Color3,
  MeshBuilder,
  LinesMesh,
  Vector3
} from "@babylonjs/core";
import { AIR, VOXEL_SIZE } from "@game/shared";
import { EDITOR_MATERIALS, VoxelDocument } from "./VoxelDocument.ts";

export class EditorMesher {
  private modelMesh: Mesh | null = null;
  private selectionLines: LinesMesh | null = null;
  private material: StandardMaterial;
  private colorMap = new Map<number, [number, number, number][]>();

  constructor(private scene: Scene) {
    this.material = new StandardMaterial("editorVoxelMat", scene);
    this.material.diffuseColor = Color3.White();
    this.material.specularColor = new Color3(0.06, 0.06, 0.06);
    this.material.useVertexColors = true;

    for (const m of EDITOR_MATERIALS) {
      this.colorMap.set(m.id, m.rgb);
    }
  }

  public rebuild(doc: VoxelDocument) {
    this.modelMesh?.dispose(false, true);
    this.selectionLines?.dispose();

    const v = doc.current;
    const positions = new Array<number>();
    const indices = new Array<number>();
    const normals = new Array<number>();
    const colors = new Array<number>();

    const addFace = (
      p0: number[], p1: number[], p2: number[], p3: number[],
      nx: number, ny: number, nz: number,
      rgb: [number, number, number], shade: number
    ) => {
      const base = positions.length / 3;
      const pts = new Array(p0, p1, p2, p3);
      for (const p of pts) {
        positions.push(p[0], p[1], p[2]);
        normals.push(nx, ny, nz);
        colors.push(rgb[0] * shade, rgb[1] * shade, rgb[2] * shade, 1);
      }
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    };

    for (let y = 0; y < v.sizeY; y++) {
      for (let x = 0; x < v.sizeX; x++) {
        for (let z = 0; z < v.sizeZ; z++) {
          const mat = doc.getVoxel(x, y, z);
          if (mat === AIR) continue;

          const rgb = this.colorMap.get(mat) ?? [[0.6, 0.6, 0.6]];
          const x0 = x * VOXEL_SIZE;
          const y0 = y * VOXEL_SIZE;
          const z0 = z * VOXEL_SIZE;
          const x1 = x0 + VOXEL_SIZE;
          const y1 = y0 + VOXEL_SIZE;
          const z1 = z0 + VOXEL_SIZE;

          if (doc.getVoxel(x, y + 1, z) === AIR) addFace([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, this.pickVariantColor(rgb,x,y,z), 1.04);
          if (doc.getVoxel(x, y - 1, z) === AIR) addFace([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, this.pickVariantColor(rgb,x,y,z), 0.55);
          if (doc.getVoxel(x - 1, y, z) === AIR) addFace([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, this.pickVariantColor(rgb,x,y,z), 0.84);
          if (doc.getVoxel(x + 1, y, z) === AIR) addFace([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, this.pickVariantColor(rgb,x,y,z), 0.84);
          if (doc.getVoxel(x, y, z - 1) === AIR) addFace([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, this.pickVariantColor(rgb,x,y,z), 0.92);
          if (doc.getVoxel(x, y, z + 1) === AIR) addFace([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, this.pickVariantColor(rgb,x,y,z), 0.92);
        }
      }
    }

    if (indices.length > 0) {
      this.modelMesh = new Mesh("structModel", this.scene);
      const vd = new VertexData();
      vd.positions = new Float32Array(positions);
      vd.indices = indices.length > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
      vd.normals = new Float32Array(normals);
      vd.colors = new Float32Array(colors);
      vd.applyToMesh(this.modelMesh, false);
      this.modelMesh.material = this.material;
      this.modelMesh.isPickable = false;
    }

    this.rebuildSelectionOverlay(doc);
  }
  private pickVariantColor(
      palette: [number, number, number][],
      x: number,
      y: number,
      z: number
    ): [number, number, number] {
      if (palette.length === 1) return palette[0];
      let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      const idx = ((h ^ (h >>> 16)) >>> 0) % palette.length;
      return palette[idx];
    }
  public rebuildSelectionOverlay(doc: VoxelDocument) {
    this.selectionLines?.dispose();
    if (doc.selectedIndices.size === 0) return;

    const lines = new Array<Vector3[]>();
    const pad = 0.001;

    for (const idx of doc.selectedIndices) {
      const { x, y, z } = doc.coordsOf(idx);
      const x0 = x * VOXEL_SIZE - pad;
      const y0 = y * VOXEL_SIZE - pad;
      const z0 = z * VOXEL_SIZE - pad;
      const x1 = (x + 1) * VOXEL_SIZE + pad;
      const y1 = (y + 1) * VOXEL_SIZE + pad;
      const z1 = (z + 1) * VOXEL_SIZE + pad;

      lines.push(
        new Array(new Vector3(x0, y0, z0), new Vector3(x1, y0, z0)),
        new Array(new Vector3(x1, y0, z0), new Vector3(x1, y0, z1)),
        new Array(new Vector3(x1, y0, z1), new Vector3(x0, y0, z1)),
        new Array(new Vector3(x0, y0, z1), new Vector3(x0, y0, z0)),
        new Array(new Vector3(x0, y1, z0), new Vector3(x1, y1, z0)),
        new Array(new Vector3(x1, y1, z0), new Vector3(x1, y1, z1)),
        new Array(new Vector3(x1, y1, z1), new Vector3(x0, y1, z1)),
        new Array(new Vector3(x0, y1, z1), new Vector3(x0, y1, z0)),
        new Array(new Vector3(x0, y0, z0), new Vector3(x0, y1, z0)),
        new Array(new Vector3(x1, y0, z0), new Vector3(x1, y1, z0)),
        new Array(new Vector3(x1, y0, z1), new Vector3(x1, y1, z1)),
        new Array(new Vector3(x0, y0, z1), new Vector3(x0, y1, z1))
      );
    }

    this.selectionLines = MeshBuilder.CreateLineSystem("selectionOverlay", { lines }, this.scene);
    this.selectionLines.color = new Color3(0.3, 0.65, 1.0);
    this.selectionLines.isPickable = false;
  }
}
