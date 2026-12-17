import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { WorldRoom } from "./WorldRoom.ts";

const gameServer = new Server({
  transport: new WebSocketTransport()
});

gameServer.define("world", WorldRoom);
gameServer.listen(2567).then(() => {
  console.log("Colyseus сервер запущен на ws://localhost:2567");
});
