import { describe, it, expect } from 'vitest';
import { XlsbWriter } from '../src/api/XlsbWriter';
import { CellData } from '../src/core/cell/CellData';
import { ZipReader } from '../src/core/container/ZipReader';
import { RecordTypes } from '../src/core/biff12/RecordTypes';
import { readVarInt, readVarSize, varIntSize, varSizeSize } from '../src/core/biff12/VarInt';

interface Rec { type: number; size: number; }

function records(buffer: Uint8Array): Rec[] {
  const out: Rec[] = [];
  let pos = 0;
  while (pos < buffer.length) {
    const type = readVarInt(buffer, pos);
    pos += varIntSize(type);
    const size = readVarSize(buffer, pos);
    pos += varSizeSize(size);
    out.push({ type, size });
    pos += size;
  }
  return out;
}

describe('styles.bin 结构兼容性', () => {
  it('BrtFont/BrtFill/BrtBorder 使用完整载荷', () => {
    const writer = XlsbWriter.builder().buffer().build();
    writer.writeBatch('S', [[CellData.text('a'), CellData.number(1)]]);
    const reader = new ZipReader(writer.close());
    const styles = reader.getEntryData('xl/styles.bin')!;
    const recs = records(styles);

    expect(recs.find(r => r.type === RecordTypes.BrtFont)?.size).toBe(39);
    expect(recs.filter(r => r.type === RecordTypes.BrtFill).map(r => r.size)).toEqual([68, 68]);
    expect(recs.find(r => r.type === RecordTypes.BrtBorder)?.size).toBe(51);
  });

  it('不写非必需且历史载荷错误的页设置记录', () => {
    const writer = XlsbWriter.builder().buffer().build();
    writer.writeBatch('S', [[CellData.text('a'), CellData.number(1)]]);
    const reader = new ZipReader(writer.close());
    const sheet = reader.getEntryData('xl/worksheets/sheet1.bin')!;
    const types = new Set(records(sheet).map(r => r.type));

    expect(types.has(RecordTypes.BrtDrawing)).toBe(false);
    expect(types.has(RecordTypes.BrtPageSetupView)).toBe(false);
    expect(types.has(RecordTypes.BrtPageSetup)).toBe(false);
  });
});
