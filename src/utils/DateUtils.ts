/**
 * Excel 日期序列号工具。
 *
 * Excel（及其 1900 日期系统）以 1899-12-30 为序列号 0，但保留了一个
 * 不存在的 1900-02-29（序列号 60）。因此 1900-03-01 之前的日期需要
 * 回退 1 天，才能与 Excel 显示的序列号一致：
 * - 1900-01-01 → 1
 * - 1900-02-28 → 59
 * - 1900-03-01 → 61
 * - 2024-01-01 → 45292
 */

/** 1899-12-30T00:00:00Z 的毫秒时间戳。 */
const EXCEL_EPOCH_MILLIS = -2209161600000;

const DAY_MILLIS = 24 * 60 * 60 * 1000;

export function timestampToExcelDate(timestamp: number): number {
  const serial = (timestamp - EXCEL_EPOCH_MILLIS) / DAY_MILLIS;
  // Excel 的 1900 闰年 bug：1900-03-01 之前的日期要回退 1 天
  return serial >= 1 && serial < 61 ? serial - 1 : serial;
}

export function excelDateToTimestamp(excelDate: number): number {
  const adjusted = excelDate >= 1 && excelDate < 61 ? excelDate + 1 : excelDate;
  return Math.round(adjusted * DAY_MILLIS + EXCEL_EPOCH_MILLIS);
}
