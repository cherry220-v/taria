import { Room, type Client } from "colyseus";
import { Schema, type } from "@colyseus/schema";
import { generateChunkData } from "./WorldGen.ts";

class WorldState extends Schema {
  @type("number") seed: number = 42;
}

export class WorldRoom extends Room<{ state: WorldState }> {
  state = new WorldState();

  onCreate() {
    this.onMessage("get_chunk", (client: Client, data: { x: number; z: number }) => {
      const heights = generateChunkData(data.x, data.z, this.state.seed);
      client.sendBytes("chunk_data", new Uint8Array(heights.buffer));
    });
  }
}
