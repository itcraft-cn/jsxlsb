import { RecordTypes } from './RecordTypes';
import {
  writeVarInt,
  writeVarSize,
  writeIntLE,
  encodeUTF16LE
} from './VarInt';

const INITIAL_CAPACITY = 1024;

/**
 * BIFF12 字节写入器。
 *
 * 内部使用按需倍增的 Uint8Array，不再使用 number[]：
 * 同样 1 字节只占 1 字节内存，避免大表写入时约 8 倍的中间态放大。
 */
export class Biff12Writer {
  private buffer: Uint8Array;
  private view: DataView;
  private length: number = 0;

  constructor(initialCapacity: number = INITIAL_CAPACITY) {
    this.buffer = new Uint8Array(Math.max(16, initialCapacity));
    this.view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
  }

  writeRecordHeader(recordType: number, recordSize: number): void {
    // 热路径：绝大多数单元格/行记录的 type 与 size 都 < 128
    if (recordType < 128 && recordSize < 128) {
      this.ensure(2);
      this.buffer[this.length++] = recordType;
      this.buffer[this.length++] = recordSize;
      return;
    }
    const typeBytes = writeVarInt(recordType);
    const sizeBytes = writeVarSize(recordSize);
    this.ensure(typeBytes.length + sizeBytes.length);
    for (let i = 0; i < typeBytes.length; i++) {
      this.buffer[this.length++] = typeBytes[i];
    }
    for (let i = 0; i < sizeBytes.length; i++) {
      this.buffer[this.length++] = sizeBytes[i];
    }
  }

  writeEmptyRecord(recordType: number): void {
    this.writeRecordHeader(recordType, 0);
  }

  writeByte(value: number): void {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xFF;
  }

  writeIntLE(value: number): void {
    this.ensure(4);
    const b = this.buffer;
    let p = this.length;
    b[p++] = value & 0xFF;
    b[p++] = (value >> 8) & 0xFF;
    b[p++] = (value >> 16) & 0xFF;
    b[p++] = (value >> 24) & 0xFF;
    this.length = p;
  }

  writeDoubleLE(value: number): void {
    this.ensure(8);
    this.view.setFloat64(this.length, value, true);
    this.length += 8;
  }

  writeBytes(bytes: number[] | Uint8Array): void {
    this.ensure(bytes.length);
    if (bytes instanceof Uint8Array) {
      this.buffer.set(bytes, this.length);
      this.length += bytes.length;
      return;
    }
    const b = this.buffer;
    let p = this.length;
    for (let i = 0; i < bytes.length; i++) {
      b[p++] = bytes[i];
    }
    this.length = p;
  }

  writeXLWideString(str: string): void {
    const utf16le = encodeUTF16LE(str);
    this.writeIntLE(str.length);
    this.writeBytes(utf16le);
  }

  /** 在指定偏移回填一个小端 u32（用于事后修补维度等字段）。 */
  setUint32At(offset: number, value: number): void {
    if (offset < 0 || offset + 4 > this.length) return;
    this.view.setUint32(offset, value, true);
  }

  writeCell(column: number, styleIndex: number = 0): void {
    this.writeIntLE(column);
    this.ensure(4);
    const b = this.buffer;
    let p = this.length;
    b[p++] = styleIndex & 0xFF;
    b[p++] = (styleIndex >> 8) & 0xFF;
    b[p++] = (styleIndex >> 16) & 0xFF;
    b[p++] = 0;
    this.length = p;
  }

  writeBrtRowHdr(row: number, columnCount: number): void {
    const spans = Math.ceil(columnCount / 16);
    const spanValue = spans << 16 | spans;
    const recordSize = 16;
    this.writeRecordHeader(RecordTypes.BrtRowHdr, recordSize);
    this.writeIntLE(row);
    this.writeIntLE(spanValue);
    this.writeIntLE(0);
    this.writeIntLE(0);
    this.writeIntLE(0);
    this.writeIntLE(0);
  }

  /** 写入单元格 8 字节头：column(4) + style(3) + flags(1)。 */
  writeCellHeader(buffer: number[], offset: number, column: number, styleIndex: number): void {
    buffer[offset] = column & 0xFF;
    buffer[offset + 1] = (column >>> 8) & 0xFF;
    buffer[offset + 2] = (column >>> 16) & 0xFF;
    buffer[offset + 3] = (column >>> 24) & 0xFF;
    buffer[offset + 4] = styleIndex & 0xFF;
    buffer[offset + 5] = (styleIndex >>> 8) & 0xFF;
    buffer[offset + 6] = (styleIndex >>> 16) & 0xFF;
    buffer[offset + 7] = 0;
  }

  writeBrtCellBlank(row: number, col: number, styleIndex: number = 0): void {
    this.writeRecordHeader(RecordTypes.BrtCellBlank, 8);
    this.writeCell(col, styleIndex);
  }

  writeBrtCellRk(row: number, col: number, value: number, styleIndex: number = 0): void {
    this.writeRecordHeader(RecordTypes.BrtCellRk, 12);
    this.writeCell(col, styleIndex);
    this.writeIntLE(this.encodeRk(value));
  }

  writeBrtCellReal(row: number, col: number, value: number, styleIndex: number = 0): void {
    this.writeRecordHeader(RecordTypes.BrtCellReal, 16);
    this.writeCell(col, styleIndex);
    this.writeDoubleLE(value);
  }

  writeBrtCellBool(row: number, col: number, value: boolean, styleIndex: number = 0): void {
    this.writeRecordHeader(RecordTypes.BrtCellBool, 9);
    this.writeCell(col, styleIndex);
    this.ensure(1);
    this.buffer[this.length++] = value ? 1 : 0;
  }

  writeBrtCellIsst(row: number, col: number, sstIndex: number, styleIndex: number = 0): void {
    this.writeRecordHeader(RecordTypes.BrtCellIsst, 12);
    this.writeCell(col, styleIndex);
    this.writeIntLE(sstIndex);
  }

  writeBrtCellSt(row: number, col: number, text: string, styleIndex: number = 0): void {
    const utf16le = encodeUTF16LE(text);
    const recordSize = 8 + 4 + utf16le.length;
    this.writeRecordHeader(RecordTypes.BrtCellSt, recordSize);
    this.writeCell(col, styleIndex);
    this.writeIntLE(text.length);
    this.writeBytes(utf16le);
  }

  writeBrtWsDim(rowFirst: number, rowLast: number, colFirst: number, colLast: number): void {
    this.writeRecordHeader(RecordTypes.BrtWsDim, 16);
    this.writeIntLE(rowFirst);
    this.writeIntLE(rowLast);
    this.writeIntLE(colFirst);
    this.writeIntLE(colLast);
  }

  writeBrtBeginSheet(): void {
    this.writeEmptyRecord(RecordTypes.BrtBeginSheet);
  }

  writeBrtEndSheet(): void {
    this.writeEmptyRecord(RecordTypes.BrtEndSheet);
  }

  writeBrtBeginSheetData(): void {
    this.writeEmptyRecord(RecordTypes.BrtBeginSheetData);
  }

  writeBrtEndSheetData(): void {
    this.writeEmptyRecord(RecordTypes.BrtEndSheetData);
  }

  private encodeRk(value: number): number {
    // 标准 RK 整数形式：num(30 位有符号)<<2 | fInt(bit1)=1
    return (((value << 2) | 0x02) >>> 0);
  }

  toUint8Array(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }

  toArray(): number[] {
    return Array.from(this.buffer.subarray(0, this.length));
  }

  size(): number {
    return this.length;
  }

  reset(): void {
    this.length = 0;
  }

  private ensure(extra: number): void {
    const required = this.length + extra;
    if (required <= this.buffer.length) {
      return;
    }
    let capacity = this.buffer.length;
    while (capacity < required) {
      capacity = capacity < 65536 ? capacity * 2 : capacity + (capacity >> 1);
    }
    const next = new Uint8Array(capacity);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
    this.view = new DataView(next.buffer, next.byteOffset, next.byteLength);
  }
}
