import { RecordTypes } from '../biff12/RecordTypes';
import {
  readVarInt,
  readVarSize,
  readIntLE,
  readDoubleLE,
  varIntSize,
  varSizeSize
} from '../biff12/VarInt';
import { decodeRk, decodeInlineString } from '../biff12/CellCodec';
import { SharedStringsTable } from '../sst/SharedStringsTable';
import { CellData } from '../cell/CellData';
import { MAX_COLUMNS } from '../limits';

export interface InternalRowHandler {
  onRowStart(rowIndex: number, columnCount: number): void;
  onCellNumber(row: number, col: number, value: number, styleIndex: number): void;
  onCellText(row: number, col: number, value: string, styleIndex: number): void;
  onCellBoolean(row: number, col: number, value: boolean, styleIndex: number): void;
  onCellBlank(row: number, col: number, styleIndex: number): void;
  onRowEnd(rowIndex: number): void;
}

/** 分页读取时把 BIFF12 单元格转换为 CellData 的策略。 */
export interface CellDecoder {
  number(value: number, styleIndex: number): CellData;
  text(value: string, styleIndex: number): CellData;
  boolean(value: boolean, styleIndex: number): CellData;
  blank(styleIndex: number): CellData;
}

export const DEFAULT_CELL_DECODER: CellDecoder = {
  number(value: number): CellData {
    return CellData.number(value);
  },
  text(value: string): CellData {
    return CellData.text(value);
  },
  boolean(value: boolean): CellData {
    return CellData.bool(value);
  },
  blank(): CellData {
    return CellData.blank();
  }
};

export class BatchCompleteException extends Error {
  constructor() {
    super('Batch complete');
    this.name = 'BatchCompleteException';
  }
}

const ROW_INITIAL_CAPACITY = 16;

export class SheetReader {
  private buffer: Uint8Array;
  private sst: SharedStringsTable;
  private currentRow: number = -1;
  private currentHandler: InternalRowHandler | null = null;

  /** 顺序分页游标：下一条待处理记录的字节偏移。 */
  private rangePos: number = 0;

  constructor(buffer: Uint8Array, sst: SharedStringsTable) {
    this.buffer = buffer;
    this.sst = sst;
  }

  /**
   * 回调式全量读取（forEachRow 使用）。
   *
   * 分页读取请使用 `readRange`，它维护独立的顺序游标，不会与这里的状态冲突。
   */
  readRows(handler: InternalRowHandler): void {
    let pos = 0;

    try {
      while (pos + 2 <= this.buffer.length) {
        const recordType = readVarInt(this.buffer, pos);
        const typeSize = varIntSize(recordType);
        pos += typeSize;

        if (pos >= this.buffer.length) break;

        const recordSize = readVarSize(this.buffer, pos);
        const sizeBytes = varSizeSize(recordSize);
        pos += sizeBytes;

        if (recordSize < 0 || recordSize > this.buffer.length) {
          pos += Math.max(0, recordSize);
          continue;
        }

        if (recordSize > 0 && pos + recordSize > this.buffer.length) {
          break;
        }

        try {
          switch (recordType) {
            case RecordTypes.BrtRowHdr:
              this.handleBrtRowHdr(pos, recordSize, handler);
              break;

            case RecordTypes.BrtCellRk:
              this.handleBrtCellRk(pos, recordSize, handler);
              break;

            case RecordTypes.BrtCellReal:
              this.handleBrtCellReal(pos, recordSize, handler);
              break;

            case RecordTypes.BrtCellSt:
              this.handleBrtCellSt(pos, recordSize, handler);
              break;

            case RecordTypes.BrtCellBool:
              this.handleBrtCellBool(pos, recordSize, handler);
              break;

            case RecordTypes.BrtCellBlank:
              this.handleBrtCellBlank(pos, recordSize, handler);
              break;

            case RecordTypes.BrtCellIsst:
              this.handleBrtCellIsst(pos, recordSize, handler);
              break;
          }

          pos += recordSize;
        } catch (e) {
          if (e instanceof BatchCompleteException) {
            throw e;
          }
          pos += recordSize;
        }
      }

      if (this.currentRow >= 0 && this.currentHandler) {
        this.currentHandler.onRowEnd(this.currentRow);
      }
    } catch (e) {
      if (e instanceof BatchCompleteException) {
        if (this.currentRow >= 0 && this.currentHandler) {
          this.currentHandler.onRowEnd(this.currentRow);
        }
      } else {
        throw e;
      }
    }
  }

  /**
   * 从当前游标位置读取 [startRow, endRow) 范围内的行。
   *
   * 遇到第一个 row >= endRow 的行头时暂停，并把游标回退到该行头起点，
   * 因此下一次调用可以从同一位置继续；顺序分页不会重复扫描已读记录。
   *
   * @param out 结果容器；传 null 时只前进游标、不构造单元格对象（skipTo）。
   * @param rowIndices 可选：与 out 等长，记录每个结果行的真实行号。
   * @param decoder 单元格构造策略（默认不解析样式）。
   * @returns 暂停时的下一个行号；-1 表示 sheet 已结束。
   */
  readRange(
    startRow: number,
    endRow: number,
    out: CellData[][] | null,
    rowIndices?: number[] | null,
    decoder: CellDecoder = DEFAULT_CELL_DECODER
  ): number {
    let row: Array<CellData | null> | null = null;
    let currentRowIndex = -1;
    let maxCol = -1;

    const flush = (): void => {
      if (!out || row === null) {
        return;
      }
      if (maxCol >= 0) {
        out.push(row.slice(0, maxCol + 1) as unknown as CellData[]);
      } else {
        out.push([]);
      }
      if (rowIndices) {
        rowIndices.push(currentRowIndex);
      }
    };

    while (this.rangePos + 2 <= this.buffer.length) {
      const recordStart = this.rangePos;
      const recordType = readVarInt(this.buffer, recordStart);
      const typeSize = varIntSize(recordType);
      let pos = recordStart + typeSize;

      if (pos >= this.buffer.length) {
        this.rangePos = this.buffer.length;
        break;
      }

      const recordSize = readVarSize(this.buffer, pos);
      const sizeBytes = varSizeSize(recordSize);
      pos += sizeBytes;

      if (recordSize < 0 || recordSize > this.buffer.length || pos + recordSize > this.buffer.length) {
        // 畸形记录：无法可靠定位下一条，结束当前分页。
        this.rangePos = this.buffer.length;
        break;
      }

      if (recordType === RecordTypes.BrtRowHdr && recordSize >= 4) {
        const nextRowIndex = readIntLE(this.buffer, pos);

        if (nextRowIndex >= endRow) {
          flush();
          this.rangePos = recordStart;
          return nextRowIndex;
        }

        flush();
        row = null;
        currentRowIndex = nextRowIndex;
        maxCol = -1;

        if (out && nextRowIndex >= startRow) {
          row = new Array<CellData | null>(ROW_INITIAL_CAPACITY).fill(null);
        }

        this.rangePos = pos + recordSize;
        continue;
      }

      if (row !== null && isCellRecord(recordType)) {
        const col = readIntLE(this.buffer, pos);
        if (col >= 0 && col < MAX_COLUMNS) {
          if (col >= row.length) {
            row = growRow(row, col + 1);
          }
          const cell = parseCell(this.buffer, this.sst, recordType, pos, recordSize, decoder);
          if (cell) {
            row[col] = cell;
            if (col > maxCol) {
              maxCol = col;
            }
          }
        }
      }

      this.rangePos = pos + recordSize;

      if (recordType === RecordTypes.BrtEndSheetData) {
        flush();
        return -1;
      }
    }

    this.rangePos = this.buffer.length;
    flush();
    return -1;
  }

  /** 只前进游标直到 endRow，不构造单元格对象。 */
  skipTo(endRow: number): number {
    return this.readRange(0, endRow, null);
  }

  /** 重置分页游标（回退读取时由调用方触发）。 */
  resetCursor(): void {
    this.rangePos = 0;
  }

  getCursorPosition(): number {
    return this.rangePos;
  }

  private handleBrtRowHdr(offset: number, size: number, handler: InternalRowHandler): void {
    if (this.currentRow >= 0 && this.currentHandler) {
      this.currentHandler.onRowEnd(this.currentRow);
    }

    if (size < 4) {
      this.currentRow = -1;
      this.currentHandler = null;
      return;
    }
    this.currentRow = readIntLE(this.buffer, offset);
    this.currentHandler = handler;

    let numSpans = 0;
    if (size >= 17) {
      numSpans = readIntLE(this.buffer, offset + 13);
    }

    let lastCol = 0;
    if (numSpans > 0 && size >= 17 + numSpans * 8) {
      const lastSpanOffset = offset + 17 + (numSpans - 1) * 8;
      lastCol = readIntLE(this.buffer, lastSpanOffset + 4);
    }

    const columnCount = Math.max(1, lastCol + 1);
    handler.onRowStart(this.currentRow, columnCount);
  }

  private readStyleIndex(offset: number): number {
    if (offset + 7 > this.buffer.length) return 0;
    return (this.buffer[offset + 4] & 0xFF) |
           ((this.buffer[offset + 5] & 0xFF) << 8) |
           ((this.buffer[offset + 6] & 0xFF) << 16);
  }

  private handleBrtCellRk(offset: number, size: number, handler: InternalRowHandler): void {
    if (size < 12) return;
    const col = readIntLE(this.buffer, offset);
    const styleIndex = this.readStyleIndex(offset);
    const rkValue = readIntLE(this.buffer, offset + 8);
    const value = decodeRk(rkValue);
    handler.onCellNumber(this.currentRow, col, value, styleIndex);
  }

  private handleBrtCellReal(offset: number, size: number, handler: InternalRowHandler): void {
    if (size < 16) return;
    const col = readIntLE(this.buffer, offset);
    const styleIndex = this.readStyleIndex(offset);
    const value = readDoubleLE(this.buffer, offset + 8);
    handler.onCellNumber(this.currentRow, col, value, styleIndex);
  }

  private handleBrtCellSt(offset: number, size: number, handler: InternalRowHandler): void {
    const col = readIntLE(this.buffer, offset);
    const styleIndex = this.readStyleIndex(offset);
    const value = decodeInlineString(this.buffer, offset, size);
    if (value !== null) {
      handler.onCellText(this.currentRow, col, value, styleIndex);
    }
  }

  private handleBrtCellBool(offset: number, size: number, handler: InternalRowHandler): void {
    if (size < 9) return;
    const col = readIntLE(this.buffer, offset);
    const styleIndex = this.readStyleIndex(offset);
    const value = this.buffer[offset + 8] !== 0;
    handler.onCellBoolean(this.currentRow, col, value, styleIndex);
  }

  private handleBrtCellBlank(offset: number, size: number, handler: InternalRowHandler): void {
    if (size < 8) return;
    const col = readIntLE(this.buffer, offset);
    const styleIndex = this.readStyleIndex(offset);
    handler.onCellBlank(this.currentRow, col, styleIndex);
  }

  private handleBrtCellIsst(offset: number, size: number, handler: InternalRowHandler): void {
    if (size < 12) return;

    const col = readIntLE(this.buffer, offset);
    const styleIndex = this.readStyleIndex(offset);
    const sstIndex = readIntLE(this.buffer, offset + 8);

    const value = this.sst.getString(sstIndex);
    handler.onCellText(this.currentRow, col, value || '', styleIndex);
  }
}

function isCellRecord(recordType: number): boolean {
  switch (recordType) {
    case RecordTypes.BrtCellRk:
    case RecordTypes.BrtCellReal:
    case RecordTypes.BrtCellSt:
    case RecordTypes.BrtCellBool:
    case RecordTypes.BrtCellBlank:
    case RecordTypes.BrtCellIsst:
      return true;
    default:
      return false;
  }
}

function growRow(row: Array<CellData | null>, required: number): Array<CellData | null> {
  const oldLength = row.length;
  let capacity = oldLength > 0 ? oldLength : ROW_INITIAL_CAPACITY;
  while (capacity < required) {
    capacity *= 2;
  }
  row.length = capacity;
  for (let i = oldLength; i < capacity; i++) {
    row[i] = null;
  }
  return row;
}

function parseCell(
  buffer: Uint8Array,
  sst: SharedStringsTable,
  recordType: number,
  offset: number,
  size: number,
  decoder: CellDecoder
): CellData | null {
  switch (recordType) {
    case RecordTypes.BrtCellRk:
      if (size < 12) return null;
      return decoder.number(decodeRk(readIntLE(buffer, offset + 8)), readStyleIndex(buffer, offset));

    case RecordTypes.BrtCellReal:
      if (size < 16) return null;
      return decoder.number(readDoubleLE(buffer, offset + 8), readStyleIndex(buffer, offset));

    case RecordTypes.BrtCellSt: {
      const text = decodeInlineString(buffer, offset, size);
      return text === null ? null : decoder.text(text, readStyleIndex(buffer, offset));
    }

    case RecordTypes.BrtCellBool:
      if (size < 9) return null;
      return decoder.boolean(buffer[offset + 8] !== 0, readStyleIndex(buffer, offset));

    case RecordTypes.BrtCellBlank:
      if (size < 8) return null;
      return decoder.blank(readStyleIndex(buffer, offset));

    case RecordTypes.BrtCellIsst:
      if (size < 12) return null;
      return decoder.text(sst.getString(readIntLE(buffer, offset + 8)) || '', readStyleIndex(buffer, offset));

    default:
      return null;
  }
}

function readStyleIndex(buffer: Uint8Array, offset: number): number {
  if (offset + 7 > buffer.length) return 0;
  return (buffer[offset + 4] & 0xFF) |
         ((buffer[offset + 5] & 0xFF) << 8) |
         ((buffer[offset + 6] & 0xFF) << 16);
}
