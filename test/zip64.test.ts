import { describe, it, expect } from 'vitest';
import { ZipWriter } from '../src/core/container/ZipWriter';
import { ZipReader } from '../src/core/container/ZipReader';

function le16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function le32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function le64(value: number): number[] {
  const result: number[] = [];
  let v = BigInt(value);
  for (let i = 0; i < 8; i++) {
    result.push(Number(v & 0xffn));
    v >>= 8n;
  }
  return result;
}

describe('ZIP64', () => {
  it('entry count > 65535 uses ZIP64 EOCD and remains readable', () => {
    const writer = new ZipWriter(0);
    const count = 65536;
    for (let i = 0; i < count; i++) {
      writer.addEntry(`e${i}`, new Uint8Array([i & 0xff]));
    }
    const archive = writer.toUint8Array();
    const reader = new ZipReader(archive);
    expect(reader.getAllEntries().length).toBe(count);
    expect(reader.getEntry('e65535')).not.toBeNull();
    expect(Array.from(reader.getEntryData('e65535')!)).toEqual([0xff]);
  });

  it('parses per-entry ZIP64 extra sizes/offsets', () => {
    const name = new TextEncoder().encode('a');
    const data = new Uint8Array([0x78]);
    const crc = 0; // 测试只验证结构解析，不校验 CRC

    // 本地头: 30 + name, flag=0x0808, method=0, 大小置 0，随后数据 + 16 字节 descriptor
    const local: number[] = [
      ...le32(0x04034b50), ...le16(45), ...le16(0x0808), ...le16(0), ...le16(0), ...le16(0),
      ...le32(0), ...le32(0), ...le32(0), ...le16(name.length), ...le16(0),
      ...Array.from(name), ...Array.from(data),
      ...le32(0x08074b50), ...le32(crc), ...le32(data.length), ...le32(data.length)
    ];

    // ZIP64 extra: id=0x0001, size=16, uncompressed=1, compressed=1
    const extra = [...le16(0x0001), ...le16(16), ...le64(data.length), ...le64(data.length)];
    const centralOffset = local.length;
    const central: number[] = [
      ...le32(0x02014b50), ...le16(45), ...le16(45), ...le16(0x0808), ...le16(0),
      ...le16(0), ...le16(0), ...le32(crc),
      ...le32(0xFFFFFFFF), ...le32(0xFFFFFFFF),
      ...le16(name.length), ...le16(extra.length), ...le16(0), ...le16(0), ...le16(0),
      ...le32(0), ...le32(0),
      ...Array.from(name), ...extra
    ];

    const cdSize = central.length;
    const eocd64Offset = centralOffset + cdSize;
    const eocd64 = [
      ...le32(0x06064b50), ...le64(44), ...le16(45), ...le16(45), ...le32(0), ...le32(0),
      ...le64(1), ...le64(1), ...le64(cdSize), ...le64(centralOffset)
    ];
    const locator = [...le32(0x07064b50), ...le32(0), ...le64(eocd64Offset), ...le32(1)];
    const eocd = [
      ...le32(0x06054b50), ...le16(0), ...le16(0), ...le16(0xFFFF), ...le16(0xFFFF),
      ...le32(0xFFFFFFFF), ...le32(0xFFFFFFFF), ...le16(0)
    ];

    const archive = new Uint8Array([
      ...local, ...central, ...eocd64, ...locator, ...eocd
    ]);
    const reader = new ZipReader(archive);
    const entry = reader.getEntry('a');
    expect(entry).not.toBeNull();
    expect(entry!.uncompressedSize).toBe(1);
    expect(entry!.compressedSize).toBe(1);
    expect(Array.from(reader.getEntryData('a')!)).toEqual([0x78]);
  });

  it('rejects ZIP64 sentinels without locator', () => {
    const eocd = new Uint8Array([
      ...le32(0x06054b50), ...le16(0), ...le16(0), ...le16(0xFFFF), ...le16(0xFFFF),
      ...le32(0xFFFFFFFF), ...le32(0xFFFFFFFF), ...le16(0)
    ]);
    expect(() => new ZipReader(eocd)).toThrow(/ZIP64/);
  });
});
