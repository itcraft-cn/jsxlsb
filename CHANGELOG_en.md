[中文](CHANGELOG.md) | **English**

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.1] - 2026-12-03

### Fixed

- Fixed the npm package missing `dist/jsxlsb.js`: added a `prepack` build so publishing always rebuilds artifacts
- Added `scripts/verify-package.sh` and `npm run test:package`: pack the tarball, install it into a temp project, `require('jsxlsb')`, and run a write/read smoke test
- `npm run release:check` now chains typecheck, unit tests, and the tarball smoke test
- Fixed `styles.bin`: `BrtFont`/`BrtFill`/`BrtBorder` now use complete payloads, resolving formulon's `BrtColor truncated`
- Removed non-essential `BrtDrawing`/`BrtPageSetupView`/`BrtPageSetup` with invalid payload lengths, resolving Aspose's `index`
- Added styles record structure regression tests; the jsxlsb output now passes 9/9 cross-reader compatibility
- Performance: native zlib in Node, direct cell-record writes, native CRC32, single-lookup SST
- Benchmark (20,000 rows × 10 cols): write 110.8ms → ~74ms, read ~21-23ms, peak RSS delta ~105MB → 78-79MB
- The 1.2.0 npm package is broken; use 1.2.1

## [1.2.0] - 2026-12-01

### Added

- ZIP64 support: the writer emits ZIP64 EOCD, locator and entry extra fields when offsets or sizes overflow; the reader parses ZIP64 EOCD and entry extra fields
- Finer streaming writes: `XlsbWriter.writeRow()` and `writeRowsIterable()`; `fillRows` writes as it receives
- Sequential read cursor: `SheetReader.readRange` plus per-sheet inflate cache; new `XlsbReader.getSheetDimension()` and `readRowsWithIndex()`
- ZIP inflate safety limits: `ZipReaderOptions` with `maxEntrySize` (default 256MB), `maxTotalSize` (default 1GB) and `maxEntryCount` (default 100k); exceeding them throws `ZipLimitError`
- Unified cell codec `CellCodec`, exporting `decodeRk`, `decodeInlineString` and `columnToLetter`
- 26 new vitest cases (dates, pagination, Canvas, template fill/parse, ZIP64, ZIP limits) and a pagination benchmark

### Fixed

- Date serial origin unified to 1899-12-30, removing the ±1 compensation and honouring Excel's 1900 leap-year bug (2024-01-01 = 45292)
- `BrtCellSt` parsed via charCount and UTF-16 at offset+12, with length validation
- RK decoding unified in `decodeRk` (bit1=fInt, bit0=fX100), shared by read, write and template paths
- HTML rendering appends row by row with `DocumentFragment`, dropping the full-table `querySelectorAll`
- Canvas now uses viewport page caching and column width sampling; fixes scroll range, listener leaks and scale accumulation

### Performance

- `Biff12Writer` grows in Uint8Array chunks instead of reallocating repeatedly
- ZIP compression uses native `zlib.deflateRawSync` on Node.js; browsers keep pako
- The writer caches its `DataView` instead of rebuilding it per cell

### Changed

- Default ZIP compression level is 6, consistent with the implementation and docs
- Docs: added notes on the single-thread model and performance measurement baseline
- Version: released 1.2.0

## [1.1.0] - 2026-11-09

### Added

- Complete template filling support (`fillBatch`, `fillAtMarker`, template mode)
- Node.js comprehensive feature test
- Performance benchmark for 100K rows
- **Row/column limit overflow policy** (aligned with rxlsb): `MAX_COLUMNS = 16384`,
  `MAX_ROWS = 1048576`; `setColumnOverflow/setRowOverflow/setOverflow` with
  `OverflowBehavior.{Error, Cut}`, throwing `LimitExceededError` or truncating
- Configurable compression level: `XlsbWriterOptions.compressionLevel` /
  `ZipWriter.setCompressionLevel`, default **1**

### Fixed

- Add template sheets to `workbookWriter` in template mode
- Blank cells no longer emit `BrtCellBlank`
- Streaming `BrtWsDim.last_row` is written as a placeholder and backfilled at finalize
  (also fixes the column count being written as 0)
- RK encoding now uses the standard integer form `(n << 2) | 0x02`; `decodeRk` flags aligned
  with MS-XLSB (bit1=fInt, bit0=fX100)
- Template filling honors row/column limits; SST UTF-16 decoding uses one bounds check and
  chunked string construction

### Changed

- Documentation: added "Design Positioning" section
- Version: released 1.1.0

## [1.0.0] - 2026-04-22

### Added

- Initial release of jsxlsb library
- **XlsbReader** - Read XLSB files with stream and batch APIs
  - `forEachRow()` - Stream reading with row/cell callbacks
  - `readRows()` - Batch reading for pagination
  - `getSheetInfos()` - Get worksheet information
  - `fromFile()` - Browser File API support
- **XlsbWriter** - Write XLSB files
  - `writeBatch()` - Write entire worksheet
  - `startSheet()/writeRows()/endSheet()` - Streaming write API
  - Support for CellData types: text, number, date, boolean, blank
- **HtmlRenderer** - HTML table rendering
  - Light/Dark theme support
  - Sticky header option
  - Configurable max rows/columns
  - Cell width customization
- **CanvasRenderer** - Canvas rendering with virtual scroll
  - Mouse wheel scrolling
  - Zoom support (0.5x - 3x)
  - `scrollTo()` navigation
  - `resize()` dynamic canvas sizing
- **High DPI Support** - Canvas renderer supports retina displays
  - Uses `devicePixelRatio` for sharp rendering
  - Automatically scales for high resolution screens
- **Auto Column Width** - Canvas columns auto-adjust based on content
  - Minimum width: 40px
  - Maximum width: 200px
  - Text measurement for optimal display
- **Number Format Support**
  - Currency format (`￥#,##0.00`, `$#,##0.00`)
  - Percentage format (`0.00%`)
  - Thousand separator (`#,##0.00`)
  - Negative-red format (`#,##0.00;[Red]-#,##0.00`)
- **Date/Time Format Support**
  - Excel date conversion (46131.xxx → date)
  - Format patterns: `m/d/yy`, `m/d/yy h:mm`, `h:mm:ss`
  - Automatic date format detection
- **StylesReader/StylesWriter** - Parse and write style information
  - Read format codes from `xl/styles.bin`
  - Write custom formats with proper styleIndex
  - Built-in format code mapping
- **FormatUtils** - Formatting utilities
  - `formatCell(value, formatCode)` - Format any value
  - `isDateFormat(formatCode)` - Check if format is date/time
  - Returns `{ text, color }` for rendering
- **DateUtils** - Date conversion utilities
  - `excelDateToTimestamp()` - Convert Excel date to JS timestamp
  - `timestampToExcelDate()` - Convert JS timestamp to Excel date
- **BIFF12 Implementation**
  - Biff12Writer/Biff12Reader - Record encoding/decoding
  - VarInt encoding support
  - All cell record types (Rk, Real, Isst, Bool, Blank)
- **ZIP Container**
  - ZipWriter/ZipReader - XLSB container handling
  - Uses pako library for deflate/inflate
  - Data Descriptor mode support
- **Shared Strings Table**
  - SST loading and writing
  - UTF-16LE string encoding
- **Examples**
  - `node-read.js` - Node.js reading example
  - `node-write.js` - Node.js writing example  
  - `browser-canvas.html` - Canvas renderer demo
  - `browser-html.html` - HTML renderer demo
  - `browser-test.html` - Comprehensive browser test
  - `demo_template.xlsb` - Template from jxlsb Java version

### Fixed

- ZIP format compatibility with Java-generated XLSB files
- Central directory offset calculation in ZipWriter
- StyleIndex parsing from cell records (bytes 4-6)
- Consistent styleId return from StylesWriter.addDateFormat()
- Proper format code reading from styles.bin

### Dependencies

- pako ^2.1.0 - ZIP compression/decompression

### Platform Support

- Node.js 14+ 
- Modern browsers (Chrome, Firefox, Safari, Edge)

---

## Version History

| Version | Date | Description |
|---------|------|-------------|
| 1.2.1 | 2026-12-03 | Fixed npm artifact packaging, style record payloads and cross-reader compatibility; faster writes |
| 1.2.0 | 2026-12-01 | ZIP64, ZIP inflate safety limits, paged cursors, finer streaming writes, date alignment |
| 1.1.0 | 2026-11-09 | Template filling, row/column limits, configurable compression |
| 1.0.0 | 2026-04-22 | Initial release with read/write/render |

---

## Future Plans

- [ ] Style system expansion (fonts, borders, fills)
- [ ] Formula support
- [ ] Chart rendering
- [ ] Worker thread support for heavy operations