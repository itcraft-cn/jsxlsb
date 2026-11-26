import { XlsbReader } from '../../api/XlsbReader';
import { CellData } from '../../core/cell/CellData';
import { CellType } from '../../core/cell/CellType';
import { HtmlConfig, defaultHtmlConfig } from './HtmlConfig';
import { defaultStyles, applyStyles } from './HtmlStyles';
import { formatCell } from '../../utils/FormatUtils';
import { columnToLetter } from '../../utils/ColumnUtils';

export class HtmlRenderer {
  private config: HtmlConfig;
  private customStyles: Record<string, string> = {};

  constructor(config?: Partial<HtmlConfig>) {
    this.config = { ...defaultHtmlConfig, ...config };
  }

  render(reader: XlsbReader, sheetIndex: number, config?: Partial<HtmlConfig>): HTMLTableElement {
    const finalConfig = { ...this.config, ...config };

    const table = document.createElement('table');
    table.className = `jsxlsb-table jsxlsb-theme-${finalConfig.theme}`;

    if (finalConfig.theme === 'dark') {
      applyStyles(table, { ...defaultStyles.table, ...defaultStyles.darkTheme.table });
    } else {
      applyStyles(table, defaultStyles.table);
    }

    const thead = document.createElement('thead');
    thead.className = 'jsxlsb-header';

    if (finalConfig.stickyHeader) {
      thead.style.position = 'sticky';
      thead.style.top = '0';
    }

    if (finalConfig.showHeader) {
      const headerRow = document.createElement('tr');
      headerRow.className = 'jsxlsb-header-row';

      const cornerCell = document.createElement('th');
      cornerCell.className = 'jsxlsb-corner-cell';
      applyStyles(cornerCell, defaultStyles.header);
      headerRow.appendChild(cornerCell);

      for (let col = 0; col < finalConfig.maxColumns; col++) {
        const colHeader = document.createElement('th');
        colHeader.className = 'jsxlsb-col-header';
        colHeader.textContent = columnToLetter(col);
        applyStyles(colHeader, defaultStyles.header);
        colHeader.style.width = `${finalConfig.cellWidth}px`;
        headerRow.appendChild(colHeader);
      }

      thead.appendChild(headerRow);
    }

    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.className = 'jsxlsb-body';

    const bodyFragment = document.createDocumentFragment();
    let rowCount = 0;
    let currentTr: HTMLTableRowElement | null = null;

    reader.forEachRow(sheetIndex, {
      onRowStart(rowIndex: number, columnCount: number) {
        currentTr = null;
        if (rowCount >= finalConfig.maxRows) return;

        const tr = document.createElement('tr');
        tr.className = 'jsxlsb-row';
        tr.dataset.row = String(rowIndex);

        const rowHeader = document.createElement('td');
        rowHeader.className = 'jsxlsb-row-header';
        rowHeader.textContent = String(rowIndex + 1);
        applyStyles(rowHeader, defaultStyles.header);
        tr.appendChild(rowHeader);

        bodyFragment.appendChild(tr);
        currentTr = tr;
      },
      onCell(row: number, col: number, cellData: CellData) {
        if (!currentTr) return;
        if (col >= finalConfig.maxColumns) return;

        const td = document.createElement('td');
        td.className = 'jsxlsb-cell';
        td.dataset.row = String(row);
        td.dataset.col = String(col);

        applyStyles(td, defaultStyles.cell);

        if (cellData.isNumber()) {
          const result = formatCell(cellData.getNumberValue()!, cellData.formatCode);
          td.textContent = result.text;
          if (result.color) {
            td.style.color = result.color;
          }
        } else if (cellData.isText()) {
          td.textContent = cellData.getTextValue() || '';
        } else if (cellData.isBoolean()) {
          td.textContent = cellData.getBooleanValue() ? 'TRUE' : 'FALSE';
        } else if (cellData.isDate()) {
          const excelDate = cellData.getDateValue()!;
          const result = formatCell(excelDate, cellData.formatCode || 'm/d/yy');
          td.textContent = result.text;
        } else {
          td.textContent = '';
        }

        td.style.width = `${finalConfig.cellWidth}px`;
        currentTr.appendChild(td);
      },
      onRowEnd(rowIndex: number) {
        rowCount++;
        currentTr = null;
      }
    });

    tbody.appendChild(bodyFragment);
    table.appendChild(tbody);

    return table;
  }

  renderTo(container: HTMLElement, reader: XlsbReader, sheetIndex: number, config?: Partial<HtmlConfig>): void {
    const table = this.render(reader, sheetIndex, config);
    container.appendChild(table);
  }

  setStyles(styles: Record<string, string>): void {
    this.customStyles = styles;
  }
}