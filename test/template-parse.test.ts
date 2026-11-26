import { describe, it, expect } from 'vitest';
import { decodeRk } from '../src/core/biff12/CellCodec';
import { SheetParser } from '../src/core/template/SheetParser';
import { SharedStringsTable } from '../src/core/sst/SharedStringsTable';
import { buildSheet, rowHeader, cellHeader, intLE, utf16le, record } from './helpers/biff';

function rkCell(col: number, rk: number): number[] {
  return record(2, [...cellHeader(col), ...intLE(rk)]);
}

function stCell(col: number, text: string): number[] {
  return record(6, [...cellHeader(col), ...intLE(text.length), ...utf16le(text)]);
}

describe('RK 位标志（bit1=fInt, bit0=fX100）', () => {
  it('四种组合解码正确', () => {
    expect(decodeRk((42 << 2) | 0x02)).toBe(42);
    expect(decodeRk((42 << 2) | 0x03)).toBeCloseTo(0.42, 10);
    expect(decodeRk(0x3FF80000)).toBe(1.5);
    expect(decodeRk(0x3FF80000 | 0x01)).toBeCloseTo(0.015, 10);
  });

  it('负数整数 RK 保留符号', () => {
    expect(decodeRk((-7 << 2) | 0x02)).toBe(-7);
  });

  it('模板解析器与读取器使用同一 RK 解码', () => {
    const buffer = buildSheet([
      rowHeader(0),
      rkCell(0, (42 << 2) | 0x02),
      rkCell(1, (42 << 2) | 0x03),
      rkCell(2, 0x3FF80000),
      rkCell(3, 0x3FF80000 | 0x01)
    ]);

    const parser = new SheetParser(buffer, new SharedStringsTable());
    const cells = parser.parse();
    expect(cells.map(c => c.data.getNumberValue())).toEqual([42, 0.42, 1.5, 0.015]);
  });
});

describe('BrtCellSt 内联字符串', () => {
  it('按 charCount + UTF-16(offset+12) 解析，而不是 SST 索引', () => {
    const sst = new SharedStringsTable();
    sst.addString('共享字符串');

    const buffer = buildSheet([
      rowHeader(3),
      stCell(1, '内联标题')
    ]);

    const parser = new SheetParser(buffer, sst);
    const cells = parser.parse();
    expect(cells.length).toBe(1);
    expect(cells[0].row).toBe(3);
    expect(cells[0].col).toBe(1);
    expect(cells[0].data.getTextValue()).toBe('内联标题');
    expect(parser.findMarker('内联标题')).toEqual({ row: 3, col: 1 });
  });

  it('截断的内联字符串被安全忽略', () => {
    // size=12，但声明 5 个字符，需要 12+10 字节。
    const truncated = record(6, [...cellHeader(0), ...intLE(5)]);
    const buffer = buildSheet([rowHeader(0), truncated]);

    const parser = new SheetParser(buffer, new SharedStringsTable());
    expect(parser.parse()).toEqual([]);
  });

  it('BrtCellIsst 仍按 SST 索引解析', () => {
    const sst = new SharedStringsTable();
    sst.addString('共享字符串');
    const buffer = buildSheet([
      rowHeader(0),
      record(7, [...cellHeader(0), ...intLE(0)])
    ]);

    const parser = new SheetParser(buffer, sst);
    const cells = parser.parse();
    expect(cells.length).toBe(1);
    expect(cells[0].data.getTextValue()).toBe('共享字符串');
  });
});
