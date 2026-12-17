import { Engine, Scene, FreeCamera, Vector3, HemisphericLight, MeshBuilder, StandardMaterial, Color3 } from "@babylonjs/core";
import { Client } from "@colyseus/sdk";
import { CHUNK_SIZE, type ChunkRequest } from "@game/shared";

const canvas = document.getElementById("renderCanvas") as HTMLCanvasElement | null;
if (!canvas) {
  throw new Error("Не найден элемент <canvas id='renderCanvas'> в index.html!");
}

const engine = new Engine(canvas, true);
const scene = new Scene(engine);


// Свободная камера для облета (WASD + стрелки + мышь)
const camera = new FreeCamera("cam", new Vector3(8, 12, -16), scene);
camera.setTarget(new Vector3(8, 0, 8));
camera.attachControl(canvas, true);
camera.speed = 0.5;

const light = new HemisphericLight("light", new Vector3(0, 1, 0), scene);
light.intensity = 0.9;

const tileMat = new StandardMaterial("tileMat", scene);
tileMat.diffuseColor = new Color3(0.3, 0.7, 0.4);

// Отрисовка массива высот чанка, полученного с сервера
function renderHeights(heights: Float32Array) {
  scene.meshes.slice().forEach((m) => m.dispose());

  for (let x = 0; x < CHUNK_SIZE; x++) {
    for (let z = 0; z < CHUNK_SIZE; z++) {
      const box = MeshBuilder.CreateBox(`tile_${x}_${z}`, { size: 0.95 }, scene);
      box.material = tileMat;
      box.position.set(x, heights[x * CHUNK_SIZE + z], z);
    }
  }
}

const client = new Client("ws://localhost:2567");

async function connect() {
  try {
    const room = await client.joinOrCreate("world");
    console.log("Подключено к комнате world");

    room.onMessage("chunk_data", (bytes: Uint8Array) => {
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      renderHeights(new Float32Array(buffer));
    });

    const req: ChunkRequest = { x: 0, z: 0 };
    room.send("get_chunk", req);

    room.onLeave(() => {
      console.log("Сервер перезагружается, реконнект...");
      setTimeout(connect, 300);
    });
  } catch {
    setTimeout(connect, 300);
  }
}

connect();

engine.runRenderLoop(() => {
  scene.render();
});

window.addEventListener("resize", () => {
  engine.resize();
});
