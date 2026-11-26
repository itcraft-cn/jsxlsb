import { CellData } from '../core/cell/CellData';
import { ZipReader } from '../core/container/ZipReader';
import { SharedStringsTable } from '../core/sst/SharedStringsTable';
import { StylesReader } from '../core/style/StylesReader';
import { WorkbookReader } from '../core/workbook/WorkbookReader';
import {
  SheetReader,
  InternalRowHandler,
  CellDecoder
} from '../core/sheet/SheetReader';
import { RecordTypes } from '../core/biff12/RecordTypes';
import {
  readVarInt,
  readVarSize,
  readIntLE,
  varIntSize,
  varSizeSize
} from '../core/biff12/VarInt';
import { SheetInfo, RowHandler } from './interfaces';

export interface XlsbReaderOptions {
  path?: string;
  buffer?: Uint8Array;
}

export interface SheetDimension {
  /** 行数（last_row + 1）。 */
  rowCount: number;
  /** 列数（last_col + 1）。 */
  columnCount: number;
}

export interface IndexedRow {
  row: number;
  cells: CellData[];
}

interface PageCursor {
  reader: SheetReader;
  /** 游标下一次将读取的行号；EOF 后为 MAX_SAFE_INTEGER。 */
  nextRow: number;
}

const AFTER_EOF = Number.MAX_SAFE_INTEGER;

export class XlsbReader {
  private container: ZipReader;
  private sst: SharedStringsTable;
  private styles: StylesReader;
  private buffer: Uint8Array;

  /** 已解压 sheet 缓存，避免分页/渲染重复 inflate。 */
  private sheetBuffers: Map<number, Uint8Array> = new Map();
  /** 每张 sheet 的顺序分页游标。 */
  private pageCursors: Map<number, PageCursor> = new Map();

  private constructor(buffer: Uint8Array) {
    this.buffer = buffer;
    this.container = new ZipReader(buffer);
    this.sst = this.loadSharedStringsTable();
    this.styles = this.loadStylesTable();
  }

  /** 供 Builder / 外部基于已有 buffer 创建实例。 */
  static create(buffer: Uint8Array): XlsbReader {
    return new XlsbReader(buffer);
  }

  private loadSharedStringsTable(): SharedStringsTable {
    const sstBuffer = this.container.getEntryData('xl/sharedStrings.bin');
    const table = new SharedStringsTable();
    if (sstBuffer) {
      table.load(sstBuffer);
    }
    return table;
  }

  private loadStylesTable(): StylesReader {
    const stylesBuffer = this.container.getEntryData('xl/styles.bin');
    const styles = new StylesReader();
    if (stylesBuffer) {
      styles.load(stylesBuffer);
    }
    return styles;
  }

  getSheetInfos(): SheetInfo[] {
    const workbookBuffer = this.container.getEntryData('xl/workbook.bin');
    if (!workbookBuffer) {
      throw new Error('workbook.bin not found');
    }
    const reader = new WorkbookReader(workbookBuffer);
    return reader.parseSheetList();
  }

  forEachRow(sheetIndex: number, handler: RowHandler): void {
    const sheetBuffer = this.getSheetBuffer(sheetIndex);
    const sheetReader = new SheetReader(sheetBuffer, this.sst);
    const styles = this.styles;

    const internalHandler: InternalRowHandler = {
      onRowStart(rowIndex: number, columnCount: number) {
        handler.onRowStart(rowIndex, columnCount);
      },
      onCellNumber(row: number, col: number, value: number, styleIndex: number) {
        const formatCode = styles.getFormatCode(styleIndex);
        handler.onCell(row, col, CellData.number(value, formatCode));
      },
      onCellText(row: number, col: number, value: string, styleIndex: number) {
        handler.onCell(row, col, CellData.text(value));
      },
      onCellBoolean(row: number, col: number, value: boolean, styleIndex: number) {
        handler.onCell(row, col, CellData.bool(value));
      },
      onCellBlank(row: number, col: number, styleIndex: number) {
        handler.onCell(row, col, CellData.blank());
      },
      onRowEnd(rowIndex: number) {
        handler.onRowEnd(rowIndex);
      }
    };

    sheetReader.readRows(internalHandler);
  }

  readRows(sheetIndex: number, startRow: number, batchSize: number): CellData[][] {
    return this.readPage(sheetIndex, startRow, batchSize, false).rows;
  }

  /**
   * 读取分页并保留每行的真实行号（Canvas 视口渲染使用）。
   *
   * 与 readRows 共享同一顺序游标：顺序调用不会重复扫描已读记录；
   * 回退到更早的行时自动重置游标。
   */
  readRowsWithIndex(sheetIndex: number, startRow: number, batchSize: number): IndexedRow[] {
    const page = this.readPage(sheetIndex, startRow, batchSize, true);
    const result: IndexedRow[] = [];
    for (let i = 0; i < page.rows.length; i++) {
      result.push({ row: page.indices![i], cells: page.rows[i] });
    }
    return result;
  }

  /**
   * 读取 sheet 的维度信息（来自 BrtWsDim），不遍历全部单元格。
   */
  getSheetDimension(sheetIndex: number): SheetDimension {
    const buffer = this.getSheetBuffer(sheetIndex);
    let pos = 0;

    while (pos + 2 <= buffer.length) {
      const recordType = readVarInt(buffer, pos);
      const typeSize = varIntSize(recordType);
      pos += typeSize;

      if (pos >= buffer.length) break;

      const recordSize = readVarSize(buffer, pos);
      const sizeBytes = varSizeSize(recordSize);
      pos += sizeBytes;

      if (recordSize < 0 || pos + recordSize > buffer.length) break;

      if (recordType === RecordTypes.BrtWsDim && recordSize >= 16) {
        const lastRow = readIntLE(buffer, pos + 4);
        const lastCol = readIntLE(buffer, pos + 12);
        return {
          rowCount: Math.max(0, lastRow + 1),
          columnCount: Math.max(0, lastCol + 1)
        };
      }

      if (recordType === RecordTypes.BrtBeginSheetData) {
        break;
      }

      pos += recordSize;
    }

    return { rowCount: 0, columnCount: 0 };
  }

  private readPage(
    sheetIndex: number,
    startRow: number,
    batchSize: number,
    withIndices: boolean
  ): { rows: CellData[][]; indices: number[] | null } {
    if (batchSize <= 0) {
      return { rows: [], indices: withIndices ? [] : null };
    }

    let cursor = this.pageCursors.get(sheetIndex);

    // 仅支持向前续读；回退或首次读取时重建游标。
    if (!cursor || startRow < cursor.nextRow) {
      cursor = {
        reader: new SheetReader(this.getSheetBuffer(sheetIndex), this.sst),
        nextRow: 0
      };
      this.pageCursors.set(sheetIndex, cursor);
    }

    // 跳过中间行时不构造 CellData，只前进解析位置。
    if (startRow > cursor.nextRow) {
      const skipped = cursor.reader.skipTo(startRow);
      if (skipped < 0) {
        cursor.nextRow = AFTER_EOF;
        return { rows: [], indices: withIndices ? [] : null };
      }
      cursor.nextRow = skipped;
    }

    const rows: CellData[][] = [];
    const indices: number[] | null = withIndices ? [] : null;
    const next = cursor.reader.readRange(
      startRow,
      startRow + batchSize,
      rows,
      indices,
      this.cellDecoder
    );

    cursor.nextRow = next < 0 ? AFTER_EOF : next;
    return { rows, indices };
  }

  private get cellDecoder(): CellDecoder {
    const styles = this.styles;
    return {
      number(value: number, styleIndex: number): CellData {
        return CellData.number(value, styles.getFormatCode(styleIndex));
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
  }

  private getSheetBuffer(sheetIndex: number): Uint8Array {
    const cached = this.sheetBuffers.get(sheetIndex);
    if (cached) {
      return cached;
    }

    const sheetPath = `xl/worksheets/sheet${sheetIndex + 1}.bin`;
    const buffer = this.container.getEntryData(sheetPath);
    if (!buffer) {
      throw new Error(`Sheet ${sheetIndex} not found: ${sheetPath}`);
    }
    this.sheetBuffers.set(sheetIndex, buffer);
    return buffer;
  }

  hasSharedStrings(): boolean {
    return this.sst.getCount() > 0;
  }

  getStyles(): StylesReader {
    return this.styles;
  }

  close(): void {
    this.pageCursors.clear();
    this.sheetBuffers.clear();
  }

  static builder(): XlsbReaderBuilder {
    return new XlsbReaderBuilder();
  }

  static async fromFile(file: File): Promise<XlsbReader> {
    const buffer = await file.arrayBuffer();
    return new XlsbReader(new Uint8Array(buffer));
  }
}

class XlsbReaderBuilder {
  private options: XlsbReaderOptions = {};

  path(filePath: string): XlsbReaderBuilder {
    this.options.path = filePath;
    return this;
  }

  buffer(data: Uint8Array): XlsbReaderBuilder {
    this.options.buffer = data;
    return this;
  }

  build(): XlsbReader {
    if (this.options.buffer) {
      return XlsbReader.create(this.options.buffer);
    }

    if (this.options.path && typeof require !== 'undefined') {
      const fs = require('fs');
      const data = fs.readFileSync(this.options.path);
      return XlsbReader.create(new Uint8Array(data));
    }

    throw new Error('Either path or buffer must be specified');
  }
}
