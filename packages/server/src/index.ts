import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { WorldRoom } from "./WorldRoom.ts";

const gameServer = new Server({
  transport: new WebSocketTransport({
    maxPayload: 1024 * 1024 * 10,
    pingInterval: 5000,   // Пинг раз в 5 секунд
    pingMaxRetries: 4     // Ждать до 20 секунд перед киком за таймаут,
  })
});

gameServer.define("world", WorldRoom);
gameServer.listen(2567).then(() => {
  console.log("Colyseus сервер запущен на ws://localhost:2567");
});
