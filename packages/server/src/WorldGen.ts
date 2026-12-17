export function generateChunkData(chunkX: number, chunkZ: number, seed: number): Float32Array {
  const size = 16;
  const heights = new Float32Array(size * size);

  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      const worldX = chunkX * size + x;
      const worldZ = chunkZ * size + z;

      // Базовый волнистый рельеф (меняйте формулу и жмите Ctrl+S — сервер и клиент обновятся сами)
      const baseWave = Math.sin(worldX * 0.15 + seed) * Math.cos(worldZ * 0.15) * 4;
      const detail = Math.sin(worldX * 0.4 + worldZ * 0.3) * 1.2;

      heights[x * size + z] = baseWave + detail;
    }
  }

  return heights;
}
