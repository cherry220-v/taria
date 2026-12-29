import { AIR } from "./index.ts";

export interface StructureVariantInput {
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
  weight: number;
  voxels: Uint8Array;
}

export interface StructureVariantMeta {
  index: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
  weight: number;
  dataOffset: number;
  compressedLength: number;
}

export interface DecodedStructureVariant extends StructureVariantInput {
  index: number;
}

const MAGIC = 0x54535452; // "TSTR"
const VERSION = 1;
const ARCHIVE_HEADER_BYTES = 12; // magic (4) + version (2) + count (2) + reserved (4)
const VARIANT_ENTRY_BYTES = 24;  // sizeX/Y/Z (6) + pivotX/Y/Z (6) + weight (4) + offset (4) + length (4)

async function deflateBytes(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const readPromise = new Response(cs.readable).arrayBuffer();
  void writer.write(raw);
  void writer.close();
  const buf = await readPromise;
  return new Uint8Array(buf);
}

async function inflateBytes(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  const readPromise = new Response(ds.readable).arrayBuffer();
  void writer.write(compressed);
  void writer.close();
  const buf = await readPromise;
  return new Uint8Array(buf);
}


function encodeRLE(voxels: Uint8Array): Uint8Array {
  const total = voxels.length;
  // В худшем случае 3 байта на каждый воксель
  const out = new Uint8Array(total * 3 + 4);
  let ptr = 0;
  let i = 0;

  while (i < total) {
    const mat = voxels[i];
    let runLen = 1;
    while (i + runLen < total && voxels[i + runLen] === mat && runLen < 65535) {
      runLen++;
    }
    out[ptr++] = runLen & 0xff;
    out[ptr++] = (runLen >> 8) & 0xff;
    out[ptr++] = mat;
    i += runLen;
  }

  return out.slice(0, ptr);
}

function decodeRLE(rle: Uint8Array, expectedVoxels: number): Uint8Array {
  const out = new Uint8Array(expectedVoxels);
  let readPtr = 0;
  let writePtr = 0;

  while (readPtr + 2 < rle.length && writePtr < expectedVoxels) {
    const runLen = rle[readPtr] | (rle[readPtr + 1] << 8);
    const mat = rle[readPtr + 2];
    readPtr += 3;

    const end = Math.min(expectedVoxels, writePtr + runLen);
    if (mat !== AIR) {
      out.fill(mat, writePtr, end);
    }
    writePtr = end;
  }

  return out;
}

export class StructureArchive {
  public readonly variants = new Array<StructureVariantMeta>();
  private buffer: ArrayBuffer;

  constructor(buffer: ArrayBuffer) {
    this.buffer = buffer;
    const view = new DataView(buffer);

    if (buffer.byteLength < ARCHIVE_HEADER_BYTES) {
      throw new Error("Некорректный файл .tstruct: слишком маленький заголовок");
    }

    const magic = view.getUint32(0, true);
    if (magic !== MAGIC) {
      throw new Error("Некорректный файл .tstruct: неверная сигнатура MAGIC");
    }

    const count = view.getUint16(6, true);
    let tableOffset = ARCHIVE_HEADER_BYTES;

    for (let i = 0; i < count; i++) {
      if (tableOffset + VARIANT_ENTRY_BYTES > buffer.byteLength) break;

      const sizeX = view.getUint16(tableOffset, true);
      const sizeY = view.getUint16(tableOffset + 2, true);
      const sizeZ = view.getUint16(tableOffset + 4, true);

      const pivotX = view.getInt16(tableOffset + 6, true);
      const pivotY = view.getInt16(tableOffset + 8, true);
      const pivotZ = view.getInt16(tableOffset + 10, true);

      const weight = view.getFloat32(tableOffset + 12, true);
      const dataOffset = view.getUint32(tableOffset + 16, true);
      const compressedLength = view.getUint32(tableOffset + 20, true);

      this.variants.push({
        index: i,
        sizeX,
        sizeY,
        sizeZ,
        pivotX,
        pivotY,
        pivotZ,
        weight,
        dataOffset,
        compressedLength
      });

      tableOffset += VARIANT_ENTRY_BYTES;
    }
  }

  /** Распаковывает конкретную вариацию по индексу */
  public async getVariant(index: number): Promise<DecodedStructureVariant> {
    const meta = this.variants.at(index);
    if (!meta) {
      throw new Error(`Вариация #${index} не найдена в архиве .tstruct`);
    }

    const compressedSlice = new Uint8Array(this.buffer, meta.dataOffset, meta.compressedLength);
    const rleBytes = await inflateBytes(compressedSlice);
    const totalVoxels = meta.sizeX * meta.sizeY * meta.sizeZ;
    const voxels = decodeRLE(rleBytes, totalVoxels);

    return {
      index: meta.index,
      sizeX: meta.sizeX,
      sizeY: meta.sizeY,
      sizeZ: meta.sizeZ,
      pivotX: meta.pivotX,
      pivotY: meta.pivotY,
      pivotZ: meta.pivotZ,
      weight: meta.weight,
      voxels
    };
  }

  /** Упаковывает массив вариаций в бинарный формат .tstruct (RLE + Deflate) */
  public static async pack(variants: StructureVariantInput[]): Promise<Uint8Array> {
    const count = variants.length;
    const compressedPayloads = new Array<Uint8Array>();

    for (const v of variants) {
      const rle = encodeRLE(v.voxels);
      const deflated = await deflateBytes(rle);
      compressedPayloads.push(deflated);
    }

    const headerTotal = ARCHIVE_HEADER_BYTES + count * VARIANT_ENTRY_BYTES;
    let payloadTotal = 0;
    for (const p of compressedPayloads) payloadTotal += p.byteLength;

    const out = new Uint8Array(headerTotal + payloadTotal);
    const view = new DataView(out.buffer);

    // 1. Заголовок архива (12 байт)
    view.setUint32(0, MAGIC, true);
    view.setUint16(4, VERSION, true);
    view.setUint16(6, count, true);
    view.setUint32(8, 0, true);

    // 2. Таблица оглавления + запись сжатых данных
    let tableOffset = ARCHIVE_HEADER_BYTES;
    let dataOffset = headerTotal;

    for (let i = 0; i < count; i++) {
      const v = variants.at(i)!;
      const payload = compressedPayloads.at(i)!;

      view.setUint16(tableOffset, v.sizeX, true);
      view.setUint16(tableOffset + 2, v.sizeY, true);
      view.setUint16(tableOffset + 4, v.sizeZ, true);

      view.setInt16(tableOffset + 6, v.pivotX, true);
      view.setInt16(tableOffset + 8, v.pivotY, true);
      view.setInt16(tableOffset + 10, v.pivotZ, true);

      view.setFloat32(tableOffset + 12, v.weight, true);
      view.setUint32(tableOffset + 16, dataOffset, true);
      view.setUint32(tableOffset + 20, payload.byteLength, true);

      out.set(payload, dataOffset);

      tableOffset += VARIANT_ENTRY_BYTES;
      dataOffset += payload.byteLength;
    }

    return out;
  }
}
