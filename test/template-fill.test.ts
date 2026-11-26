import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { XlsbWriter } from '../src/api/XlsbWriter';
import { XlsbReader } from '../src/api/XlsbReader';

function templateBuffer(): Uint8Array {
  const templatePath = path.join(process.cwd(), 'examples/templates/demo_template.xlsb');
  return new Uint8Array(fs.readFileSync(templatePath));
}

function fillWithStreaming(): Uint8Array {
  const writer = XlsbWriter.builder()
    .templateBuffer(templateBuffer())
    .buffer()
    .build();

  writer.startFill(0, 12, 8);
  writer.fillRows([['孙八', '成都', 40, '男']]);
  writer.fillRows([
    ['周九', '武汉', 33, '女'],
    ['吴十', '南京', 27, '男']
  ]);
  writer.endFill();

  return writer.close() as Uint8Array;
}

describe('模板流式填充', () => {
  it('fillRows 边收边写，输出可读且覆盖标记位置', () => {
    const output = fillWithStreaming();
    const reader = XlsbReader.builder().buffer(output).build();
    const rows = reader.readRows(0, 0, 100);

    expect(rows[10][8].getTextValue()).toBe('部门人员统计');
    expect(rows[11][9].getTextValue()).toBe('籍贯');
    expect(rows[12][8].getTextValue()).toBe('孙八');
    expect(rows[13][8].getTextValue()).toBe('周九');
    expect(rows[14][8].getTextValue()).toBe('吴十');
    expect(rows[14][10].getNumberValue()).toBe(27);

    reader.close();
  });

  it('fillBatch 与流式填充结果一致', () => {
    const writer = XlsbWriter.builder()
      .templateBuffer(templateBuffer())
      .buffer()
      .build();

    writer.fillBatch(0, [
      ['甲', '北京', 20, '男'],
      ['乙', '上海', 30, '女']
    ], 12, 8);

    const output = writer.close() as Uint8Array;
    const reader = XlsbReader.builder().buffer(output).build();
    const rows = reader.readRows(0, 0, 100);

    expect(rows[12][8].getTextValue()).toBe('甲');
    expect(rows[13][9].getTextValue()).toBe('上海');

    reader.close();
  });
});
