/* eslint-disable no-console */
const fs = require('fs');
const { XlsbWriter, XlsbReader, CellData } = require('../dist/jsxlsb.js');

const PAGE_SIZE = 10000;
const COLUMNS = 4;

function createRow(row) {
  return [
    CellData.text(`Name-${row}`),
    CellData.number(row),
    CellData.number(row * 10),
    CellData.number(row / 7.0)
  ];
}

function writeWorkbook(path, totalRows) {
  const writer = XlsbWriter.builder().path(path).build();
  writer.startSheet('data', COLUMNS);

  const chunkSize = 10000;
  for (let offset = 0; offset < totalRows; offset += chunkSize) {
    const count = Math.min(chunkSize, totalRows - offset);
    const chunk = new Array(count);
    for (let r = 0; r < count; r++) {
      chunk[r] = createRow(offset + r);
    }
    writer.writeRows(chunk);
  }

  writer.endSheet();
  writer.close();
}

function benchmarkRead(path, totalRows) {
  const buffer = fs.readFileSync(path);
  const reader = XlsbReader.builder().buffer(new Uint8Array(buffer)).build();

  const started = process.hrtime.bigint();
  let readRows = 0;
  let pages = 0;

  for (let offset = 0; offset < totalRows; offset += PAGE_SIZE) {
    const rows = reader.readRows(0, offset, PAGE_SIZE);
    if (rows.length === 0) break;
    readRows += rows.length;
    pages++;
  }

  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  reader.close();

  console.log(
    `  ${totalRows.toLocaleString()} 行 / ${pages} 页: ${elapsedMs.toFixed(1)} ms, ` +
    `${Math.round(readRows / (elapsedMs / 1000)).toLocaleString()} 行/s`
  );
  return elapsedMs;
}

function run(totalRows) {
  const path = `/tmp/jsxlsb_pagination_${totalRows}.xlsb`;
  console.log(`\n生成 ${totalRows.toLocaleString()} 行 × ${COLUMNS} 列 ...`);
  const writeStart = Date.now();
  writeWorkbook(path, totalRows);
  const writeMs = Date.now() - writeStart;
  console.log(`  写入: ${writeMs} ms, 文件 ${(fs.statSync(path).size / 1024 / 1024).toFixed(1)} MB`);

  // 预热（首次读取包含 ZIP 解压与 sheet 缓存建立）。
  benchmarkRead(path, totalRows);
  benchmarkRead(path, totalRows);
}

const sizes = process.argv.slice(2).map(Number).filter(n => Number.isFinite(n) && n > 0);
for (const total of (sizes.length ? sizes : [100000, 1000000])) {
  run(total);
}
