# jsxlsb

**中文** | [English](README_en.md)

纯 JavaScript 实现的 XLSB (Excel Binary Workbook) 格式读写库。

> **线程模型（重要）**：本库运行在**单个 JavaScript 事件循环线程**上，不提供内部锁或线程池。`XlsbWriter` / `XlsbReader` 实例不可跨 Worker/线程并发共享；需要并行时，每个 Worker 使用独立实例和独立输出。文中性能数据均为**单线程**测量结果。

## 设计定位

本库的出发点始终明确：**做高性能的数据输出（写入）**。读取最初只是为了读模板；但读一旦做了，高性能读也就顺理成章地成为同一内核的自然延伸。

站在这个窄应用视角看，XLSX 其实并不需要——XLSB 已经非常能打。

## 聚焦场景

本库的适用范围只有两类场景，其余不做承诺。

**一、数据导出。** 把内存中的数据，或来自数据库游标、文件、消息流的数据写成 XLSB。特征是行数大、列数固定、样式少，对耗时与内存敏感。对应能力：批量写入、流式写入、压缩级别可调、行列上限策略。

**二、基于模板的数据导出。** 业务方在 Excel/WPS 里维护模板，模板带表头、样式、合并单元格与固定列宽；代码只在约定位置填数，其余内容原样保留。对应能力：读取模板、坐标填充、标记填充、流式填充。

不服务的场景：公式计算、图表、图片、条件格式、数据透视、宏/VBA、服务端交互式编辑。它们需要公式引擎、绘图模型或运行时解释器，与"把数据搬进文件"是两种产品。

判据很简单：需求是"生成一张给人看、或再回到 Excel 里加工的表"，本库合适；需求是"在服务端读写任意 Excel 文件并保留全部特性"，应选择完整实现。

## 特性

- **纯 JavaScript** - 无外部依赖（pako 打包用于 ZIP 压缩）
- **高性能** - 基于 BIFF12 二进制格式，文件更小、读写更快
- **跨平台** - 同时支持 Node.js 和浏览器环境
- **完整功能** - 支持读写、渲染展示
- **高 DPI 支持** - Canvas 渲染支持 Retina 显示屏
- **自动列宽** - 根据内容自动计算列宽
- **行列上限策略** - 16384 列 × 1048576 行，`Error` / `Cut` 可选
- **压缩级别可调** - ZIP 压缩 0-9，默认 6（体积与速度均衡）
- **ZIP64 支持** - 偏移或体积超过经典 ZIP 上限时自动切换 ZIP64
- **读取安全上限** - 单条目、累计解压量与条目数上限，超限抛 `ZipLimitError`
- **模板填充** - 基于现有 XLSB 模板填充数据，支持标记定位与流式填充

## 安装

```bash
npm install jsxlsb
```

> **版本提示**：1.2.0 的 npm 发布物缺少 `dist/jsxlsb.js`，请使用 **1.2.1 及以上**版本。

或从源码构建：

```bash
git clone https://github.com/itcraft-cn/jsxlsb.git
cd jsxlsb
npm install
npm run build
```

## 快速开始

### Node.js - 读取

```javascript
const { XlsbReader } = require('jsxlsb');

const reader = XlsbReader.builder().path('./data.xlsb').build();

// 获取 Sheet 信息
const sheets = reader.getSheetInfos();
console.log('工作表:', sheets);

// 流式读取
reader.forEachRow(0, {
  onRowStart(row, colCount) { console.log(`行 ${row} 开始`); },
  onCell(row, col, cell) {
    console.log(`  ${row},${col}: ${cell.value}, 格式: ${cell.formatCode}`);
  },
  onRowEnd(row) { console.log(`行 ${row} 结束`); }
});

// 分页读取
const batch = reader.readRows(0, 100, 1000);  // 从100行开始，读取1000行

reader.close();
```

### Node.js - 写入

```javascript
const { XlsbWriter, CellData } = require('jsxlsb');

const writer = XlsbWriter.builder().path('./output.xlsb').build();

const data = [
  [CellData.text('姓名'), CellData.text('年龄'), CellData.text('工资')],
  [CellData.text('张三'), CellData.number(25), CellData.currency(5000)],
  [CellData.text('李四'), CellData.number(30), CellData.percentage(0.15)],
];

writer.writeBatch('员工表', data);
writer.close();

console.log('XLSB 文件创建成功: output.xlsb');
```

### 浏览器 - 渲染

```html
<script src="jsxlsb.js"></script>
<script>
  const reader = await jsxlsb.XlsbReader.fromFile(file);

  // HTML 表格渲染
  const htmlRenderer = new jsxlsb.HtmlRenderer();
  const table = htmlRenderer.render(reader, 0, {
    maxRows: 500,
    maxColumns: 20,
    theme: 'light',
    stickyHeader: true
  });
  document.getElementById('container').appendChild(table);

  // Canvas 渲染（高 DPI + 自动列宽）
  const canvas = document.getElementById('canvas');
  const canvasRenderer = new jsxlsb.CanvasRenderer();
  canvasRenderer.render(canvas, reader, 0);

  reader.close();
</script>
```

## API 参考

### CellData

```javascript
CellData.text('文本')           // 文本单元格
CellData.number(123.45)         // 数值单元格
CellData.number(value, formatCode)  // 带格式的数值
CellData.date(timestamp)        // 日期单元格（Excel 日期格式）
CellData.bool(true)             // 布尔单元格
CellData.blank()                // 空白单元格

// 内置格式
CellData.percentage(0.15)           // 15.00%
CellData.percentage(0.15, 3)        // 15.000%
CellData.numberWithComma(1234567)   // 1,234,567.00
CellData.numberNegativeRed(-500)    // -500.00（红色）
CellData.currency(5000)             // ￥5,000.00
CellData.currency(5000, '$')        // $5,000.00
CellData.time(timestamp)            // h:mm:ss
```

### XlsbReader

```javascript
// Node.js
const reader = XlsbReader.builder().path('./data.xlsb').build();
const reader = XlsbReader.builder().buffer(uint8Array).build();

// 浏览器
const reader = await XlsbReader.fromFile(file);

// 方法
reader.getSheetInfos();           // 返回工作表信息数组
reader.getSheetDimension(index);  // 只读 BrtWsDim，返回 { rowCount, columnCount }
reader.forEachRow(sheetIndex, handler);  // 流式读取
reader.readRows(sheetIndex, startRow, batchSize);  // 分页读取
reader.readRowsWithIndex(sheetIndex, startRow, batchSize);  // 分页并保留真实行号
reader.getStyles();               // 返回 StylesReader
reader.close();
```

`readRows` 与 `readRowsWithIndex` 共用每个工作表的顺序游标与解压缓存：顺序翻页不会重复扫描已读记录，回退到更早的行时自动重置游标。

ZIP 解压安全上限（适用于不受信任的输入文件）：

```javascript
const { ZipReader } = require('jsxlsb');

const zip = new ZipReader(buffer, {
  maxEntrySize: 64 * 1024 * 1024,   // 单条目解压后上限，默认 256MB
  maxTotalSize: 256 * 1024 * 1024,  // 累计解压上限，默认 1GB
  maxEntryCount: 10000              // 中央目录条目数上限，默认 10 万
});
```

- 超限抛 `ZipLimitError`，携带 `limit`（`entry-size` / `total-size` / `entry-count`）、`actual`、`max`
- `XlsbReader` 内部使用默认上限；需要自定义时直接用 `ZipReader` 解包后再传入 `XlsbReader.builder().buffer()`

### XlsbWriter

```javascript
const writer = XlsbWriter.builder().path('./output.xlsb').build();
const writer = XlsbWriter.builder().buffer().build();  // 返回 Uint8Array

writer.writeBatch(sheetName, data);  // 写入整个工作表
writer.startSheet(sheetName, columnCount);  // 开始流式写入
writer.writeRow(row);                // 追加单行
writer.writeRows(data);              // 追加多行
writer.writeRowsIterable(rows);      // 追加任意可迭代行序列（生成器友好）
writer.endSheet();                   // 结束工作表
writer.close();                      // 完成并返回 Uint8Array（如果是 buffer 模式）
```

压缩级别与行列上限：

```javascript
const writer = XlsbWriter.builder()
  .path('./output.xlsb')
  .compressionLevel(6)   // 0=store，1-9=deflate；默认 6
  .build();

const { MAX_COLUMNS, MAX_ROWS, OverflowBehavior, setOverflow } = require('jsxlsb');
setOverflow(OverflowBehavior.Cut, OverflowBehavior.Error);
```

- 上限常量：`MAX_COLUMNS = 16384`、`MAX_ROWS = 1048576`
- 超限行为：`Error` 抛 `LimitExceededError`；`Cut` 截断到上限
- 配置是全局的，每次写入操作开始时快照，只影响之后的操作

### 模板填充

```javascript
const writer = XlsbWriter.builder()
  .template('./template.xlsb')  // 或 .templateBuffer(uint8Array)
  .path('./output.xlsb')
  .build();

const data = [
  ['张三', 25, 5000],
  ['李四', 30, 7500],
];

writer.fillBatch(0, data, 12, 8);          // 指定起始行列填充
writer.fillAtMarker(0, '${data}', data);   // 按模板中的标记定位填充

// 流式填充
writer.startFill(0, 12, 8);
writer.fillRows(data);
writer.endFill();

writer.close();
```

- `fillBatch(sheetIndex, data, startRow, startCol)` — 从指定位置批量填充
- `fillAtMarker(sheetIndex, marker, data)` — 在模板标记处填充
- `startFill / fillRows / endFill` — 流式填充大数据集
- 模板模式下仅可填充模板已有工作表，`close()` 时保留模板样式与结构

### HtmlRenderer

```javascript
const renderer = new HtmlRenderer(config);

const table = renderer.render(reader, sheetIndex, {
  maxRows: 500,
  maxColumns: 20,
  theme: 'light',      // 'light' 或 'dark'
  stickyHeader: true,
  showHeader: true,
  cellWidth: 100
});

renderer.renderTo(container, reader, sheetIndex, config);  // 直接添加到 DOM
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

renderer.setZoom(1.5);           // 设置缩放级别（0.5 - 3）
renderer.scrollTo(row, col);     // 滚动到指定位置
renderer.resize(width, height);  // 调整 Canvas 尺寸
renderer.destroy();              // 清理资源
```

### 格式化工具

```javascript
const { formatCell, isDateFormat, excelDateToTimestamp } = require('jsxlsb');

// 格式化单元格值
const result = formatCell(-500, '#,##0.00;[Red]-#,##0.00');
// 返回: { text: '-500.00', color: 'red' }

// 检查是否为日期/时间格式
isDateFormat('m/d/yy h:mm');  // true

// 转换 Excel 日期为时间戳
excelDateToTimestamp(46131.401);  // 返回 JavaScript 时间戳
```

## 格式支持

### 数字格式

| 格式代码 | 示例 |
|---------|------|
| `General` | 123.45 |
| `#,##0.00` | 1,234.56 |
| `#,##0.00;[Red]-#,##0.00` | -500.00（红色） |
| `￥#,##0.00` | ￥1,234.56 |
| `0.00%` | 15.00% |

### 日期/时间格式

| 格式代码 | 示例 |
|---------|------|
| `m/d/yy` | 4/20/26 |
| `m/d/yy h:mm` | 4/20/26 17:04 |
| `h:mm:ss` | 17:04:35 |

日期序列号以 1899-12-30 为原点，并保留 Excel 的 1900 闰年 bug：`2024-01-01` 对应 `45292`，`1900-03-01` 之前的值会差 1 天。

## 示例

参见 `examples/` 目录：

- `node-read.js` - Node.js 读取示例
- `node-write.js` - Node.js 写入示例
- `browser-canvas.html` - Canvas 渲染演示
- `browser-html.html` - HTML 渲染演示
- `browser-test.html` - 综合浏览器测试

## 构建

```bash
npm run build         # 构建 UMD 包
npm run build:watch   # 监听模式
npm run typecheck     # 类型检查
npm test              # 单元测试（vitest）
npm run test:package  # 打包 tarball、安装到临时项目并做 require 冒烟测试
npm run release:check # 类型检查 + 单元测试 + tarball 冒烟测试
```

`prepack` 钩子在打包与发布前自动执行构建，避免发布物缺少 `dist/`。

## 相关文档

- [使用手册](MANUAL.md) — 安装、构建、API 用法与示例
- [变更日志](CHANGELOG.md) — 版本历史

## 许可证

Apache License 2.0

## 相关项目

- [jxlsb](https://github.com/itcraft-cn/jxlsb) - 本库的 Java 版本