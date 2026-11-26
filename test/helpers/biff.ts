import { writeVarInt, writeVarSize } from '../../src/core/biff12/VarInt';

export function intLE(value: number): number[] {
  return [
    value & 0xFF,
    (value >> 8) & 0xFF,
    (value >> 16) & 0xFF,
    (value >> 24) & 0xFF
  ];
}

export function utf16le(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes.push(code & 0xFF, (code >> 8) & 0xFF);
  }
  return bytes;
}

export function record(recordType: number, payload: number[]): number[] {
  return [
    ...writeVarInt(recordType),
    ...writeVarSize(payload.length),
    ...payload
  ];
}

export function rowHeader(row: number): number[] {
  return record(0, intLE(row));
}

export function cellHeader(col: number, styleIndex = 0): number[] {
  return [
    ...intLE(col),
    styleIndex & 0xFF,
    (styleIndex >> 8) & 0xFF,
    (styleIndex >> 16) & 0xFF,
    0
  ];
}

export function buildSheet(records: number[][]): Uint8Array {
  const bytes: number[] = [];
  for (const rec of records) {
    bytes.push(...rec);
  }
  return new Uint8Array(bytes);
}
