import { defineConfig } from "vite";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@game/shared": path.resolve(__dirname, "../shared/src/index.ts")
    },
    dedupe: ["@babylonjs/core"]
  },
  optimizeDeps: {
    include: ["@babylonjs/core"]
  },
  server: {
    port: 5173
  }
});
