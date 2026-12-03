import pako from 'pako';
import { isNode } from '../env/EnvDetector';

export interface ZipEntryData {
  name: string;
  data: Uint8Array;
}

export const DEFAULT_COMPRESSION_LEVEL = 6;

const UINT32_MAX = 0xFFFFFFFF;
const UINT16_MAX = 0xFFFF;
const ZIP64_EXTRA_ID = 0x0001;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

interface PreparedEntry {
  name: string;
  nameBytes: Uint8Array;
  data: Uint8Array;
  compressed: Uint8Array;
  method: number;
  crc32: number;
  offset: number;
}

export class ZipWriter {
  private entries: ZipEntryData[] = [];
  private compressionLevel: number;
  private crcTable: number[] | null = null;

  constructor(compressionLevel: number = DEFAULT_COMPRESSION_LEVEL) {
    this.compressionLevel = this.normalizeLevel(compressionLevel);
  }

  /** 设置压缩级别（0=store，1-9=deflate；默认 6）。 */
  setCompressionLevel(level: number): void {
    this.compressionLevel = this.normalizeLevel(level);
  }

  private normalizeLevel(level: number): number {
    if (!Number.isFinite(level)) return DEFAULT_COMPRESSION_LEVEL;
    return Math.max(0, Math.min(9, Math.floor(level)));
  }

  addEntry(name: string, data: Uint8Array): void {
    this.entries.push({ name, data });
  }

  hasEntry(name: string): boolean {
    return this.entries.some(e => e.name === name);
  }

  async toBlob(): Promise<Blob> {
    const result = this.toUint8Array();
    return new Blob([result.buffer as ArrayBuffer], { type: 'application/zip' });
  }

  toUint8Array(): Uint8Array {
    const encoder = new TextEncoder();
    const prepared = this.entries.map(entry => this.prepareEntry(entry, encoder));
    const localChunks: Uint8Array[] = [];
    const centralChunks: Uint8Array[] = [];
    let offset = 0;

    for (const entry of prepared) {
      entry.offset = offset;
      const entryZip64 = entry.compressed.length > UINT32_MAX || entry.data.length > UINT32_MAX;
      const localHeader = this.createLocalFileHeader(entry.nameBytes, entry.method, entryZip64);
      const descriptor = this.createDataDescriptor(
        entry.crc32,
        entry.compressed.length,
        entry.data.length,
        entryZip64
      );
      localChunks.push(localHeader, entry.compressed, descriptor);
      offset += localHeader.length + entry.compressed.length + descriptor.length;
      if (offset > MAX_SAFE) {
        throw new Error('ZIP64 writing requires offsets beyond Number.MAX_SAFE_INTEGER');
      }
    }

    let centralDirSize = 0;
    let anyZip64Entry = false;
    for (const entry of prepared) {
      const central = this.createCentralDirectoryHeader(entry);
      centralChunks.push(central);
      centralDirSize += central.length;
      if (entry.compressed.length > UINT32_MAX ||
          entry.data.length > UINT32_MAX ||
          entry.offset > UINT32_MAX) {
        anyZip64Entry = true;
      }
    }

    const needsZip64 = prepared.length > UINT16_MAX ||
      centralDirSize > UINT32_MAX ||
      offset > UINT32_MAX ||
      anyZip64Entry;

    const chunks = localChunks.concat(centralChunks);
    if (needsZip64) {
      const eocd64Offset = offset + centralDirSize;
      chunks.push(this.createZip64EndOfCentralDirectory(prepared.length, centralDirSize, offset));
      chunks.push(this.createZip64Locator(eocd64Offset));
      chunks.push(this.createEndOfCentralDirectory(prepared.length, centralDirSize, offset, true));
    } else {
      chunks.push(this.createEndOfCentralDirectory(prepared.length, centralDirSize, offset, false));
    }

    const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
    if (totalLength > MAX_SAFE) {
      throw new Error('ZIP output exceeds Number.MAX_SAFE_INTEGER');
    }
    const result = new Uint8Array(totalLength);
    let pos = 0;
    for (const chunk of chunks) {
      result.set(chunk, pos);
      pos += chunk.length;
    }
    return result;
  }

  private prepareEntry(entry: ZipEntryData, encoder: TextEncoder): PreparedEntry {
    const store = this.compressionLevel === 0;
    const compressed = store ? entry.data : this.compressRaw(entry.data);
    return {
      name: entry.name,
      nameBytes: encoder.encode(entry.name),
      data: entry.data,
      compressed,
      method: store ? 0 : 8,
      crc32: this.calculateCRC32(entry.data),
      offset: 0
    };
  }

  private compressRaw(data: Uint8Array): Uint8Array {
    if (isNode) {
      // Node 使用原生 zlib；浏览器继续使用 pako
      const zlib = require('zlib');
      return zlib.deflateRawSync(data, { level: this.compressionLevel }) as Uint8Array;
    }
    return pako.deflateRaw(data, { level: this.compressionLevel as any });
  }

  private createLocalFileHeader(nameBytes: Uint8Array, method: number, zip64: boolean): Uint8Array {
    const header = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(header.buffer);

    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, zip64 ? 45 : 20, true);
    view.setUint16(6, 0x0808, true);
    view.setUint16(8, method, true);
    view.setUint16(10, 0, true);
    view.setUint16(12, 0, true);
    view.setUint32(14, 0, true);
    view.setUint32(18, 0, true);
    view.setUint32(22, 0, true);
    view.setUint16(26, nameBytes.length, true);
    view.setUint16(28, 0, true);

    header.set(nameBytes, 30);
    return header;
  }

  private createDataDescriptor(
    crc32: number, compressedSize: number, uncompressedSize: number, zip64: boolean
  ): Uint8Array {
    const descriptor = new Uint8Array(zip64 ? 24 : 16);
    const view = new DataView(descriptor.buffer);

    view.setUint32(0, 0x08074b50, true);
    view.setUint32(4, crc32, true);
    if (zip64) {
      view.setBigUint64(8, BigInt(compressedSize), true);
      view.setBigUint64(16, BigInt(uncompressedSize), true);
    } else {
      view.setUint32(8, compressedSize, true);
      view.setUint32(12, uncompressedSize, true);
    }
    return descriptor;
  }

  private createCentralDirectoryHeader(entry: PreparedEntry): Uint8Array {
    const needUncompressed = entry.data.length > UINT32_MAX;
    const needCompressed = entry.compressed.length > UINT32_MAX;
    const needOffset = entry.offset > UINT32_MAX;
    const extraFields: number[] = [];
    if (needUncompressed) extraFields.push(entry.data.length);
    if (needCompressed) extraFields.push(entry.compressed.length);
    if (needOffset) extraFields.push(entry.offset);

    const extra = new Uint8Array(extraFields.length === 0 ? 0 : 4 + extraFields.length * 8);
    if (extra.length > 0) {
      const extraView = new DataView(extra.buffer);
      extraView.setUint16(0, ZIP64_EXTRA_ID, true);
      extraView.setUint16(2, extraFields.length * 8, true);
      extraFields.forEach((value, index) => {
        extraView.setBigUint64(4 + index * 8, BigInt(value), true);
      });
    }

    const header = new Uint8Array(46 + entry.nameBytes.length + extra.length);
    const view = new DataView(header.buffer);
    const zip64 = extra.length > 0;

    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, zip64 ? 45 : 20, true);
    view.setUint16(6, zip64 ? 45 : 20, true);
    view.setUint16(8, 0x0808, true);
    view.setUint16(10, entry.method, true);
    view.setUint16(12, 0, true);
    view.setUint16(14, 0, true);
    view.setUint32(16, entry.crc32, true);
    view.setUint32(20, needCompressed ? UINT32_MAX : entry.compressed.length, true);
    view.setUint32(24, needUncompressed ? UINT32_MAX : entry.data.length, true);
    view.setUint16(28, entry.nameBytes.length, true);
    view.setUint16(30, extra.length, true);
    view.setUint16(32, 0, true);
    view.setUint16(34, 0, true);
    view.setUint16(36, 0, true);
    view.setUint32(38, 0, true);
    view.setUint32(42, needOffset ? UINT32_MAX : entry.offset, true);

    header.set(entry.nameBytes, 46);
    if (extra.length > 0) header.set(extra, 46 + entry.nameBytes.length);
    return header;
  }

  private createEndOfCentralDirectory(
    entryCount: number, centralDirSize: number, offset: number, zip64: boolean
  ): Uint8Array {
    const record = new Uint8Array(22);
    const view = new DataView(record.buffer);

    view.setUint32(0, 0x06054b50, true);
    view.setUint16(4, 0, true);
    view.setUint16(6, 0, true);
    view.setUint16(8, zip64 ? UINT16_MAX : entryCount, true);
    view.setUint16(10, zip64 ? UINT16_MAX : entryCount, true);
    view.setUint32(12, zip64 ? UINT32_MAX : centralDirSize, true);
    view.setUint32(16, zip64 ? UINT32_MAX : offset, true);
    view.setUint16(20, 0, true);

    return record;
  }

  private createZip64EndOfCentralDirectory(
    entryCount: number, centralDirSize: number, offset: number
  ): Uint8Array {
    const record = new Uint8Array(56);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x06064b50, true);
    view.setBigUint64(4, 44n, true);
    view.setUint16(12, 45, true);
    view.setUint16(14, 45, true);
    view.setUint32(16, 0, true);
    view.setUint32(20, 0, true);
    view.setBigUint64(24, BigInt(entryCount), true);
    view.setBigUint64(32, BigInt(entryCount), true);
    view.setBigUint64(40, BigInt(centralDirSize), true);
    view.setBigUint64(48, BigInt(offset), true);
    return record;
  }

  private createZip64Locator(eocd64Offset: number): Uint8Array {
    const record = new Uint8Array(20);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x07064b50, true);
    view.setUint32(4, 0, true);
    view.setBigUint64(8, BigInt(eocd64Offset), true);
    view.setUint32(16, 1, true);
    return record;
  }

  private calculateCRC32(data: Uint8Array): number {
    if (isNode) {
      const zlib = require('zlib');
      if (typeof zlib.crc32 === 'function') {
        return zlib.crc32(data) >>> 0;
      }
    }
    let crc = 0xFFFFFFFF;
    const table = this.getCRC32Table();

    for (let i = 0; i < data.length; i++) {
      crc = (crc >>> 8) ^ table[(crc ^ data[i]) & 0xFF];
    }

    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  private getCRC32Table(): number[] {
    if (this.crcTable) return this.crcTable;
    const table: number[] = new Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let j = 0; j < 8; j++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c;
    }
    this.crcTable = table;
    return table;
  }

  clear(): void {
    this.entries = [];
  }

  getEntryCount(): number {
    return this.entries.length;
  }
}
