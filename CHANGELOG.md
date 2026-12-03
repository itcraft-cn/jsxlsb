**中文** | [English](CHANGELOG_en.md)

# 变更日志

本项目所有值得注意的变更都记录在此文件中。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)，
本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.2.1] - 2026-12-03

### 修复

- 修复 npm 发布物缺失 `dist/jsxlsb.js` 的问题：新增 `prepack` 自动构建，发布前强制执行构建
- 新增 `scripts/verify-package.sh` 与 `npm run test:package`：打包 tarball、安装到临时项目、`require('jsxlsb')` 并做写入/读取冒烟测试
- `npm run release:check` 串联类型检查、单元测试与 tarball 冒烟测试
- 修复 `styles.bin`：`BrtFont`/`BrtFill`/`BrtBorder` 改为完整载荷，解决 formulon 报 `BrtColor truncated`
- 移除非必需且载荷长度错误的 `BrtDrawing`/`BrtPageSetupView`/`BrtPageSetup`，解决 Aspose 报 `index`
- 新增 styles 记录结构回归测试；jsxlsb 产物在跨库兼容矩阵中达到 9/9 通过
- 性能：Node 端 ZIP 使用原生 zlib；单元格记录改为直接写入，CRC32 使用原生实现，SST 单次查表
- 基准（20,000 行 × 10 列）：写入 110.8ms → 约 74ms，读取约 21～23ms，峰值内存增量约 105MB → 78～79MB
- 1.2.0 的 npm 包不可用，请使用 1.2.1

## [1.2.0] - 2026-12-01

### 新增

- ZIP64 支持：写入端在偏移或体积超限时输出 ZIP64 EOCD、定位记录与条目扩展字段；读取端解析 ZIP64 EOCD 与条目扩展字段
- 流式写入细化：新增 `XlsbWriter.writeRow()` 与 `writeRowsIterable()`，`fillRows` 边接收边写入
- 读取顺序游标：`SheetReader.readRange` 与每工作表解压缓存；新增 `XlsbReader.getSheetDimension()`、`readRowsWithIndex()`
- ZIP 解压安全上限：`ZipReaderOptions` 提供 `maxEntrySize`（默认 256MB）、`maxTotalSize`（默认 1GB）、`maxEntryCount`（默认 10 万），超限抛 `ZipLimitError`
- 统一单元格编解码 `CellCodec`，导出 `decodeRk`、`decodeInlineString`、`columnToLetter`
- 新增 26 个 vitest 用例（日期、分页、Canvas、模板填充与解析、ZIP64、ZIP 上限）与分页基准脚本

### 修复

- 日期序列号原点统一为 1899-12-30，删除 ±1 补偿，并对齐 Excel 1900 闰年 bug（2024-01-01 = 45292）
- `BrtCellSt` 按 charCount 与 UTF-16（offset+12）解析，并校验长度
- RK 解码统一到 `decodeRk`（bit1=fInt，bit0=fX100），读写与模板路径共用
- HTML 渲染改为逐行追加 + `DocumentFragment`，移除全表 `querySelectorAll`
- Canvas 改为视口分页缓存与列宽采样，修正滚动区间、监听器泄漏与 scale 累乘

### 性能

- `Biff12Writer` 改为 Uint8Array 分块增长，避免频繁扩容
- Node.js 环境 ZIP 压缩改用原生 `zlib.deflateRawSync`，浏览器保留 pako
- 写入器缓存 `DataView`，避免逐单元格重建

### 变更

- 默认 ZIP 压缩级别为 6，与实现及文档保持一致
- 文档：补充单线程模型与性能口径说明
- 版本：发布 1.2.0

## [1.1.0] - 2026-11-09

### 新增

- 完整实现模板填充功能（`fillBatch`、`fillAtMarker`、模板模式）
- Node.js 综合功能测试
- 100K 行性能基准测试
- **行列上限溢出策略**（与 rxlsb 对齐）：`MAX_COLUMNS = 16384`、`MAX_ROWS = 1048576`；
  `setColumnOverflow/setRowOverflow/setOverflow`，`OverflowBehavior.{Error, Cut}`，
  超限抛 `LimitExceededError` 或截断；每次写入通过 `SheetLimits` 快照
- 写入器压缩级别可配置：`XlsbWriterOptions.compressionLevel` / `ZipWriter.setCompressionLevel`，默认 **1**

### 修复

- 模板模式下将模板工作表加入 `workbookWriter`
- 空白单元格不再写入 `BrtCellBlank`，避免文件膨胀
- 流式写入的 `BrtWsDim.last_row` 改为前导占位、结束时回填（同时修正列数被写成 0 的问题）
- RK 编码改为标准整数形式 `(n << 2) | 0x02`；`decodeRk` 标志位对齐 MS-XLSB（bit1=fInt，bit0=fX100）
- 模板填充统一受行列上限约束（维度裁剪、超限单元格/填充列跳过）
- SST UTF-16 解码改为一次边界检查 + 分块批量构造字符串

### 变更

- 文档：新增「设计定位」章节
- 版本：发布 1.1.0

## [1.0.0] - 2026-04-22

### 新增

- jsxlsb 库首次发布
- **XlsbReader** — 以流式与批量 API 读取 XLSB 文件
  - `forEachRow()` — 带行/单元格回调的流式读取
  - `readRows()` — 用于分页的批量读取
  - `getSheetInfos()` — 获取工作表信息
  - `fromFile()` — 浏览器 File API 支持
- **XlsbWriter** — 写入 XLSB 文件
  - `writeBatch()` — 写入整张工作表
  - `startSheet()/writeRows()/endSheet()` — 流式写入 API
  - 支持 CellData 类型：文本、数字、日期、布尔、空白
- **HtmlRenderer** — HTML 表格渲染
  - 亮/暗主题支持
  - 粘性表头选项
  - 可配置最大行数/列数
  - 单元格宽度自定义
- **CanvasRenderer** — 带虚拟滚动的 Canvas 渲染
  - 鼠标滚轮滚动
  - 缩放支持（0.5x - 3x）
  - `scrollTo()` 导航
  - `resize()` 动态调整画布尺寸
- **高 DPI 支持** — Canvas 渲染支持 Retina 显示屏
  - 使用 `devicePixelRatio` 实现清晰渲染
  - 自动适配高分辨率屏幕
- **自动列宽** — Canvas 列宽根据内容自动调整
  - 最小宽度：40px
  - 最大宽度：200px
  - 文本测量以获得最佳显示
- **数字格式支持**
  - 货币格式（`￥#,##0.00`、`$#,##0.00`）
  - 百分比格式（`0.00%`）
  - 千分位（`#,##0.00`）
  - 负数标红（`#,##0.00;[Red]-#,##0.00`）
- **日期/时间格式支持**
  - Excel 日期转换（46131.xxx → 日期）
  - 格式模式：`m/d/yy`、`m/d/yy h:mm`、`h:mm:ss`
  - 自动日期格式识别
- **StylesReader/StylesWriter** — 解析与写入样式信息
  - 从 `xl/styles.bin` 读取格式代码
  - 以正确的 styleIndex 写入自定义格式
  - 内置格式代码映射
- **FormatUtils** — 格式化工具
  - `formatCell(value, formatCode)` — 格式化任意值
  - `isDateFormat(formatCode)` — 判断是否为日期/时间格式
  - 返回 `{ text, color }` 供渲染使用
- **DateUtils** — 日期转换工具
  - `excelDateToTimestamp()` — Excel 日期转 JS 时间戳
  - `timestampToExcelDate()` — JS 时间戳转 Excel 日期
- **BIFF12 实现**
  - Biff12Writer/Biff12Reader — 记录编解码
  - VarInt 编码支持
  - 全部单元格记录类型（Rk、Real、Isst、Bool、Blank）
- **ZIP 容器**
  - ZipWriter/ZipReader — XLSB 容器处理
  - 使用 pako 库进行 deflate/inflate
  - Data Descriptor 模式支持
- **共享字符串表**
  - SST 加载与写入
  - UTF-16LE 字符串编码
- **示例**
  - `node-read.js` — Node.js 读取示例
  - `node-write.js` — Node.js 写入示例
  - `browser-canvas.html` — Canvas 渲染演示
  - `browser-html.html` — HTML 渲染演示
  - `browser-test.html` — 综合浏览器测试
  - `demo_template.xlsb` — 来自 jxlsb Java 版本的模板

### 修复

- ZIP 格式与 Java 生成的 XLSB 文件兼容
- ZipWriter 中的中央目录偏移计算
- 从单元格记录解析 styleIndex（字节 4-6）
- StylesWriter.addDateFormat() 返回一致的 styleId
- 从 styles.bin 正确读取格式代码

### 依赖

- pako ^2.1.0 - ZIP 压缩/解压

### 平台支持

- Node.js 14+
- 现代浏览器（Chrome、Firefox、Safari、Edge）

---

## 版本历史

| 版本 | 日期 | 描述 |
|------|------|------|
| 1.2.1 | 2026-12-03 | 修复 npm 发布物缺失构建产物、样式记录载荷与跨库兼容性，提升写入性能 |
| 1.2.0 | 2026-12-01 | ZIP64、ZIP 解压安全上限、分页游标与流式写入细化、日期对齐 |
| 1.1.0 | 2026-11-09 | 模板填充、行列上限策略、可配置压缩级别 |
| 1.0.0 | 2026-04-22 | 首次发布，含读/写/渲染 |

---

## 未来计划

- [ ] 样式系统扩展（字体、边框、填充）
- [ ] 公式支持
- [ ] 图表渲染
- [ ] 重操作的工作线程支持

## 相关文档

- [README.md](README.md)（中文） / [README_en.md](README_en.md)（英文）
- [MANUAL.md](MANUAL.md)（中文） / [MANUAL_en.md](MANUAL_en.md)（英文）
