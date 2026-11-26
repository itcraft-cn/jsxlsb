import { CellData } from '../cell/CellData';
import { CellType } from '../cell/CellType';
import { SharedStringsTable } from '../sst/SharedStringsTable';
import { Biff12Writer } from '../biff12/Biff12Writer';
import { RecordTypes } from '../biff12/RecordTypes';
import { timestampToExcelDate } from '../../utils/DateUtils';
import { CellInfo, MergeCell } from '../template/SheetParser';
import { SheetLimits } from '../limits';

const MIN_RK_INTEGER = -536870912;
const MAX_RK_INTEGER = 536870911;

export interface CellDataSupplier {
  get(row: number, col: number): CellData | null;
}

export class SheetWriter {
  private sst: SharedStringsTable;
  private stylesWriter: any = null;
  private defaultDateStyleId: number = 0;
  private streamingWriter: Biff12Writer | null = null;
  private streamingColumnCount: number = 0;
  private streamingDimLastRowOffset: number = 0;
  private streamingLimits: SheetLimits | null = null;

  private templateWriter: Biff12Writer | null = null;
  private templateLimits: SheetLimits | null = null;
  private templateStartRow: number = 0;
  private templateStartCol: number = 0;
  private templateCurrentRow: number = 0;
  private templateTotalCols: number = 0;
  private templateMaxRow: number = -1;
  private templateMergeCells: MergeCell[] = [];
  private templateDimLastRowOffset: number = 0;
  private templateDimLastColOffset: number = 0;
  private templateCellsByRow: Map<number, CellInfo[]> = new Map();

  constructor(sst: SharedStringsTable, stylesWriter?: any) {
    this.sst = sst;
    if (stylesWriter) {
      this.stylesWriter = stylesWriter;
      this.defaultDateStyleId = 0;
    }
  }

  writeSheet(supplier: CellDataSupplier, rowCount: number, columnCount: number): Uint8Array {
    const limits = SheetLimits.begin(columnCount);
    columnCount = limits.columns();
    rowCount = limits.rows(0, rowCount);

    const w = new Biff12Writer();

    this.writeSheetHeader(w, rowCount, columnCount);

    w.writeEmptyRecord(RecordTypes.BrtBeginSheetData);

    for (let row = 0; row < rowCount; row++) {
      this.writeBrtRowHdr(w, row, columnCount);

      for (let col = 0; col < columnCount; col++) {
        const data = supplier.get(row, col);
        if (data && data.type) {
          this.writeCell(w, row, col, data);
        }
      }
    }

    this.writeSheetFooter(w);

    return w.toUint8Array();
  }

  startStreaming(columnCount: number): void {
    const limits = SheetLimits.begin(columnCount);
    columnCount = limits.columns();

    this.streamingWriter = new Biff12Writer();
    this.streamingColumnCount = columnCount;
    this.streamingLimits = limits;

    // 前导先写维度（last_row 先置 0），结束时按偏移回填。
    const offsets = this.writeSheetHeader(this.streamingWriter, 0, columnCount);
    this.streamingDimLastRowOffset = offsets.lastRowOffset;
    this.streamingWriter.writeEmptyRecord(RecordTypes.BrtBeginSheetData);
  }

  appendRows(supplier: CellDataSupplier, startRow: number, batchSize: number, columnCount: number): void {
    if (!this.streamingWriter || !this.streamingLimits) {
      throw new Error('Streaming not started, call startStreaming() first');
    }

    const rows = this.streamingLimits.rows(startRow, batchSize);
    const cols = this.streamingColumnCount;

    for (let row = startRow; row < startRow + rows; row++) {
      this.writeBrtRowHdr(this.streamingWriter, row, cols);

      for (let col = 0; col < cols; col++) {
        const data = supplier.get(row, col);
        if (data && data.type) {
          this.writeCell(this.streamingWriter, row, col, data);
        }
      }
    }
  }

  finalizeStreaming(totalRows: number, columnCount: number): Uint8Array {
    if (!this.streamingWriter) {
      throw new Error('Streaming not started');
    }

    const lastRow = totalRows > 0 ? totalRows - 1 : 0;
    this.streamingWriter.setUint32At(this.streamingDimLastRowOffset, lastRow);

    this.writeSheetFooter(this.streamingWriter);

    const result = this.streamingWriter.toUint8Array();
    this.streamingWriter = null;
    this.streamingColumnCount = 0;
    this.streamingLimits = null;

    return result;
  }

  /** 写入 sheet 前导，返回 BrtWsDim 中 last_row / last_col 字段的字节偏移（用于回填）。 */
  private writeSheetHeader(
    w: Biff12Writer,
    rowCount: number,
    columnCount: number
  ): { lastRowOffset: number; lastColOffset: number } {
    w.writeEmptyRecord(RecordTypes.BrtBeginSheet);

    this.writeBrtWsProp(w);

    const dimOffset = w.size();
    const lastRow = rowCount > 0 ? rowCount - 1 : 0;
    const lastCol = columnCount > 0 ? columnCount - 1 : 0;
    w.writeRecordHeader(RecordTypes.BrtWsDim, 16);
    w.writeIntLE(0);
    w.writeIntLE(lastRow);
    w.writeIntLE(0);
    w.writeIntLE(lastCol);

    this.writeViewRecords(w);

    // type varint(2) + varsize(1) + payload；last_row 在 payload+4，last_col 在 payload+12。
    return {
      lastRowOffset: dimOffset + 2 + 1 + 4,
      lastColOffset: dimOffset + 2 + 1 + 12
    };
  }

  private writeSheetFooter(w: Biff12Writer): void {
    w.writeEmptyRecord(RecordTypes.BrtEndSheetData);

    this.writePageSetupRecords(w);

    w.writeEmptyRecord(RecordTypes.BrtEndSheet);
  }

  private writeBrtRowHdr(w: Biff12Writer, row: number, colCount: number): void {
    const numSpans = colCount > 0 ? Math.ceil(colCount / 1024) : 0;

    // 常见路径：单 span（列数 <= 1024），固定 27 字节整块写出。
    if (numSpans === 1) {
      const b = new Array<number>(27).fill(0);
      b[0] = RecordTypes.BrtRowHdr;
      b[1] = 25;
      b[2] = row & 0xFF;
      b[3] = (row >>> 8) & 0xFF;
      b[4] = (row >>> 16) & 0xFF;
      b[5] = (row >>> 24) & 0xFF;
      b[10] = 0x0E;
      b[11] = 0x01;
      b[15] = 1;
      const last = colCount - 1;
      b[23] = last & 0xFF;
      b[24] = (last >>> 8) & 0xFF;
      b[25] = (last >>> 16) & 0xFF;
      b[26] = (last >>> 24) & 0xFF;
      w.writeBytes(b);
      return;
    }

    const recordSize = 4 + 4 + 2 + 3 + 4 + (numSpans * 8);
    w.writeRecordHeader(RecordTypes.BrtRowHdr, recordSize);
    w.writeIntLE(row);
    w.writeIntLE(0);
    w.writeBytes([0x0E, 0x01]);
    w.writeBytes([0x00, 0x00, 0x00]);
    w.writeIntLE(numSpans);

    for (let seg = 0; seg < numSpans; seg++) {
      const segStartCol = seg * 1024;
      const segEndCol = Math.min((seg + 1) * 1024 - 1, colCount - 1);
      w.writeIntLE(segStartCol);
      w.writeIntLE(segEndCol);
    }
  }

  private writeCell(w: Biff12Writer, row: number, col: number, data: CellData, styleIndex: number = -1): void {
    const actualStyleIndex = styleIndex >= 0 ? styleIndex : this.getStyleIdForFormat(data);
    
    switch (data.type) {
      case CellType.NUMBER:
        const num = data.value as number;
        if (num === Math.floor(num) && num >= MIN_RK_INTEGER && num <= MAX_RK_INTEGER) {
          this.writeBrtCellRk(w, col, num, actualStyleIndex);
        } else {
          this.writeBrtCellReal(w, col, num, actualStyleIndex);
        }
        break;

      case CellType.TEXT:
        const sstIdx = this.sst.addString(data.value as string);
        this.writeBrtCellIsst(w, col, sstIdx, actualStyleIndex);
        break;

      case CellType.DATE:
        const timestamp = data.value as number;
        const excelDate = timestampToExcelDate(timestamp);
        const dateStyleIndex = styleIndex >= 0 ? styleIndex : this.getDateStyleIdForFormat(data);
        this.writeBrtCellReal(w, col, excelDate, dateStyleIndex);
        break;

      case CellType.BOOLEAN:
        this.writeBrtCellBool(w, col, data.value as boolean, actualStyleIndex);
        break;

      case CellType.BLANK:
        // 空白单元格不生成记录（与 jxlsb/rxlsb 一致），避免文件膨胀。
        break;

      default:
        throw new Error('Unknown cell type: ' + data.type);
    }
  }

  private getStyleIdForFormat(data: CellData): number {
    if (!data.hasFormatCode()) {
      return 0;
    }
    if (!this.stylesWriter) {
      return 0;
    }
    return this.stylesWriter.addDateFormat(data.formatCode!);
  }

  private getDateStyleIdForFormat(data: CellData): number {
    if (!data.hasFormatCode()) {
      return this.defaultDateStyleId;
    }
    if (!this.stylesWriter) {
      return this.defaultDateStyleId;
    }
    return this.stylesWriter.addDateFormat(data.formatCode!);
  }

  private writeBrtCellRk(w: Biff12Writer, col: number, value: number, styleIndex: number): void {
    const b = new Array<number>(14).fill(0);
    b[0] = RecordTypes.BrtCellRk;
    b[1] = 12;
    w.writeCellHeader(b, 2, col, styleIndex);
    const rk = this.encodeRk(value);
    b[10] = rk & 0xFF;
    b[11] = (rk >>> 8) & 0xFF;
    b[12] = (rk >>> 16) & 0xFF;
    b[13] = (rk >>> 24) & 0xFF;
    w.writeBytes(b);
  }

  private writeBrtCellReal(w: Biff12Writer, col: number, value: number, styleIndex: number): void {
    const b = new Array<number>(18).fill(0);
    b[0] = RecordTypes.BrtCellReal;
    b[1] = 16;
    w.writeCellHeader(b, 2, col, styleIndex);
    const dv = new DataView(new ArrayBuffer(8));
    dv.setFloat64(0, value, true);
    for (let i = 0; i < 8; i++) b[10 + i] = dv.getUint8(i);
    w.writeBytes(b);
  }

  private writeBrtCellBool(w: Biff12Writer, col: number, value: boolean, styleIndex: number): void {
    const b = new Array<number>(11).fill(0);
    b[0] = RecordTypes.BrtCellBool;
    b[1] = 9;
    w.writeCellHeader(b, 2, col, styleIndex);
    b[10] = value ? 1 : 0;
    w.writeBytes(b);
  }

  private writeBrtCellIsst(w: Biff12Writer, col: number, sstIndex: number, styleIndex: number): void {
    const b = new Array<number>(14).fill(0);
    b[0] = RecordTypes.BrtCellIsst;
    b[1] = 12;
    w.writeCellHeader(b, 2, col, styleIndex);
    b[10] = sstIndex & 0xFF;
    b[11] = (sstIndex >>> 8) & 0xFF;
    b[12] = (sstIndex >>> 16) & 0xFF;
    b[13] = (sstIndex >>> 24) & 0xFF;
    w.writeBytes(b);
  }

  private writeBrtCellBlank(w: Biff12Writer, col: number, styleIndex: number): void {
    const b = new Array<number>(10).fill(0);
    b[0] = RecordTypes.BrtCellBlank;
    b[1] = 8;
    w.writeCellHeader(b, 2, col, styleIndex);
    w.writeBytes(b);
  }

  private encodeRk(value: number): number {
    // 标准 RK 整数形式：num(30 位有符号)<<2 | fInt(bit1)=1
    return (((value << 2) | 0x02) >>> 0);
  }

  private writeBrtWsProp(w: Biff12Writer): void {
    const data = [
      0xC9, 0x04, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
      0xFF, 0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00
    ];
    w.writeRecordHeader(RecordTypes.BrtWsProp, data.length);
    w.writeBytes(data);
  }

  private writeViewRecords(w: Biff12Writer): void {
    w.writeEmptyRecord(RecordTypes.BrtBeginWsViews);

    const wsViewData = [
      0xDC, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x40, 0x00, 0x00, 0x00, 0x64, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    ];
    w.writeRecordHeader(RecordTypes.BrtBeginWsView, wsViewData.length);
    w.writeBytes(wsViewData);

    const selData = [
      0x03, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
      0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
      0x06, 0x00, 0x00, 0x00, 0x07, 0x00, 0x00, 0x00,
      0x07, 0x00, 0x00, 0x00
    ];
    w.writeRecordHeader(RecordTypes.BrtSel, selData.length);
    w.writeBytes(selData);

    w.writeEmptyRecord(RecordTypes.BrtEndWsView);
    w.writeEmptyRecord(RecordTypes.BrtEndWsViews);

    const fmtInfoData = [
      0x00, 0x09, 0x00, 0x00, 0x08, 0x00, 0x0E, 0x01,
      0x00, 0x00, 0x00, 0x00
    ];
    w.writeRecordHeader(RecordTypes.BrtWsFmtInfo, fmtInfoData.length);
    w.writeBytes(fmtInfoData);
  }

  private writePageSetupRecords(w: Biff12Writer): void {
    const drawingData = [
      0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00,
      0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x01, 0x00, 0x00, 0x00
    ];
    w.writeRecordHeader(RecordTypes.BrtDrawing, drawingData.length);
    w.writeBytes(drawingData);

    const psViewData = [0x10, 0x00];
    w.writeRecordHeader(RecordTypes.BrtPageSetupView, psViewData.length);
    w.writeBytes(psViewData);

    const psData = [
      0x00, 0x00, 0x00, 0x00, 0x00, 0xE8, 0x3F, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0xE8, 0x3F, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0xF0, 0x3F, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0xF0, 0x3F, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0xE0, 0x3F, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0xE0, 0x3F
    ];
    w.writeRecordHeader(RecordTypes.BrtPageSetup, psData.length);
    w.writeBytes(psData);
  }

  getStreamingColumnCount(): number {
    return this.streamingColumnCount;
  }

  writeSheetWithTemplate(
    supplier: CellDataSupplier,
    rowCount: number,
    columnCount: number,
    startRow: number,
    startCol: number,
    templateCells: CellInfo[],
    templateMaxRow: number,
    templateMaxCol: number,
    mergeCells: MergeCell[]
  ): Uint8Array {
    this.startTemplateStreaming(
      startRow, startCol, columnCount,
      templateCells, templateMaxRow, templateMaxCol, mergeCells
    );

    for (let i = 0; i < rowCount; i++) {
      const absoluteRow = startRow + i;
      const row: CellData[] = new Array<CellData>(columnCount);
      for (let c = 0; c < columnCount; c++) {
        row[c] = supplier.get(absoluteRow, startCol + c) || CellData.blank();
      }
      this.appendTemplateRows([row]);
    }

    return this.finalizeTemplateStreaming();
  }

  /**
   * 开始模板流式填充：只写 sheet 前导与填充区之前的模板行，
   * 不再把后续数据行整表驻留。
   */
  startTemplateStreaming(
    startRow: number,
    startCol: number,
    columnCount: number,
    templateCells: CellInfo[],
    templateMaxRow: number,
    templateMaxCol: number,
    mergeCells: MergeCell[]
  ): void {
    if (this.templateWriter) {
      throw new Error('Template streaming already started');
    }

    const requestedCols = Math.max(templateMaxCol + 1, startCol + Math.max(0, columnCount));
    const limits = SheetLimits.begin(requestedCols);
    this.templateLimits = limits;
    this.templateTotalCols = limits.columns();
    this.templateStartRow = startRow;
    this.templateStartCol = startCol;
    this.templateCurrentRow = 0;
    this.templateMaxRow = templateMaxRow;
    this.templateMergeCells = mergeCells;

    this.templateCellsByRow = new Map();
    for (const cell of templateCells) {
      const list = this.templateCellsByRow.get(cell.row);
      if (list) {
        list.push(cell);
      } else {
        this.templateCellsByRow.set(cell.row, [cell]);
      }
    }

    const w = new Biff12Writer();
    this.templateWriter = w;
    const offsets = this.writeSheetHeader(w, 0, this.templateTotalCols);
    this.templateDimLastRowOffset = offsets.lastRowOffset;
    this.templateDimLastColOffset = offsets.lastColOffset;
    w.writeEmptyRecord(RecordTypes.BrtBeginSheetData);

    // 填充区之前的模板行/空行立即写出（受行上限策略约束）。
    const preRows = this.templateLimits.rows(0, Math.max(0, startRow));
    for (; this.templateCurrentRow < preRows; this.templateCurrentRow++) {
      this.emitTemplateRow(this.templateCurrentRow, null);
    }
  }

  /**
   * 追加一批填充数据行：边收边序列化，不在 SheetWriter 内累积整表。
   */
  appendTemplateRows(rows: CellData[][]): void {
    if (!this.templateWriter || !this.templateLimits) {
      throw new Error('Template streaming not started, call startTemplateStreaming() first');
    }

    for (const rowData of rows) {
      const allowed = this.templateLimits.rows(this.templateCurrentRow, 1);
      if (allowed <= 0) {
        return;
      }

      const neededCols = this.templateStartCol + rowData.length;
      if (neededCols > this.templateTotalCols) {
        this.templateTotalCols = Math.max(
          this.templateTotalCols,
          SheetLimits.begin(neededCols).columns()
        );
      }

      this.emitTemplateRow(this.templateCurrentRow, rowData);
      this.templateCurrentRow++;
    }
  }

  finalizeTemplateStreaming(): Uint8Array {
    if (!this.templateWriter || !this.templateLimits) {
      throw new Error('Template streaming not started');
    }

    const w = this.templateWriter;
    let totalRows = Math.max(this.templateCurrentRow, this.templateMaxRow + 1);
    totalRows = this.templateLimits.rows(0, totalRows);

    for (; this.templateCurrentRow < totalRows; this.templateCurrentRow++) {
      this.emitTemplateRow(this.templateCurrentRow, null);
    }

    const lastRow = totalRows > 0 ? totalRows - 1 : 0;
    const lastCol = this.templateTotalCols > 0 ? this.templateTotalCols - 1 : 0;
    w.setUint32At(this.templateDimLastRowOffset, lastRow);
    w.setUint32At(this.templateDimLastColOffset, lastCol);

    this.writeSheetFooterWithMerge(w, this.templateMergeCells);

    const result = w.toUint8Array();
    this.resetTemplateState();
    return result;
  }

  private emitTemplateRow(row: number, fillRow: CellData[] | null): void {
    const w = this.templateWriter;
    if (!w) {
      return;
    }

    this.writeBrtRowHdr(w, row, this.templateTotalCols);

    const cells = this.templateCellsByRow.get(row);
    const fillEnd = fillRow ? this.templateStartCol + fillRow.length : -1;

    if (cells) {
      for (const cell of cells) {
        if (cell.col >= this.templateTotalCols) continue;
        const inFillArea = fillRow !== null &&
          cell.col >= this.templateStartCol &&
          cell.col < fillEnd;
        if (!inFillArea) {
          this.writeCellWithStyle(w, cell.row, cell.col, cell.data, cell.styleIndex);
        }
      }
    }

    if (fillRow) {
      const maxCol = this.templateTotalCols - 1;
      for (let i = 0; i < fillRow.length; i++) {
        const col = this.templateStartCol + i;
        if (col > maxCol) break;
        const data = fillRow[i];
        if (data && data.type && data.type !== CellType.BLANK) {
          this.writeCell(w, row, col, data);
        }
      }
    }
  }

  private resetTemplateState(): void {
    this.templateWriter = null;
    this.templateLimits = null;
    this.templateCellsByRow.clear();
    this.templateMergeCells = [];
    this.templateCurrentRow = 0;
    this.templateTotalCols = 0;
    this.templateMaxRow = -1;
  }

  private writeCellWithStyle(w: Biff12Writer, row: number, col: number, data: CellData, styleIndex: number): void {
    this.writeCell(w, row, col, data, styleIndex);
  }

  private writeSheetFooterWithMerge(w: Biff12Writer, mergeCells: MergeCell[]): void {
    w.writeEmptyRecord(RecordTypes.BrtEndSheetData);

    if (mergeCells && mergeCells.length > 0) {
      this.writeMergeCells(w, mergeCells);
    }

    this.writePageSetupRecords(w);
    w.writeEmptyRecord(RecordTypes.BrtEndSheet);
  }

  private writeMergeCells(w: Biff12Writer, mergeCells: MergeCell[]): void {
    w.writeRecordHeader(RecordTypes.BrtBeginMergeCells, 4);
    w.writeIntLE(mergeCells.length);

    for (const merge of mergeCells) {
      w.writeRecordHeader(RecordTypes.BrtMergeCell, 16);
      w.writeIntLE(merge.rowFirst);
      w.writeIntLE(merge.rowLast);
      w.writeIntLE(merge.colFirst);
      w.writeIntLE(merge.colLast);
    }

    w.writeEmptyRecord(RecordTypes.BrtEndMergeCells);
  }
}