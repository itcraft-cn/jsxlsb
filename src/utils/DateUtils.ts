/**
 * Excel 日期序列号工具。
 *
 * Excel（及其 1900 日期系统）以 1899-12-30 为序列号 0：
 * - 1900-01-01 → 2（Excel 保留了不存在的 1900-02-29，序列号 60）
 * - 2024-01-01 → 45292
 *
 * 与 rxlsb / cxlsb / jxlsb 保持一致，不再做 +1 / -1 补偿。
 */

/** 1899-12-30T00:00:00Z 的毫秒时间戳。 */
const EXCEL_EPOCH_MILLIS = -2209161600000;

export function timestampToExcelDate(timestamp: number): number {
  return (timestamp - EXCEL_EPOCH_MILLIS) / (24 * 60 * 60 * 1000);
}

export function excelDateToTimestamp(excelDate: number): number {
  return Math.round(excelDate * 24 * 60 * 60 * 1000 + EXCEL_EPOCH_MILLIS);
}
