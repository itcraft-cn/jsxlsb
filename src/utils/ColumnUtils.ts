/** 0 基列号 → Excel 列名（支持到 16384 列 / XFD）。 */
export function columnToLetter(col: number): string {
  if (!Number.isFinite(col) || col < 0) {
    return '';
  }

  let index = Math.floor(col);
  let letters = '';

  do {
    letters = String.fromCharCode(65 + (index % 26)) + letters;
    index = Math.floor(index / 26) - 1;
  } while (index >= 0);

  return letters;
}
