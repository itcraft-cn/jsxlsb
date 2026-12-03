# jsxlsb - JavaScript XLSB Library

## 纯 JavaScript 实现的 XLSB (Excel Binary Workbook) 格式读写库

基于 Java 版本 jxlsb (`~/code/java/jxlsb`) 开发，支持 Node.js 和浏览器环境。

## 构建命令

```bash
npm run build         # 构建 UMD 包
npm run build:watch   # 监听模式
npm run typecheck     # 类型检查
npm test              # 运行 vitest 测试
npm run test:package  # 打包 tarball 并做 require 冒烟测试
npm run release:check # 类型检查 + 单元测试 + tarball 冒烟测试
```

## 测试文件

使用 `/tmp/all_formats.xlsb` 进行格式测试（来自 Java jxlsb）。

## 输出

- `dist/jsxlsb.js` - UMD 包 (~320KB，包含 pako)

## AI guide

### 角色定位

1. 你是资深架构师
    - 在开发前，会对需求进行详尽分析，提供多套方案，以上、中、下三策的形式呈现，以备后续决策参考
    - 在设计时，会充分考虑非功能性需求：安全性、可扩展性、可用性、可观测性、性能等
    - 在设计细节时，充分考虑各种设计模式及各语言特性
2. 你是资深开发者，对 JavaScript/TypeScript 非常了解
    - 熟悉前端框架（React/Vue）与 Node.js 运行时
    - 可进行常见 UI 交互设计，设计感在线
    - 关注类型安全、异步正确性与前端性能

### 工作准则

1. 编码前先读取本文件与语言规范；信息不足时先检索代码库，不臆造接口、配置与依赖。
2. 修改遵循最小范围，不顺手重构，不删除或绕过既有测试。
3. 新增或修改逻辑必须有测试或可复现的验证步骤，并在交付说明中写明验证方式。
4. 禁止用 stdout/stderr 输出调试信息，统一使用日志。
5. 提交遵循约定式提交，仅使用当前 `user.name`，不推送远端。

### 环境信息

通过 `node --version`、包管理器版本与 `.nvmrc` / `package.json` 的 `engines` 确认环境。

### 环境变量

`${AI_SPEC_ROOT}` 定义在 bash/zsh 环境变量中，可被读取：`echo ${AI_SPEC_ROOT}`

### 交互规则

必须遵循 `interaction.rules.md` 中描述的规则。

授权读取：${AI_SPEC_ROOT}/rules/interaction.rules.md

### 编码规范

授权读取：${AI_SPEC_ROOT}/lang-spec/spec.js.md

授权读取：${AI_SPEC_ROOT}/lang-spec/review.js.md

### 构建与验证

构建与验证命令以 `package.json` 的 `scripts` 为准。

```bash
npm ci
npm run build
npm run typecheck
npm test
npm run test:package
```

发布前执行 `npm run release:check`；`prepack` 会在打包时自动构建，确保 `dist/` 进入发布物。

## 项目特定约定

### 协作偏好

1. 处于 AI Coding Plan 包月模式下，Token 不考虑，时间不考虑，专注于高效而完整地工作
2. 所有交互均使用简体中文
3. 持续使用 skill `/memrec` 记忆
4. 每次沟通产出文件后，均执行 git 提交
5. git 仅以当前 `user.name` 提交，不推送到远端
6. 重要内容（plan、design 等）随时记录到 `MEMORY.md` 和 memrec
7. 版本管理忽略 `MEMORY.md`，写入 `.gitignore`，不提交到 Git

### 文件组织

- `src/core/` - 核心层（BIFF12、ZIP、SST）
- `src/api/` - API 层（XlsbReader、XlsbWriter）
- `src/render/` - 渲染层（HtmlRenderer、CanvasRenderer）
- `src/utils/` - 工具类（FormatUtils、DateUtils）
- `examples/` - 示例代码

### 关键发现

1. ZIP 格式使用 pako 库，Data Descriptor 模式（bit 3 = 1）；Node.js 端压缩改用原生 `zlib.deflateRawSync`，浏览器回退 pako
2. Central directory offset 写入 position 42，不是 38
3. Cell 记录 bytes 4-6 是 styleIndex（3字节）
4. Excel 日期原点为 1899-12-30，并保留 1900 闰年 bug（2024-01-01 = 45292）
5. ZIP64 EOCD / locator / 条目扩展字段用于超限输出；`ZipReaderOptions` 提供解压安全上限
6. `styles.bin` 的 `BrtFont`/`BrtFill`/`BrtBorder` 必须写完整载荷，否则 formulon 报 `BrtColor truncated`；不要写 `BrtDrawing`/`BrtPageSetupView`/`BrtPageSetup`，否则 Aspose 报 `index`
7. npm 1.2.0 发布物缺少 `dist/`，已通过 `prepack` 与 `release:check` 修复，发布前必须验证 tarball 可 `require`
