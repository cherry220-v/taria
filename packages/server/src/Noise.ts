export function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x | 0, 0x1f1f1f1f)
    ^ Math.imul(y | 0, 0x5f356495)
    ^ Math.imul(z | 0, 0x6c8e9cf5);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967295;
}

function smooth01(t: number): number {
  return t * t * (3 - 2 * t);
}

export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = smooth01(x - ix), fy = smooth01(y - iy), fz = smooth01(z - iz);
  const a = hash3(ix, iy, iz), b = hash3(ix + 1, iy, iz);
  const c = hash3(ix, iy + 1, iz), d = hash3(ix + 1, iy + 1, iz);
  const e = hash3(ix, iy, iz + 1), f = hash3(ix + 1, iy, iz + 1);
  const g = hash3(ix, iy + 1, iz + 1), h = hash3(ix + 1, iy + 1, iz + 1);
  const x00 = a + (b - a) * fx, x10 = c + (d - c) * fx;
  const x01 = e + (f - e) * fx, x11 = g + (h - g) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}
