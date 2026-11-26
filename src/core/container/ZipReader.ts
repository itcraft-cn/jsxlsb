import pako from 'pako';
import { isNode } from '../env/EnvDetector';

export interface ZipEntryInfo {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  offset: number;
  compressionMethod: number;
}

export interface ZipReaderOptions {
  /** 单个条目解压后的最大字节数。默认 256MB。 */
  maxEntrySize?: number;
  /** 整个 reader 生命周期内累计解压的最大字节数。默认 1GB。 */
  maxTotalSize?: number;
  /** 中央目录中的最大条目数。默认 10 万。 */
  maxEntryCount?: number;
}

const DEFAULT_MAX_ENTRY_SIZE = 256 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_SIZE = 1024 * 1024 * 1024;
const DEFAULT_MAX_ENTRY_COUNT = 100000;

/** ZIP 解压超过安全上限时抛出。 */
export class ZipLimitError extends Error {
  constructor(
    message: string,
    public readonly limit: 'entry-size' | 'total-size' | 'entry-count',
    public readonly actual: number,
    public readonly max: number
  ) {
    super(message);
    this.name = 'ZipLimitError';
  }
}

export class ZipReader {
  private buffer: Uint8Array;
  private entries: ZipEntryInfo[] = [];
  private entryMap: Map<string, ZipEntryInfo> = new Map();
  private readonly maxEntrySize: number;
  private readonly maxTotalSize: number;
  private readonly maxEntryCount: number;
  private totalUncompressed: number = 0;

  constructor(buffer: Uint8Array, options: ZipReaderOptions = {}) {
    this.buffer = buffer;
    this.maxEntrySize = resolveLimit(options.maxEntrySize, DEFAULT_MAX_ENTRY_SIZE);
    this.maxTotalSize = resolveLimit(options.maxTotalSize, DEFAULT_MAX_TOTAL_SIZE);
    this.maxEntryCount = resolveLimit(options.maxEntryCount, DEFAULT_MAX_ENTRY_COUNT);
    this.parse();
  }

  getBuffer(): Uint8Array {
    return this.buffer;
  }

  private parse(): void {
    if (this.buffer.length < 22) {
      throw new Error('Invalid ZIP file: too short');
    }

    let pos = this.buffer.length - 22;

    while (pos >= 0) {
      if (this.buffer[pos] === 0x50 &&
          this.buffer[pos + 1] === 0x4B &&
          this.buffer[pos + 2] === 0x05 &&
          this.buffer[pos + 3] === 0x06) {
        break;
      }
      pos--;
    }

    if (pos < 0) {
      throw new Error('Invalid ZIP file: End of central directory not found');
    }

    const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
    let centralDirOffset = view.getUint32(pos + 16, true);
    let centralDirSize = view.getUint32(pos + 12, true);
    let entryCount = view.getUint16(pos + 8, true);
    let zip64 = false;

    // ZIP64 EOCD locator 紧邻 EOCD 之前
    if (pos >= 20 &&
        this.buffer[pos - 20] === 0x50 && this.buffer[pos - 19] === 0x4B &&
        this.buffer[pos - 18] === 0x06 && this.buffer[pos - 17] === 0x07) {
      const eocd64Offset = readU64(view, pos - 20 + 8);
      if (eocd64Offset + 56 > this.buffer.length) {
        throw new Error('Invalid ZIP64 end of central directory offset');
      }
      if (this.buffer[eocd64Offset] !== 0x50 || this.buffer[eocd64Offset + 1] !== 0x4B ||
          this.buffer[eocd64Offset + 2] !== 0x06 || this.buffer[eocd64Offset + 3] !== 0x06) {
        throw new Error('Invalid ZIP64 end of central directory record');
      }
      entryCount = readU64(view, eocd64Offset + 32);
      centralDirSize = readU64(view, eocd64Offset + 40);
      centralDirOffset = readU64(view, eocd64Offset + 48);
      zip64 = true;
    } else if (entryCount === 0xFFFF || centralDirOffset === 0xFFFFFFFF || centralDirSize === 0xFFFFFFFF) {
      throw new Error('ZIP64 end of central directory locator missing');
    }

    if (entryCount > this.maxEntryCount) {
      throw new ZipLimitError(
        `ZIP entry count ${entryCount} exceeds limit ${this.maxEntryCount}`,
        'entry-count',
        entryCount,
        this.maxEntryCount
      );
    }

    if (centrDirOutOfBounds(centralDirOffset, entryCount, this.buffer.length)) {
      throw new Error(`Invalid ZIP file: central directory offset ${centralDirOffset} out of bounds`);
    }

    let entryPos = centralDirOffset;
    let declaredTotal = 0;

    for (let i = 0; i < entryCount; i++) {
      if (entryPos + 46 > this.buffer.length) {
        throw new Error(`Invalid central directory entry at ${entryPos}: truncated`);
      }
      if (this.buffer[entryPos] !== 0x50 ||
          this.buffer[entryPos + 1] !== 0x4B ||
          this.buffer[entryPos + 2] !== 0x01 ||
          this.buffer[entryPos + 3] !== 0x02) {
        throw new Error('Invalid central directory entry at ' + entryPos);
      }

      let compressedSize = view.getUint32(entryPos + 20, true);
      let uncompressedSize = view.getUint32(entryPos + 24, true);
      const nameLength = view.getUint16(entryPos + 28, true);
      const extraLength = view.getUint16(entryPos + 30, true);
      const commentLength = view.getUint16(entryPos + 32, true);
      let localHeaderOffset = view.getUint32(entryPos + 42, true);

      const nameStart = entryPos + 46;
      const extraStart = nameStart + nameLength;
      const extraEnd = extraStart + extraLength;
      if (extraEnd > this.buffer.length) {
        throw new Error(`Invalid central directory entry at ${entryPos}: extra field out of bounds`);
      }
      const name = this.decodeString(nameStart, nameLength);

      if (compressedSize === 0xFFFFFFFF ||
          uncompressedSize === 0xFFFFFFFF ||
          localHeaderOffset === 0xFFFFFFFF) {
        let cursor = extraStart;
        let resolved = false;
        while (cursor + 4 <= extraEnd) {
          const headerId = view.getUint16(cursor, true);
          const headerSize = view.getUint16(cursor + 2, true);
          cursor += 4;
          if (cursor + headerSize > extraEnd) {
            throw new Error(`Invalid ZIP64 extra field for '${name}'`);
          }
          if (headerId === 0x0001) {
            let field = cursor;
            if (uncompressedSize === 0xFFFFFFFF) {
              uncompressedSize = readU64(view, field);
              field += 8;
            }
            if (compressedSize === 0xFFFFFFFF) {
              compressedSize = readU64(view, field);
              field += 8;
            }
            if (localHeaderOffset === 0xFFFFFFFF) {
              localHeaderOffset = readU64(view, field);
              field += 8;
            }
            if (field > cursor + headerSize) {
              throw new Error(`Truncated ZIP64 extra field for '${name}'`);
            }
            resolved = true;
            break;
          }
          cursor += headerSize;
        }
        if (!resolved) {
          throw new Error(`ZIP64 extra field missing for '${name}'`);
        }
      }

      if (uncompressedSize > this.maxEntrySize) {
        throw new ZipLimitError(
          `ZIP entry '${name}' declares ${uncompressedSize} bytes, exceeds entry limit ${this.maxEntrySize}`,
          'entry-size',
          uncompressedSize,
          this.maxEntrySize
        );
      }

      declaredTotal += uncompressedSize;
      if (declaredTotal > this.maxTotalSize) {
        throw new ZipLimitError(
          `ZIP declares ${declaredTotal} uncompressed bytes in total, exceeds limit ${this.maxTotalSize}`,
          'total-size',
          declaredTotal,
          this.maxTotalSize
        );
      }

      if (localHeaderOffset + 30 > this.buffer.length) {
        throw new Error(`Invalid local file header at ${localHeaderOffset}: out of bounds`);
      }
      if (this.buffer[localHeaderOffset] !== 0x50 ||
          this.buffer[localHeaderOffset + 1] !== 0x4B ||
          this.buffer[localHeaderOffset + 2] !== 0x03 ||
          this.buffer[localHeaderOffset + 3] !== 0x04) {
        throw new Error('Invalid local file header at ' + localHeaderOffset);
      }

      const localNameLength = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
      if (dataStart + compressedSize > this.buffer.length) {
        throw new Error(`Invalid ZIP entry '${name}': compressed data out of bounds`);
      }

      const compressionMethod = view.getUint16(localHeaderOffset + 8, true);

      const entry: ZipEntryInfo = {
        name,
        compressedSize,
        uncompressedSize,
        offset: localHeaderOffset,
        compressionMethod
      };

      this.entries.push(entry);
      this.entryMap.set(name, entry);

      entryPos += 46 + nameLength + extraLength + commentLength;
      if (entryPos > this.buffer.length) {
        throw new Error('Invalid central directory: entry exceeds buffer');
      }
    }
  }

  getEntry(name: string): ZipEntryInfo | null {
    return this.entryMap.get(name) || null;
  }

  getEntryData(name: string): Uint8Array | null {
    const entry = this.entryMap.get(name);
    if (!entry) return null;

    const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
    const localHeaderPos = entry.offset;

    if (localHeaderPos + 30 > this.buffer.length) {
      throw new Error('Invalid local file header at ' + localHeaderPos);
    }

    const nameLength = view.getUint16(localHeaderPos + 26, true);
    const extraLength = view.getUint16(localHeaderPos + 28, true);

    const dataStart = localHeaderPos + 30 + nameLength + extraLength;
    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > this.buffer.length) {
      throw new Error(`Invalid ZIP entry '${name}': compressed data out of bounds`);
    }

    const compressedData = this.buffer.subarray(dataStart, dataEnd);

    if (entry.compressionMethod === 0) {
      this.accountUncompressed(entry.name, compressedData.length);
      return compressedData.slice();
    }

    if (entry.compressionMethod === 8) {
      let result: Uint8Array;
      try {
        result = this.inflateRaw(compressedData);
      } catch (e) {
        const error = new Error(
          'Decompression failed for ' + name + ': ' + (e instanceof Error ? e.message : String(e))
        );
        (error as Error & { cause?: unknown }).cause = e;
        throw error;
      }
      this.accountUncompressed(entry.name, result.length);
      return result;
    }

    throw new Error('Unsupported compression method: ' + entry.compressionMethod);
  }

  getAllEntryNames(): string[] {
    return this.entries.map(e => e.name);
  }

  getAllEntries(): ZipEntryInfo[] {
    return this.entries;
  }

  /** 已累计解压的字节数。 */
  getTotalUncompressed(): number {
    return this.totalUncompressed;
  }

  private inflateRaw(data: Uint8Array): Uint8Array {
    if (isNode) {
      const zlib = require('zlib');
      return zlib.inflateRawSync(data) as Uint8Array;
    }
    return pako.inflateRaw(data);
  }

  private accountUncompressed(name: string, size: number): void {
    if (size > this.maxEntrySize) {
      throw new ZipLimitError(
        `ZIP entry '${name}' inflates to ${size} bytes, exceeds entry limit ${this.maxEntrySize}`,
        'entry-size',
        size,
        this.maxEntrySize
      );
    }

    this.totalUncompressed += size;
    if (this.totalUncompressed > this.maxTotalSize) {
      throw new ZipLimitError(
        `ZIP total inflated bytes ${this.totalUncompressed} exceed limit ${this.maxTotalSize}`,
        'total-size',
        this.totalUncompressed,
        this.maxTotalSize
      );
    }
  }

  private decodeString(offset: number, length: number): string {
    const bytes = this.buffer.slice(offset, offset + length);
    return new TextDecoder().decode(bytes);
  }
}

function readU64(view: DataView, offset: number): number {
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('ZIP64 value exceeds Number.MAX_SAFE_INTEGER');
  }
  return Number(value);
}

function resolveLimit(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}

function centrDirOutOfBounds(offset: number, entryCount: number, length: number): boolean {
  if (offset < 0 || offset > length) return true;
  if (entryCount === 0) return offset + 22 > length;
  return offset + 46 > length;
}
