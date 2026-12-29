import { Matrix, Vector3, MeshBuilder, Mesh, StandardMaterial, Color3 } from "@babylonjs/core";
import { AIR, VOXEL_SIZE } from "@game/shared";
import { EditorViewport } from "./EditorViewport.ts";
import { VoxelDocument, EDITOR_MATERIALS } from "./VoxelDocument.ts";
export type EditorToolType = "brush" | "select" | "move";
export class EditorTools {
  public activeTool: EditorToolType = "brush";
  public activeMaterial = 1;
  private isPointerDown = false;
  private dragStartScreen = { x: 0, y: 0 };
  private movePlaneY = 0;
  private lastMoveVoxel = { x: 0, z: 0 };
  private ghostBox: Mesh;
  private ghostMat: StandardMaterial;
  private lastStrokeKey = "";
  private strokePlaneY: number | null = null;
  constructor(
    private viewport: EditorViewport,
    private doc: VoxelDocument,
    private marqueeEl: HTMLElement,
    private onSelectionChanged: () => void
  ) {
    const canvas = viewport.canvas;
    this.ghostBox = MeshBuilder.CreateBox("ghostVoxel", { size: VOXEL_SIZE * 1.02 }, viewport.scene);
    this.ghostBox.isPickable = false;
    this.ghostMat = new StandardMaterial("ghostVoxelMat", viewport.scene);
    this.ghostMat.alpha = 0.45;
    this.ghostMat.emissiveColor = new Color3(0.3, 0.7, 1.0);
    this.ghostBox.material = this.ghostMat;
    this.ghostBox.setEnabled(false);
    const getCanvasCoords = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
    };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const pos = getCanvasCoords(e);
      this.isPointerDown = true;
      this.dragStartScreen = { x: pos.x, y: pos.y };
      this.lastStrokeKey = "";
      this.strokePlaneY = null;
      if (this.activeTool === "brush") {
        this.doc.pushUndo();
        const hit = this.raycastEditor(pos.x, pos.y);
        if (hit && !e.altKey) {
          this.strokePlaneY = hit.placeY;
        }
        this.applyBrushAt(pos.x, pos.y, e.altKey);
      } else if (this.activeTool === "select") {
        this.marqueeEl.hidden = false;
        this.updateMarqueeBox(pos.x, pos.y);
      } else if (this.activeTool === "move") {
        const hit = this.raycastEditor(pos.x, pos.y);
        this.movePlaneY = hit ? hit.hitY * VOXEL_SIZE : 0;
        const groundPt = this.intersectHorizontalPlane(pos.x, pos.y, this.movePlaneY);
        if (groundPt) {
          this.lastMoveVoxel = {
            x: Math.floor(groundPt.x / VOXEL_SIZE),
            z: Math.floor(groundPt.z / VOXEL_SIZE)
          };
        }
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      const pos = getCanvasCoords(e);
      this.updateGhostPreview(pos.x, pos.y, e.altKey);
      if (!this.isPointerDown) return;
      if (this.activeTool === "brush") {
        this.applyBrushAt(pos.x, pos.y, e.altKey);
      } else if (this.activeTool === "select") {
        this.updateMarqueeBox(pos.x, pos.y);
      } else if (this.activeTool === "move") {
        const pt = this.intersectHorizontalPlane(pos.x, pos.y, this.movePlaneY);
        if (!pt) return;
        const curVX = Math.floor(pt.x / VOXEL_SIZE);
        const curVZ = Math.floor(pt.z / VOXEL_SIZE);
        const dx = curVX - this.lastMoveVoxel.x;
        const dz = curVZ - this.lastMoveVoxel.z;
        if (dx !== 0 || dz !== 0) {
          if (this.doc.moveSelected(dx, 0, dz)) {
            this.lastMoveVoxel = { x: curVX, z: curVZ };
          }
        }
      }
    });
    canvas.addEventListener("pointerleave", () => {
      this.ghostBox.setEnabled(false);
    });
    window.addEventListener("pointerup", (e) => {
      if (!this.isPointerDown || e.button !== 0) return;
      this.isPointerDown = false;
      this.strokePlaneY = null;
      this.lastStrokeKey = "";
      const pos = getCanvasCoords(e);
      if (this.activeTool === "select") {
        this.marqueeEl.hidden = true;
        const dist = Math.hypot(pos.x - this.dragStartScreen.x, pos.y - this.dragStartScreen.y);
        if (dist <= 4) {
          const hit = this.raycastEditor(pos.x, pos.y);
          if (!e.shiftKey) this.doc.selectedIndices.clear();
          if (hit && hit.hitVoxel) {
            const idx = this.doc.indexOf(hit.hitX, hit.hitY, hit.hitZ);
            if (this.doc.selectedIndices.has(idx)) {
              this.doc.selectedIndices.delete(idx);
            } else {
              this.doc.selectedIndices.add(idx);
            }
          }
        } else {
          this.selectByScreenRect(
            Math.min(this.dragStartScreen.x, pos.x),
            Math.min(this.dragStartScreen.y, pos.y),
            Math.max(this.dragStartScreen.x, pos.x),
            Math.max(this.dragStartScreen.y, pos.y),
            e.shiftKey
          );
        }
        this.onSelectionChanged();
      }
    });
  }
  private updateGhostPreview(screenX: number, screenY: number, destroyMode: boolean) {
    if (this.activeTool !== "brush") {
      this.ghostBox.setEnabled(false);
      return;
    }
    const hit = this.raycastEditor(screenX, screenY);
    if (!hit) {
      this.ghostBox.setEnabled(false);
      return;
    }
    if (destroyMode) {
      if (!hit.hitVoxel) {
        this.ghostBox.setEnabled(false);
        return;
      }
      this.ghostMat.emissiveColor = new Color3(0.95, 0.25, 0.25);
      this.ghostBox.setEnabled(true);
      this.ghostBox.position.set(
        (hit.hitX + 0.5) * VOXEL_SIZE,
        (hit.hitY + 0.5) * VOXEL_SIZE,
        (hit.hitZ + 0.5) * VOXEL_SIZE
      );
    } else {
      const targetY = this.isPointerDown && this.strokePlaneY !== null ? this.strokePlaneY : hit.placeY;
      const matDef = EDITOR_MATERIALS.find((m) => m.id === this.activeMaterial);
      if (matDef) {
        this.ghostMat.emissiveColor = new Color3(matDef.rgb[0], matDef.rgb[1], matDef.rgb[2]);
      }
      this.ghostBox.setEnabled(true);
      this.ghostBox.position.set(
        (hit.placeX + 0.5) * VOXEL_SIZE,
        (targetY + 0.5) * VOXEL_SIZE,
        (hit.placeZ + 0.5) * VOXEL_SIZE
      );
    }
  }
  private applyBrushAt(screenX: number, screenY: number, destroyMode: boolean) {
    const hit = this.raycastEditor(screenX, screenY);
    if (!hit) return;
    if (destroyMode) {
      if (!hit.hitVoxel) return;
      const key = `${ hit.hitX }, ${ hit.hitY }, ${ hit.hitZ }`;
      if (key === this.lastStrokeKey) return;
      this.lastStrokeKey = key;
      this.doc.setVoxel(hit.hitX, hit.hitY, hit.hitZ, AIR, false);
    } else {
      const targetY = this.strokePlaneY !== null ? this.strokePlaneY : hit.placeY;
      const key = `${ hit.placeX }, ${ targetY }, ${ hit.placeZ }`;
      if (key === this.lastStrokeKey) return;
      this.lastStrokeKey = key;
      this.doc.setVoxel(hit.placeX, targetY, hit.placeZ, this.activeMaterial, false);
    }
  }
  private updateMarqueeBox(curX: number, curY: number) {
    const left = Math.min(this.dragStartScreen.x, curX);
    const top = Math.min(this.dragStartScreen.y, curY);
    const width = Math.abs(curX - this.dragStartScreen.x);
    const height = Math.abs(curY - this.dragStartScreen.y);
    this.marqueeEl.style.left = left + "px";
    this.marqueeEl.style.top = top + "px";
    this.marqueeEl.style.width = width + "px";
    this.marqueeEl.style.height = height + "px";
  }
  private selectByScreenRect(minX: number, minY: number, maxX: number, maxY: number, additive: boolean) {
    if (!additive) this.doc.selectedIndices.clear();
    const v = this.doc.current;
    const engine = this.viewport.engine;
    const scene = this.viewport.scene;
    const renderW = engine.getRenderWidth();
    const renderH = engine.getRenderHeight();
    const transform = scene.getTransformMatrix();
    const vp = this.viewport.camera.viewport.toGlobal(renderW, renderH);
    for (let y = 0; y < v.sizeY; y++) {
      for (let x = 0; x < v.sizeX; x++) {
        for (let z = 0; z < v.sizeZ; z++) {
          if (this.doc.getVoxel(x, y, z) === AIR) continue;
          const worldPos = new Vector3(
            (x + 0.5) * VOXEL_SIZE,
            (y + 0.5) * VOXEL_SIZE,
            (z + 0.5) * VOXEL_SIZE
          );
          const projected = Vector3.Project(worldPos, Matrix.Identity(), transform, vp);
          if (projected.z >= 0 && projected.z <= 1) {
            if (projected.x >= minX && projected.x <= maxX && projected.y >= minY && projected.y <= maxY) {
              this.doc.selectedIndices.add(this.doc.indexOf(x, y, z));
            }
          }
        }
      }
    }
  }
  private intersectHorizontalPlane(screenX: number, screenY: number, planeY: number): Vector3 | null {
    const ray = this.viewport.scene.createPickingRay(screenX, screenY, Matrix.Identity(), this.viewport.camera);
    if (Math.abs(ray.direction.y) < 1e-5) return null;
    const t = (planeY - ray.origin.y) / ray.direction.y;
    if (t < 0) return null;
    return ray.origin.add(ray.direction.scale(t));
  }
  private raycastEditor(screenX: number, screenY: number) {
    const ray = this.viewport.scene.createPickingRay(screenX, screenY, Matrix.Identity(), this.viewport.camera);
    const v = this.doc.current;
    const step = VOXEL_SIZE * 0.25;
    let prevVX = 0;
    let prevVY = 0;
    let prevVZ = 0;
    for (let t = 0; t < 50; t += step) {
      const pt = ray.origin.add(ray.direction.scale(t));
      const vx = Math.floor(pt.x / VOXEL_SIZE);
      const vy = Math.floor(pt.y / VOXEL_SIZE);
      const vz = Math.floor(pt.z / VOXEL_SIZE);
      if (vx >= 0 && vx < v.sizeX && vy >= 0 && vy < v.sizeY && vz >= 0 && vz < v.sizeZ) {
        if (this.doc.getVoxel(vx, vy, vz) !== AIR) {
          return {
            hitVoxel: true,
            hitX: vx,
            hitY: vy,
            hitZ: vz,
            placeX: prevVX,
            placeY: prevVY,
            placeZ: prevVZ
          };
        }
      }
      if (pt.y <= 0 && ray.direction.y < 0) {
        if (vx >= 0 && vx < v.sizeX && vz >= 0 && vz < v.sizeZ) {
          return {
            hitVoxel: false,
            hitX: vx,
            hitY: 0,
            hitZ: vz,
            placeX: vx,
            placeY: 0,
            placeZ: vz
          };
        }
        return null;
      }
      prevVX = vx;
      prevVY = vy;
      prevVZ = vz;
    }
    return null;
  }
}