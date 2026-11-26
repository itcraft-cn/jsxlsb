import { describe, it, expect } from 'vitest';
import { XlsbWriter } from '../src/api/XlsbWriter';
import { XlsbReader } from '../src/api/XlsbReader';
import { CellData } from '../src/core/cell/CellData';

const TOTAL_ROWS = 5000;
const COLUMNS = 3;

function buildWorkbook(totalRows: number): Uint8Array {
  const writer = XlsbWriter.builder().buffer().build();
  writer.startSheet('data', COLUMNS);

  const chunkSize = 500;
  for (let offset = 0; offset < totalRows; offset += chunkSize) {
    const count = Math.min(chunkSize, totalRows - offset);
    const chunk: CellData[][] = new Array(count);
    for (let r = 0; r < count; r++) {
      const rowIndex = offset + r;
      chunk[r] = [
        CellData.text(`R${rowIndex}`),
        CellData.number(rowIndex),
        CellData.number(rowIndex * 2)
      ];
    }
    writer.writeRows(chunk);
  }

  writer.endSheet();
  return writer.close() as Uint8Array;
}

describe('分页读取顺序游标', () => {
  it('顺序分页命中所有行且边界正确', () => {
    const buffer = buildWorkbook(TOTAL_ROWS);
    const reader = XlsbReader.builder().buffer(buffer).build();

    let offset = 0;
    let pages = 0;
    while (offset < TOTAL_ROWS) {
      const rows = reader.readRows(0, offset, 1000);
      const expected = Math.min(1000, TOTAL_ROWS - offset);
      expect(rows.length).toBe(expected);
      expect(rows[0][0].getTextValue()).toBe(`R${offset}`);
      expect(rows[rows.length - 1][0].getTextValue()).toBe(`R${offset + expected - 1}`);
      expect(rows[0][1].getNumberValue()).toBe(offset);
      offset += rows.length;
      pages++;
    }

    expect(pages).toBe(5);
    expect(reader.readRows(0, offset, 1000)).toEqual([]);
    reader.close();
  });

  it('回退读取自动重置游标', () => {
    const buffer = buildWorkbook(TOTAL_ROWS);
    const reader = XlsbReader.builder().buffer(buffer).build();

    expect(reader.readRows(0, 4000, 10)[0][0].getTextValue()).toBe('R4000');

    const backward = reader.readRows(0, 1500, 10);
    expect(backward.length).toBe(10);
    expect(backward[0][0].getTextValue()).toBe('R1500');
    expect(backward[9][0].getTextValue()).toBe('R1509');

    reader.close();
  });

  it('向前跳过中间行不构造中间结果', () => {
    const buffer = buildWorkbook(TOTAL_ROWS);
    const reader = XlsbReader.builder().buffer(buffer).build();

    const rows = reader.readRows(0, 2000, 5);
    expect(rows.length).toBe(5);
    expect(rows[0][0].getTextValue()).toBe('R2000');
    expect(rows[4][1].getNumberValue()).toBe(2004);

    reader.close();
  });

  it('readRowsWithIndex 返回真实行号', () => {
    const buffer = buildWorkbook(TOTAL_ROWS);
    const reader = XlsbReader.builder().buffer(buffer).build();

    const rows = reader.readRowsWithIndex(0, 777, 3);
    expect(rows.map(r => r.row)).toEqual([777, 778, 779]);
    expect(rows[0].cells[0].getTextValue()).toBe('R777');

    reader.close();
  });

  it('getSheetDimension 不遍历单元格即可拿到行列数', () => {
    const buffer = buildWorkbook(TOTAL_ROWS);
    const reader = XlsbReader.builder().buffer(buffer).build();

    expect(reader.getSheetDimension(0)).toEqual({
      rowCount: TOTAL_ROWS,
      columnCount: COLUMNS
    });

    reader.close();
  });
});
