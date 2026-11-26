import { CanvasConfig, defaultCanvasConfig } from './CanvasConfig';
import { XlsbReader } from '../../api/XlsbReader';
import { CellData } from '../../core/cell/CellData';
import { formatCell, isDateFormat } from '../../utils/FormatUtils';
import { columnToLetter } from '../../utils/ColumnUtils';

interface Viewport {
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
}

interface ColumnWidths {
  [col: number]: number;
}

const MIN_CELL_WIDTH = 40;
const MAX_CELL_WIDTH = 200;
const DEFAULT_CELL_WIDTH = 80;
const VIEW_PAGE_ROWS = 256;
const MAX_CACHED_PAGES = 32;

export class CanvasRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: CanvasConfig;
  private reader: XlsbReader | null = null;
  private sheetIndex: number = 0;
  private viewport: Viewport = { startRow: 0, endRow: 50, startCol: 0, endCol: 30 };
  /** 当前视口窗口的行数据（以 startRow 为 0 偏移，缺失行保持 undefined）。 */
  private viewRows: Array<CellData[] | undefined> = [];
  /** 有界行页缓存，平滑滚动时复用已加载页。 */
  private pageCache: Map<number, Array<CellData[] | undefined>> = new Map();
  private columnWidths: ColumnWidths = {};
  private zoom: number = 1;
  private maxRow: number = 0;
  private maxCol: number = 0;
  private displayWidth: number = 0;
  private displayHeight: number = 0;
  private dpr: number = 1;
  private viewportDirty: boolean = true;
  private loadedStartRow: number = -1;
  private loadedEndRow: number = -1;
  private wheelHandler: ((e: WheelEvent) => void) | null = null;

  constructor(config?: Partial<CanvasConfig>) {
    this.config = { ...defaultCanvasConfig, ...config };
  }

  render(canvas: HTMLCanvasElement, reader: XlsbReader, sheetIndex: number, config?: Partial<CanvasConfig>): void {
    this.removeScrollHandler();
    this.canvas = canvas;
    this.reader = reader;
    this.sheetIndex = sheetIndex;
    this.pageCache.clear();

    if (config) {
      this.config = { ...this.config, ...config };
    }

    this.dpr = window.devicePixelRatio || 1;
    this.displayWidth = canvas.clientWidth || canvas.width;
    this.displayHeight = canvas.clientHeight || canvas.height;

    canvas.width = Math.floor(this.displayWidth * this.dpr);
    canvas.height = Math.floor(this.displayHeight * this.dpr);
    canvas.style.width = this.displayWidth + 'px';
    canvas.style.height = this.displayHeight + 'px';

    this.ctx = canvas.getContext('2d', { alpha: false });
    this.resetTransform();

    const dimension = reader.getSheetDimension(sheetIndex);
    this.maxRow = dimension.rowCount > 0 ? dimension.rowCount - 1 : 0;
    this.maxCol = dimension.columnCount > 0 ? dimension.columnCount - 1 : 0;

    this.viewport.startRow = 0;
    this.viewport.startCol = 0;

    // 列宽只采样前 N 行，避免全表 measureText。
    this.calculateColumnWidths();
    this.calculateDimensions();
    this.viewportDirty = true;
    this.loadViewportData();
    this.draw();
    this.setupScrollHandler();
  }

  /** 按视口读取当前窗口的行数据，不再整表加载。 */
  private loadViewportData(): void {
    if (!this.reader) return;

    if (!this.viewportDirty &&
        this.loadedStartRow === this.viewport.startRow &&
        this.loadedEndRow === this.viewport.endRow) {
      return;
    }

    const span = this.viewport.endRow - this.viewport.startRow + 1;
    if (span <= 0) {
      this.viewRows = [];
      return;
    }

    const firstPage = Math.floor(this.viewport.startRow / VIEW_PAGE_ROWS);
    const lastPage = Math.floor(this.viewport.endRow / VIEW_PAGE_ROWS);
    const data = new Array<CellData[] | undefined>(span);

    for (let page = firstPage; page <= lastPage; page++) {
      const pageRows = this.ensurePage(page);
      const pageStart = page * VIEW_PAGE_ROWS;
      for (let i = 0; i < VIEW_PAGE_ROWS; i++) {
        const absoluteRow = pageStart + i;
        if (absoluteRow < this.viewport.startRow) continue;
        if (absoluteRow > this.viewport.endRow) break;
        data[absoluteRow - this.viewport.startRow] = pageRows[i];
      }
    }

    this.viewRows = data;
    this.loadedStartRow = this.viewport.startRow;
    this.loadedEndRow = this.viewport.endRow;
    this.viewportDirty = false;
  }

  private ensurePage(page: number): Array<CellData[] | undefined> {
    const cached = this.pageCache.get(page);
    if (cached) {
      // LRU：命中后移到队尾。
      this.pageCache.delete(page);
      this.pageCache.set(page, cached);
      return cached;
    }

    const pageStart = page * VIEW_PAGE_ROWS;
    const pageRows: Array<CellData[] | undefined> = new Array(VIEW_PAGE_ROWS);

    if (this.reader) {
      const rows = this.reader.readRowsWithIndex(this.sheetIndex, pageStart, VIEW_PAGE_ROWS);
      for (const item of rows) {
        const index = item.row - pageStart;
        if (index >= 0 && index < VIEW_PAGE_ROWS) {
          pageRows[index] = item.cells;
        }
      }
    }

    this.pageCache.set(page, pageRows);
    while (this.pageCache.size > MAX_CACHED_PAGES) {
      const oldest = this.pageCache.keys().next().value;
      if (oldest === undefined) break;
      this.pageCache.delete(oldest);
    }

    return pageRows;
  }

  /** 用前 sampleRows 行估算列宽（复杂度 O(sampleRows × 实际单元格数)）。 */
  private calculateColumnWidths(): void {
    if (!this.ctx || !this.reader) return;

    this.ctx.font = `${this.config.fontSize}px ${this.config.fontFamily}`;
    this.columnWidths = {};

    const sampleRows = Math.min(this.maxRow + 1, Math.max(1, this.config.sampleRows));
    const rows = this.reader.readRows(this.sheetIndex, 0, sampleRows);

    for (const row of rows) {
      for (let col = 0; col < row.length; col++) {
        const cellData = row[col];
        if (!cellData) continue;

        const result = this.formatCellText(cellData);
        const textWidth = this.ctx.measureText(result.text).width;
        const paddedWidth = Math.min(Math.max(textWidth + 16, MIN_CELL_WIDTH), MAX_CELL_WIDTH);
        if (paddedWidth > (this.columnWidths[col] || 0)) {
          this.columnWidths[col] = Math.floor(paddedWidth);
        }
      }
    }
  }

  private getCellWidth(col: number): number {
    return (this.columnWidths[col] || DEFAULT_CELL_WIDTH) * this.zoom;
  }

  private calculateDimensions(): void {
    if (!this.canvas) return;

    const rowSpan = Math.max(1, Math.min(
      this.config.maxRenderRows,
      Math.floor((this.displayHeight - this.config.headerHeight) / (this.config.cellHeight * this.zoom))
    ));

    const availableWidth = Math.max(0, this.displayWidth - this.config.headerWidth);
    let visibleCols = 0;
    let width = 0;
    const columnLimit = Math.min(this.maxCol, this.config.maxRenderColumns - 1);
    for (let col = 0; col <= columnLimit; col++) {
      width += this.getCellWidth(col);
      visibleCols++;
      if (width >= availableWidth) break;
    }
    const colSpan = Math.max(1, Math.min(visibleCols || 1, this.config.maxRenderColumns));

    const maxStartRow = Math.max(0, this.maxRow - rowSpan + 1);
    const maxStartCol = Math.max(0, this.maxCol - colSpan + 1);
    const startRow = clamp(this.viewport.startRow, 0, maxStartRow);
    const startCol = clamp(this.viewport.startCol, 0, maxStartCol);

    this.viewport = {
      startRow,
      endRow: Math.min(this.maxRow, startRow + rowSpan - 1),
      startCol,
      endCol: Math.min(this.maxCol, startCol + colSpan - 1)
    };
  }

  private draw(): void {
    if (!this.ctx) return;

    const ctx = this.ctx;
    ctx.fillStyle = this.config.backgroundColor;
    ctx.fillRect(0, 0, this.displayWidth, this.displayHeight);

    this.drawHeader(ctx);
    this.drawCells(ctx);
    this.drawGrid(ctx);
  }

  private drawHeader(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = this.config.headerBackgroundColor;
    ctx.fillRect(0, 0, this.config.headerWidth, this.config.headerHeight);

    const headerRightEdge = this.getHeaderRightEdge();
    ctx.fillRect(this.config.headerWidth, 0, headerRightEdge - this.config.headerWidth, this.config.headerHeight);
    ctx.fillRect(0, this.config.headerHeight, this.config.headerWidth, this.displayHeight - this.config.headerHeight);

    ctx.fillStyle = this.config.textColor;
    ctx.font = `${this.config.fontSize}px ${this.config.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let xPos = this.config.headerWidth;
    for (let col = this.viewport.startCol; col <= this.viewport.endCol; col++) {
      const cellWidth = this.getCellWidth(col);
      ctx.fillText(columnToLetter(col), xPos + cellWidth / 2, this.config.headerHeight / 2);
      xPos += cellWidth;
    }

    ctx.textAlign = 'right';
    for (let row = this.viewport.startRow; row <= this.viewport.endRow; row++) {
      const y = this.config.headerHeight + (row - this.viewport.startRow) * this.config.cellHeight * this.zoom + this.config.cellHeight * this.zoom / 2;
      ctx.fillText(String(row + 1), this.config.headerWidth - 4, y);
    }
  }

  private getHeaderRightEdge(): number {
    let width = this.config.headerWidth;
    for (let col = this.viewport.startCol; col <= this.viewport.endCol; col++) {
      width += this.getCellWidth(col);
    }
    return width;
  }

  private drawCells(ctx: CanvasRenderingContext2D): void {
    ctx.font = `${this.config.fontSize}px ${this.config.fontFamily}`;

    let xPos = this.config.headerWidth;
    for (let col = this.viewport.startCol; col <= this.viewport.endCol; col++) {
      const cellWidth = this.getCellWidth(col);

      for (let row = this.viewport.startRow; row <= this.viewport.endRow; row++) {
        const rowData = this.viewRows[row - this.viewport.startRow];
        if (!rowData) continue;

        const cellData = rowData[col];
        if (!cellData) continue;

        const y = this.config.headerHeight + (row - this.viewport.startRow) * this.config.cellHeight * this.zoom;

        const result = this.formatCellText(cellData);

        ctx.fillStyle = result.color || this.config.textColor;
        ctx.textBaseline = 'middle';

        if (cellData.isNumber() || isDateFormat(cellData.formatCode || '')) {
          ctx.textAlign = 'right';
          ctx.fillText(result.text, xPos + cellWidth - 4, y + this.config.cellHeight * this.zoom / 2);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(result.text, xPos + 4, y + this.config.cellHeight * this.zoom / 2);
        }
      }

      xPos += cellWidth;
    }
  }

  private drawGrid(ctx: CanvasRenderingContext2D): void {
    ctx.strokeStyle = this.config.borderColor;
    ctx.lineWidth = 1 / this.dpr;

    const startX = this.config.headerWidth;
    const startY = this.config.headerHeight;

    ctx.beginPath();
    let xPos = startX;
    for (let col = this.viewport.startCol; col <= this.viewport.endCol + 1; col++) {
      ctx.moveTo(xPos, startY);
      ctx.lineTo(xPos, this.displayHeight);
      if (col <= this.viewport.endCol) {
        xPos += this.getCellWidth(col);
      }
    }
    ctx.stroke();

    ctx.beginPath();
    for (let row = this.viewport.startRow; row <= this.viewport.endRow + 1; row++) {
      const y = startY + (row - this.viewport.startRow) * this.config.cellHeight * this.zoom;
      ctx.moveTo(startX, y);
      ctx.lineTo(xPos, y);
    }
    ctx.stroke();
  }

  private setupScrollHandler(): void {
    if (!this.canvas) return;

    this.removeScrollHandler();

    const handler = (e: WheelEvent): void => {
      e.preventDefault();

      const rowSpan = this.viewport.endRow - this.viewport.startRow + 1;
      const colSpan = this.viewport.endCol - this.viewport.startCol + 1;
      const rowStep = Math.ceil(Math.abs(e.deltaY) / 50) || 1;
      const colStep = Math.ceil(Math.abs(e.deltaX) / 50) || 1;

      const deltaRow = e.deltaY > 0 ? rowStep : e.deltaY < 0 ? -rowStep : 0;
      const deltaCol = e.deltaX > 0 ? colStep : e.deltaX < 0 ? -colStep : 0;

      const maxStartRow = Math.max(0, this.maxRow - rowSpan + 1);
      const maxStartCol = Math.max(0, this.maxCol - colSpan + 1);
      const newStartRow = clamp(this.viewport.startRow + deltaRow, 0, maxStartRow);
      const newStartCol = clamp(this.viewport.startCol + deltaCol, 0, maxStartCol);

      if (newStartRow !== this.viewport.startRow || newStartCol !== this.viewport.startCol) {
        this.viewport.startRow = newStartRow;
        this.viewport.endRow = Math.min(this.maxRow, newStartRow + rowSpan - 1);
        this.viewport.startCol = newStartCol;
        this.viewport.endCol = Math.min(this.maxCol, newStartCol + colSpan - 1);
        this.viewportDirty = true;
        this.loadViewportData();
        this.draw();
      }
    };

    this.wheelHandler = handler;
    this.canvas.addEventListener('wheel', handler, { passive: false });
  }

  private removeScrollHandler(): void {
    if (this.canvas && this.wheelHandler) {
      this.canvas.removeEventListener('wheel', this.wheelHandler);
    }
    this.wheelHandler = null;
  }

  setZoom(zoom: number): void {
    this.zoom = Math.max(0.5, Math.min(3, zoom));
    this.calculateDimensions();
    this.viewportDirty = true;
    this.loadViewportData();
    this.draw();
  }

  scrollTo(row: number, col: number): void {
    this.viewport.startRow = Math.max(0, row);
    this.viewport.startCol = Math.max(0, col);
    this.calculateDimensions();
    this.viewportDirty = true;
    this.loadViewportData();
    this.draw();
  }

  resize(width: number, height: number): void {
    if (!this.canvas) return;

    this.displayWidth = width;
    this.displayHeight = height;
    this.canvas.width = Math.floor(width * this.dpr);
    this.canvas.height = Math.floor(height * this.dpr);
    this.canvas.style.width = width + 'px';
    this.canvas.style.height = height + 'px';

    // 设置 canvas.width 会重置变换；用 setTransform 避免多次 scale 累乘。
    this.resetTransform();

    this.calculateDimensions();
    this.viewportDirty = true;
    this.loadViewportData();
    this.draw();
  }

  destroy(): void {
    this.removeScrollHandler();
    this.canvas = null;
    this.ctx = null;
    this.reader = null;
    this.viewRows = [];
    this.pageCache.clear();
    this.columnWidths = {};
    this.loadedStartRow = -1;
    this.loadedEndRow = -1;
  }

  private resetTransform(): void {
    if (this.ctx) {
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
  }

  private formatCellText(cellData: CellData): { text: string; color?: string } {
    if (cellData.isNumber()) {
      return formatCell(cellData.getNumberValue()!, cellData.formatCode);
    }

    if (cellData.isText()) {
      return { text: cellData.getTextValue() || '' };
    }

    if (cellData.isBoolean()) {
      return { text: cellData.getBooleanValue() ? 'TRUE' : 'FALSE' };
    }

    if (cellData.isDate()) {
      return formatCell(cellData.getDateValue()!, cellData.formatCode || 'm/d/yy');
    }

    return { text: '' };
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
