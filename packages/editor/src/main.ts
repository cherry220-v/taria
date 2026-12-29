import { EDITOR_MATERIALS, VoxelDocument } from "./editor/VoxelDocument.ts";
import { EditorViewport } from "./editor/EditorViewport.ts";
import { EditorMesher } from "./editor/EditorMesher.ts";
import { EditorTools, type EditorToolType } from "./editor/EditorTools.ts";

const $ = (id: string) => document.getElementById(id)!;

const canvas = $("editorCanvas") as HTMLCanvasElement;
const marqueeBox = $("marqueeBox");

const doc = new VoxelDocument();
const viewport = new EditorViewport(canvas);
const mesher = new EditorMesher(viewport.scene);
const tools = new EditorTools(viewport, doc, marqueeBox, () => {
  mesher.rebuildSelectionOverlay(doc);
});

// 1. Заполнение левой панели материалов
const materialList = $("materialList");
for (const mat of EDITOR_MATERIALS) {
  const item = document.createElement("div");
  item.className = "mat-item" + (mat.id === tools.activeMaterial ? " active" : "");
  const [r, g, b] = mat.rgb.map((c) => Math.round(c * 255));
  item.innerHTML = `<span class="mat-swatch" style="background: rgb(${r},${g},${b})"></span><span>${mat.name}</span>`;
  item.onclick = () => {
    tools.activeMaterial = mat.id;
    document.querySelectorAll(".mat-item").forEach((el) => el.classList.remove("active"));
    item.classList.add("active");
  };
  materialList.appendChild(item);
}

// 2. Переключение инструментов (Кисть / Выделение / Перенос)
function selectTool(tool: EditorToolType) {
  tools.activeTool = tool;
  document.querySelectorAll(".tool-btn").forEach((btn) => {
    btn.classList.toggle("active", (btn as HTMLElement).dataset.tool === tool);
  });
}

document.querySelectorAll(".tool-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    selectTool((btn as HTMLElement).dataset.tool as EditorToolType);
  });
});

// 3. Синхронизация правой панели с текущим вариантом .tstruct
function syncRightPanel() {
  const sel = $("variantSelect") as HTMLSelectElement;
  sel.innerHTML = "";
  doc.variants.forEach((_, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = `Вариант #${idx + 1}`;
    if (idx === doc.activeIndex) opt.selected = true;
    sel.appendChild(opt);
  });

  $("variantCount").textContent = String(doc.variants.length);
  const v = doc.current;
  ($("inpWeight") as HTMLInputElement).value = String(v.weight);
  ($("inpSizeX") as HTMLInputElement).value = String(v.sizeX);
  ($("inpSizeY") as HTMLInputElement).value = String(v.sizeY);
  ($("inpSizeZ") as HTMLInputElement).value = String(v.sizeZ);
  ($("inpPivotX") as HTMLInputElement).value = String(v.pivotX);
  ($("inpPivotY") as HTMLInputElement).value = String(v.pivotY);
  ($("inpPivotZ") as HTMLInputElement).value = String(v.pivotZ);
}

function refreshScene() {
  const v = doc.current;
  viewport.rebuildGuides(v.sizeX, v.sizeY, v.sizeZ, v.pivotX, v.pivotY, v.pivotZ);
  viewport.setGuidesVisibility(
    ($("chkFloorGrid") as HTMLInputElement).checked,
    ($("chkBlockBounds") as HTMLInputElement).checked,
    ($("chkPivotMarker") as HTMLInputElement).checked
  );
  mesher.rebuild(doc);
  syncRightPanel();
}

doc.onChange = () => mesher.rebuild(doc);

// Вариации
$("variantSelect").addEventListener("change", (e) => {
  doc.activeIndex = Number((e.target as HTMLSelectElement).value);
  doc.selectedIndices.clear();
  refreshScene();
});

$("btnAddVariant").onclick = () => {
  const v = doc.current;
  doc.variants.push(doc.createBlankVariant(v.sizeX, v.sizeY, v.sizeZ));
  doc.activeIndex = doc.variants.length - 1;
  doc.selectedIndices.clear();
  refreshScene();
};

$("btnCloneVariant").onclick = () => {
  const v = doc.current;
  doc.variants.push({ ...v, voxels: v.voxels.slice() });
  doc.activeIndex = doc.variants.length - 1;
  doc.selectedIndices.clear();
  refreshScene();
};

$("btnDelVariant").onclick = () => {
  if (doc.variants.length <= 1) return;
  doc.variants.splice(doc.activeIndex, 1);
  doc.activeIndex = Math.max(0, doc.activeIndex - 1);
  doc.selectedIndices.clear();
  refreshScene();
};

// Габариты, вес и Pivot
$("btnApplySize").onclick = () => {
  const nx = Math.max(1, Number(($("inpSizeX") as HTMLInputElement).value));
  const ny = Math.max(1, Number(($("inpSizeY") as HTMLInputElement).value));
  const nz = Math.max(1, Number(($("inpSizeZ") as HTMLInputElement).value));
  doc.resizeCurrent(nx, ny, nz);
  refreshScene()
};

$("inpWeight").addEventListener("change", (e) => {
  doc.current.weight = Number((e.target as HTMLInputElement).value) || 1.0;
});

for (const axis of new Array("X", "Y", "Z")) {
  $(`inpPivot${axis}`).addEventListener("change", (e) => {
    const val = Number((e.target as HTMLInputElement).value) || 0;
    if (axis === "X") doc.current.pivotX = val;
    if (axis === "Y") doc.current.pivotY = val;
    if (axis === "Z") doc.current.pivotZ = val;
    refreshScene();
  });
}

// Переключатели сетки и границ блоков 16×16×16
for (const chkId of new Array("chkFloorGrid", "chkBlockBounds", "chkPivotMarker")) {
  $(chkId).addEventListener("change", () => refreshScene());
}

// Кнопки выделения
$("btnClearSel").onclick = () => {
  doc.selectedIndices.clear();
  mesher.rebuildSelectionOverlay(doc);
};
$("btnDeleteSel").onclick = () => doc.deleteSelected();

// Экспорт / Импорт .tstruct
$("btnExport").onclick = async () => {
  try {
    const bytes = await doc.exportToTstruct();
    const blob = new Blob(new Array(bytes), { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = "structure.tstruct";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    console.error("Ошибка экспорта .tstruct:", err);
    alert("Ошибка экспорта: " + String(err));
  }
};


const fileInput = $("fileInput") as HTMLInputElement;
$("btnImport").onclick = () => fileInput.click();
fileInput.onchange = async () => {
  const file = fileInput.files?.item(0);
  if (!file) return;
  const buf = await file.arrayBuffer();
  await doc.importFromTstruct(buf);
  fileInput.value = "";
};

window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === "Digit1") selectTool("brush");
  if (e.code === "Digit2") selectTool("select");
  if (e.code === "Digit3") selectTool("move");
  if (e.code === "Escape") {
    doc.selectedIndices.clear();
    mesher.rebuildSelectionOverlay(doc);
  }
  if (e.code === "Delete" || e.code === "Backspace") doc.deleteSelected();
  if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") doc.undo();
  if (e.code === "PageUp") doc.moveSelected(0, 1, 0);
  if (e.code === "PageDown") doc.moveSelected(0, -1, 0);
});

refreshScene();
viewport.engine.runRenderLoop(() => {
  viewport.scene.render();
});
