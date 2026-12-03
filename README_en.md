# jsxlsb

[中文](README.md) | **English**

A pure JavaScript library for reading and writing XLSB (Excel Binary Workbook) files.

> **Threading model (important)**: this library runs on a **single JavaScript event-loop thread** and has no internal locks or thread pool. `XlsbWriter` / `XlsbReader` instances must not be shared across Workers/threads; use one instance per Worker for parallelism. All performance numbers are **single-threaded** measurements.

## Design Positioning

This library has a fixed starting point: **high-performance data output (writing)**. Reading was originally meant only for consuming templates. But once reading was in place, high-performance reading became a natural extension of the same core.

Viewed from this narrow, output-oriented angle, XLSX is simply not needed — XLSB is more than capable.

## Focused Use Cases

This library targets exactly two scenarios and makes no promises beyond them.

**1. Data export.** Write XLSB from in-memory data, or from a database cursor, a file, or a message stream. The shape is many rows, few fixed columns, few styles, with tight time and memory budgets. Relevant capabilities: batch write, streaming write, configurable compression level, row/column limit policy.

**2. Template-based export.** A template with headers, styles, merged cells, and fixed column widths is maintained in Excel or WPS; code only fills data at agreed positions and leaves the rest intact. Relevant capabilities: template reading, coordinate fill, marker fill, streaming fill.

Not covered: formula evaluation, charts, images, conditional formatting, pivot tables, macros/VBA, and server-side interactive editing. They require a formula engine, a drawing model, or a runtime interpreter — a different product from moving data into a file.

The rule of thumb: if the goal is to produce a sheet for people to read, or to continue editing in Excel, this library fits; if the goal is to read and write arbitrary Excel files on the server with every feature preserved, choose a full implementation instead.

## Features

- **Pure JavaScript** - No external dependencies (pako bundled for ZIP compression)
- **High Performance** - BIFF12 binary format, smaller files and faster I/O
- **Cross Platform** - Works in both Node.js and browser environments
- **Full Functionality** - Read, write, and render capabilities
- **High DPI Support** - Canvas renderer supports retina displays
- **Auto Column Width** - Automatically calculates column widths based on content
- **Row/Column Limit Policy** - 16384 columns × 1048576 rows, `Error` or `Cut`
- **Configurable Compression** - ZIP level 0-9, default 6 (balanced)
- **ZIP64 Support** - Switches to ZIP64 automatically when offsets or sizes exceed classic ZIP limits
- **Read Safety Limits** - Caps on per-entry, cumulative inflated bytes and entry count; exceeding them throws `ZipLimitError`
- **Template Filling** - Fill data into an existing XLSB template, by marker or stream

## Installation

```bash
npm install jsxlsb
```

> **Version note**: the 1.2.0 npm package is missing `dist/jsxlsb.js`; use **1.2.1 or later**.

Or build from source:

```bash
git clone https://github.com/itcraft-cn/jsxlsb.git
cd jsxlsb
npm install
npm run build
```

## Quick Start

### Node.js - Reading

```javascript
const { XlsbReader } = require('jsxlsb');

const reader = XlsbReader.builder().path('./data.xlsb').build();

// Get sheet information
const sheets = reader.getSheetInfos();
console.log('Sheets:', sheets);

// Stream reading
reader.forEachRow(0, {
  onRowStart(row, colCount) { console.log(`Row ${row} start`); },
  onCell(row, col, cell) {
    console.log(`  ${row},${col}: ${cell.value}, format: ${cell.formatCode}`);
  },
  onRowEnd(row) { console.log(`Row ${row} end`); }
});

// Batch reading
const batch = reader.readRows(0, 100, 1000);  // Read 1000 rows starting from row 100

reader.close();
```

### Node.js - Writing

```javascript
const { XlsbWriter, CellData } = require('jsxlsb');

const writer = XlsbWriter.builder().path('./output.xlsb').build();

const data = [
  [CellData.text('Name'), CellData.text('Age'), CellData.text('Salary')],
  [CellData.text('John'), CellData.number(25), CellData.currency(5000)],
  [CellData.text('Jane'), CellData.number(30), CellData.percentage(0.15)],
];

writer.writeBatch('Employees', data);
writer.close();

console.log('XLSB file created: output.xlsb');
```

### Browser - Rendering

```html
<script src="jsxlsb.js"></script>
<script>
  const reader = await jsxlsb.XlsbReader.fromFile(file);

  // HTML Table Renderer
  const htmlRenderer = new jsxlsb.HtmlRenderer();
  const table = htmlRenderer.render(reader, 0, {
    maxRows: 500,
    maxColumns: 20,
    theme: 'light',
    stickyHeader: true
  });
  document.getElementById('container').appendChild(table);

  // Canvas Renderer (High DPI + Auto Column Width)
  const canvas = document.getElementById('canvas');
  const canvasRenderer = new jsxlsb.CanvasRenderer();
  canvasRenderer.render(canvas, reader, 0);

  reader.close();
</script>
```

## API Reference

### CellData

```javascript
CellData.text('text')           // Text cell
CellData.number(123.45)         // Number cell
CellData.number(value, formatCode)  // Number with format
CellData.date(timestamp)        // Date cell (Excel date format)
CellData.bool(true)             // Boolean cell
CellData.blank()                // Blank cell

// Built-in formats
CellData.percentage(0.15)           // 15.00%
CellData.percentage(0.15, 3)        // 15.000%
CellData.numberWithComma(1234567)   // 1,234,567.00
CellData.numberNegativeRed(-500)    // -500.00 (red)
CellData.currency(5000)             // ￥5,000.00
CellData.currency(5000, '$')        // $5,000.00
CellData.time(timestamp)            // h:mm:ss
```

### XlsbReader

```javascript
// Node.js
const reader = XlsbReader.builder().path('./data.xlsb').build();
const reader = XlsbReader.builder().buffer(uint8Array).build();

// Browser
const reader = await XlsbReader.fromFile(file);

// Methods
reader.getSheetInfos();           // Returns array of sheet info
reader.getSheetDimension(index);  // Reads BrtWsDim only; returns { rowCount, columnCount }
reader.forEachRow(sheetIndex, handler);  // Stream reading
reader.readRows(sheetIndex, startRow, batchSize);  // Batch reading
reader.readRowsWithIndex(sheetIndex, startRow, batchSize);  // Batch reading keeping real row indices
reader.getStyles();               // Returns StylesReader
reader.close();
```

`readRows` and `readRowsWithIndex` share a per-sheet sequential cursor and inflate cache: paging forward never rescans records already read, and seeking back to an earlier row resets the cursor automatically.

ZIP inflate safety limits (for untrusted input):

```javascript
const { ZipReader } = require('jsxlsb');

const zip = new ZipReader(buffer, {
  maxEntrySize: 64 * 1024 * 1024,   // per-entry inflated cap, default 256MB
  maxTotalSize: 256 * 1024 * 1024,  // cumulative inflated cap, default 1GB
  maxEntryCount: 10000              // central directory entry cap, default 100k
});
```

- Exceeding a limit throws `ZipLimitError` carrying `limit` (`entry-size` / `total-size` / `entry-count`), `actual` and `max`
- `XlsbReader` uses the defaults internally; to customize, unpack with `ZipReader` first and pass the result to `XlsbReader.builder().buffer()`

### XlsbWriter

```javascript
const writer = XlsbWriter.builder().path('./output.xlsb').build();
const writer = XlsbWriter.builder().buffer().build();  // Returns Uint8Array

writer.writeBatch(sheetName, data);  // Write entire sheet
writer.startSheet(sheetName, columnCount);  // Start streaming write
writer.writeRow(row);                // Append a single row
writer.writeRows(data);              // Append rows
writer.writeRowsIterable(rows);      // Append any iterable of rows (generator friendly)
writer.endSheet();                   // End sheet
writer.close();                      // Finalize and return Uint8Array (if buffer mode)
```

Compression level and row/column limits:

```javascript
const writer = XlsbWriter.builder()
  .path('./output.xlsb')
  .compressionLevel(6)   // 0=store, 1-9=deflate; default 6
  .build();

const { MAX_COLUMNS, MAX_ROWS, OverflowBehavior, setOverflow } = require('jsxlsb');
setOverflow(OverflowBehavior.Cut, OverflowBehavior.Error);
```

- Limits: `MAX_COLUMNS = 16384`, `MAX_ROWS = 1048576`
- `Error` throws `LimitExceededError`; `Cut` truncates to the limit
- Configuration is global and snapshotted when each write operation starts

### Template Filling

```javascript
const writer = XlsbWriter.builder()
  .template('./template.xlsb')  // or .templateBuffer(uint8Array)
  .path('./output.xlsb')
  .build();

const data = [
  ['John', 25, 5000],
  ['Jane', 30, 7500],
];

writer.fillBatch(0, data, 12, 8);          // fill at the given start row/column
writer.fillAtMarker(0, '${data}', data);   // fill at a marker in the template

// Streaming fill
writer.startFill(0, 12, 8);
writer.fillRows(data);
writer.endFill();

writer.close();
```

- `fillBatch(sheetIndex, data, startRow, startCol)` — batch fill from a position
- `fillAtMarker(sheetIndex, marker, data)` — fill at a template marker
- `startFill / fillRows / endFill` — streaming fill for large datasets
- In template mode only the template's existing sheets are filled; styles and layout are preserved on `close()`

### HtmlRenderer

```javascript
const renderer = new HtmlRenderer(config);

const table = renderer.render(reader, sheetIndex, {
  maxRows: 500,
  maxColumns: 20,
  theme: 'light',      // 'light' or 'dark'
  stickyHeader: true,
  showHeader: true,
  cellWidth: 100
});

renderer.renderTo(container, reader, sheetIndex, config);  // Direct append to DOM
```

### CanvasRenderer

```javascript
const renderer = new CanvasRenderer(config);

renderer.render(canvas, reader, sheetIndex, {
  cellHeight: 24,
  fontFamily: 'Arial',
  fontSize: 12,
  maxRenderRows: 50,
  maxRenderColumns: 20
});

renderer.setZoom(1.5);           // Set zoom level (0.5 - 3)
renderer.scrollTo(row, col);     // Scroll to position
renderer.resize(width, height);  // Resize canvas
renderer.destroy();              // Clean up
```

### Format Utilities

```javascript
const { formatCell, isDateFormat, excelDateToTimestamp } = require('jsxlsb');

// Format a cell value
const result = formatCell(-500, '#,##0.00;[Red]-#,##0.00');
// Returns: { text: '-500.00', color: 'red' }

// Check if format is date/time
isDateFormat('m/d/yy h:mm');  // true

// Convert Excel date to timestamp
excelDateToTimestamp(46131.401);  // Returns JavaScript timestamp
```

## Format Support

### Number Formats

| Format Code | Example |
|-------------|---------|
| `General` | 123.45 |
| `#,##0.00` | 1,234.56 |
| `#,##0.00;[Red]-#,##0.00` | -500.00 (red) |
| `￥#,##0.00` | ￥1,234.56 |
| `0.00%` | 15.00% |

### Date/Time Formats

| Format Code | Example |
|-------------|---------|
| `m/d/yy` | 4/20/26 |
| `m/d/yy h:mm` | 4/20/26 17:04 |
| `h:mm:ss` | 17:04:35 |

The date serial origin is 1899-12-30, preserving Excel's 1900 leap-year bug: `2024-01-01` maps to `45292`, and values before `1900-03-01` are offset by one day.

## Examples

See the `examples/` directory:

- `node-read.js` - Node.js reading example
- `node-write.js` - Node.js writing example
- `browser-canvas.html` - Canvas renderer demo
- `browser-html.html` - HTML renderer demo
- `browser-test.html` - Comprehensive browser test

## Building

```bash
npm run build         # Build UMD bundle
npm run build:watch   # Watch mode
npm run typecheck     # Type checking
npm test              # Unit tests (vitest)
npm run test:package  # Pack the tarball, install into a temp project, require smoke test
npm run release:check # Typecheck + unit tests + tarball smoke test
```

The `prepack` hook builds automatically before packing and publishing, so artifacts always include `dist/`.

## Related Documents

- [Manual](MANUAL_en.md) — Installation, build, API usage and examples
- [Changelog](CHANGELOG_en.md) — Version history

## License

Apache License 2.0

## Related

- [jxlsb](https://github.com/itcraft-cn/jxlsb) - Java version of this library