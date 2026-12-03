import { Biff12Writer } from '../biff12/Biff12Writer';
import { RecordTypes } from '../biff12/RecordTypes';

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// 与 formulon/justybase 一致、已被 9 个读取器验证的默认样式记录
const DEFAULT_FONT = hexToBytes(
  'dc000000900100000002000001400000000000000007000000430061006c006900620072006900'
);
const DEFAULT_FILL_0 = hexToBytes(
  '0000000005ff00000000000005ff000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'
);
const DEFAULT_FILL_1 = hexToBytes(
  '1100000005ff00000000000005ff000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000'
);
const DEFAULT_BORDER = hexToBytes(
  '00000005ff000000000000000005ff000000000000000005ff000000000000000005ff000000000000000005ff000000000000'
);

export class StylesWriter {
  private dateFormats: string[] = [];
  private formatRegistry: Map<string, number> = new Map();
  private styleRegistry: Map<string, number> = new Map();
  private nextFormatId: number = 164;

  addDateFormat(formatCode: string): number {
    if (this.styleRegistry.has(formatCode)) {
      return this.styleRegistry.get(formatCode)!;
    }
    const styleId = this.dateFormats.length + 1;
    const formatId = this.nextFormatId++;
    this.formatRegistry.set(formatCode, formatId);
    this.styleRegistry.set(formatCode, styleId);
    this.dateFormats.push(formatCode);
    return styleId;
  }

  toBiff12Bytes(): Uint8Array {
    const w = new Biff12Writer();

    w.writeEmptyRecord(RecordTypes.BrtBeginCellStyleXFs);

    this.writeFormats(w);
    this.writeFonts(w);
    this.writeFills(w);
    this.writeBorders(w);

    this.writeCellStyleXFs2(w);

    this.writeStyles(w);

    w.writeEmptyRecord(RecordTypes.BrtEndCellStyleXFs);

    return w.toUint8Array();
  }

  private writeFormats(w: Biff12Writer): void {
    w.writeRecordHeader(RecordTypes.BrtBeginFmts, 4);
    w.writeIntLE(this.dateFormats.length);

    for (let i = 0; i < this.dateFormats.length; i++) {
      const formatCode = this.dateFormats[i];
      const formatId = this.formatRegistry.get(formatCode) || 164 + i;
      this.writeBrtFmt(w, formatId, formatCode);
    }

    w.writeEmptyRecord(RecordTypes.BrtEndFmts);
  }

  private writeBrtFmt(w: Biff12Writer, formatId: number, formatString: string): void {
    const strLen = formatString.length;
    const recordSize = 2 + 4 + strLen * 2;

    w.writeRecordHeader(RecordTypes.BrtFmt, recordSize);
    w.writeBytes([formatId & 0xFF, (formatId >> 8) & 0xFF]);
    w.writeIntLE(strLen);

    for (let i = 0; i < strLen; i++) {
      const code = formatString.charCodeAt(i);
      w.writeBytes([code & 0xFF, (code >> 8) & 0xFF]);
    }
  }

  private writeFonts(w: Biff12Writer): void {
    w.writeRecordHeader(RecordTypes.BrtBeginFonts, 4);
    w.writeIntLE(1);

    this.writeBrtFont(w);

    w.writeEmptyRecord(RecordTypes.BrtEndFonts);
  }

  private writeBrtFont(w: Biff12Writer): void {
    w.writeRecordHeader(RecordTypes.BrtFont, DEFAULT_FONT.length);
    w.writeBytes(DEFAULT_FONT);
  }

  private writeFills(w: Biff12Writer): void {
    w.writeRecordHeader(RecordTypes.BrtBeginFills, 4);
    w.writeIntLE(2);

    this.writeBrtFill(w, DEFAULT_FILL_0);
    this.writeBrtFill(w, DEFAULT_FILL_1);

    w.writeEmptyRecord(RecordTypes.BrtEndFills);
  }

  private writeBrtFill(w: Biff12Writer, data: Uint8Array): void {
    w.writeRecordHeader(RecordTypes.BrtFill, data.length);
    w.writeBytes(data);
  }

  private writeBorders(w: Biff12Writer): void {
    w.writeRecordHeader(RecordTypes.BrtBeginBorders, 4);
    w.writeIntLE(1);

    w.writeRecordHeader(RecordTypes.BrtBorder, DEFAULT_BORDER.length);
    w.writeBytes(DEFAULT_BORDER);

    w.writeEmptyRecord(RecordTypes.BrtEndBorders);
  }

  private writeCellStyleXFs2(w: Biff12Writer): void {
    w.writeRecordHeader(RecordTypes.BrtBeginXFs, 4);
    w.writeIntLE(1);

    const data = [
      0xFF, 0xFF, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x10, 0x10, 0x00, 0x00
    ];
    w.writeRecordHeader(RecordTypes.BrtXF, 16);
    w.writeBytes(data);

    w.writeEmptyRecord(RecordTypes.BrtEndXFs);
  }

  private writeStyles(w: Biff12Writer): void {
    const count = 1 + this.dateFormats.length;

    w.writeRecordHeader(RecordTypes.BrtBeginStyles, 4);
    w.writeIntLE(count);

    this.writeStyleXF(w, 0, true);

    for (let i = 0; i < this.dateFormats.length; i++) {
      const formatCode = this.dateFormats[i];
      const formatId = this.formatRegistry.get(formatCode) || 164 + i;
      this.writeStyleXF(w, formatId, false);
    }

    w.writeEmptyRecord(RecordTypes.BrtEndStyles);
  }

  private writeStyleXF(w: Biff12Writer, formatId: number, isFirst: boolean): void {
    const data: number[] = [
      0x00, 0x00,
      formatId & 0xFF, (formatId >> 8) & 0xFF,
      0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
      0x10, 0x10, isFirst ? 0x00 : 0x01, 0x00
    ];
    w.writeRecordHeader(RecordTypes.BrtXF, 16);
    w.writeBytes(data);
  }
}