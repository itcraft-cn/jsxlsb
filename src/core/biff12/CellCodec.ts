import { decodeUTF16LE, readIntLE } from './VarInt';

/**
 * BIFF12 单元格编码/解码的单一实现。
 *
 * 读取器（SheetReader）与模板解析器（SheetParser）共用本模块，
 * 避免两处 RK 位标志或内联字符串布局再次分叉。
 */

/**
 * RK 数值解码。
 *
 * 标准 RK 位标志：
 * - bit0 (0x01) = fX100，数值需除以 100；
 * - bit1 (0x02) = fInt，30 位有符号整数，否则为 double 的高 30 位。
 */
export function decodeRk(rkValue: number): number {
  const isInt = (rkValue & 0x02) !== 0;
  const div100 = (rkValue & 0x01) !== 0;
  const valueBits = rkValue & 0xFFFFFFFC;

  let value: number;
  if (isInt) {
    // 保留符号：0xFFFFFFFC >> 2 === -1
    value = valueBits >> 2;
  } else {
    const buffer = new ArrayBuffer(8);
    const view = new DataView(buffer);
    view.setInt32(0, 0, true);
    view.setInt32(4, valueBits, true);
    value = view.getFloat64(0, true);
  }

  return div100 ? value / 100 : value;
}

/**
 * 解析 BrtCellSt（内联字符串）的单元格文本。
 *
 * 记录负载布局：column(4) + style(3) + flags(1) + cch(4) + UTF-16LE 文本。
 * `offset` 为记录负载起点，`size` 为记录负载长度。
 *
 * 长度不合法（截断/越界）时返回 null，由调用方决定跳过或报警。
 */
export function decodeInlineString(
  buffer: Uint8Array,
  offset: number,
  size: number
): string | null {
  if (size < 12 || offset < 0 || offset + 12 > buffer.length) {
    return null;
  }

  const charCount = readIntLE(buffer, offset + 8);
  if (charCount < 0) {
    return null;
  }

  const textBytes = charCount * 2;
  if (12 + textBytes > size || offset + 12 + textBytes > buffer.length) {
    return null;
  }

  return decodeUTF16LE(buffer, offset + 12, charCount);
}
