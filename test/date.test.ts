import { describe, it, expect } from 'vitest';
import {
  timestampToExcelDate,
  excelDateToTimestamp
} from '../src/utils/DateUtils';
import { formatCell } from '../src/utils/FormatUtils';
import { XlsbWriter } from '../src/api/XlsbWriter';
import { XlsbReader } from '../src/api/XlsbReader';
import { CellData } from '../src/core/cell/CellData';

const DAY = 24 * 60 * 60 * 1000;

describe('Excel 日期序列号（1899-12-30 原点）', () => {
  it('1899-12-30 为序列号 0', () => {
    expect(timestampToExcelDate(Date.UTC(1899, 11, 30))).toBe(0);
  });

  it('1900 闰年边界与 Excel 序列号一致', () => {
    expect(timestampToExcelDate(Date.UTC(1900, 0, 1))).toBe(1);
    expect(timestampToExcelDate(Date.UTC(1900, 1, 28))).toBe(59);
    expect(timestampToExcelDate(Date.UTC(1900, 2, 1))).toBe(61);
    expect(excelDateToTimestamp(1)).toBe(Date.UTC(1900, 0, 1));
  });

  it('2024-01-01 为序列号 45292', () => {
    expect(timestampToExcelDate(Date.UTC(2024, 0, 1))).toBe(45292);
    expect(excelDateToTimestamp(45292)).toBe(Date.UTC(2024, 0, 1));
  });

  it('带小数时间往返不丢精度', () => {
    const timestamp = Date.UTC(2024, 5, 15, 13, 30, 0);
    const serial = timestampToExcelDate(timestamp);
    expect(serial).toBe(45458.5625);
    expect(excelDateToTimestamp(serial)).toBe(timestamp);
    expect(timestampToExcelDate(Date.UTC(2024, 0, 1) + 12 * 60 * 60 * 1000)).toBe(45292.5);
  });

  it('日期格式化使用同一原点', () => {
    expect(formatCell(45292, 'yyyy-mm-dd').text).toBe('2024-01-01');
  });

  it('写入 XLSB 的日期序列号为 45292，读回无 ±1 漂移', () => {
    const writer = XlsbWriter.builder().buffer().build();
    const timestamp = Date.UTC(2024, 0, 1);
    writer.writeBatch('dates', [
      [CellData.date(timestamp), CellData.number(45292)],
      [CellData.date(Date.UTC(2024, 0, 1) + DAY / 2), CellData.number(0)]
    ]);
    const buffer = writer.close() as Uint8Array;
    expect(buffer).toBeInstanceOf(Uint8Array);

    const reader = XlsbReader.builder().buffer(buffer).build();
    const rows = reader.readRows(0, 0, 10);
    expect(rows.length).toBe(2);
    expect(rows[0][0].getNumberValue()).toBe(45292);
    expect(rows[0][1].getNumberValue()).toBe(45292);
    expect(rows[1][0].getNumberValue()).toBe(45292.5);
    reader.close();
  });
});
