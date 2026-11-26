import { describe, it, expect } from 'vitest';
import { ZipWriter } from '../src/core/container/ZipWriter';
import { ZipReader, ZipLimitError } from '../src/core/container/ZipReader';

function makeZip(entries: Array<{ name: string; data: Uint8Array }>, level = 6): Uint8Array {
  const writer = new ZipWriter(level);
  for (const entry of entries) {
    writer.addEntry(entry.name, entry.data);
  }
  return writer.toUint8Array();
}

function repeated(byte: number, size: number): Uint8Array {
  const data = new Uint8Array(size);
  data.fill(byte);
  return data;
}

function findEocd(buffer: Uint8Array): number {
  for (let pos = buffer.length - 22; pos >= 0; pos--) {
    if (buffer[pos] === 0x50 && buffer[pos + 1] === 0x4B &&
        buffer[pos + 2] === 0x05 && buffer[pos + 3] === 0x06) {
      return pos;
    }
  }
  throw new Error('EOCD not found');
}

describe('ZIP 解压安全上限', () => {
  it('正常 deflate / store 往返', () => {
    for (const level of [0, 6]) {
      const zip = makeZip([
        { name: 'a.bin', data: new TextEncoder().encode('hello world') },
        { name: 'b.bin', data: repeated(65, 2048) }
      ], level);

      const reader = new ZipReader(zip);
      expect(new TextDecoder().decode(reader.getEntryData('a.bin')!)).toBe('hello world');
      expect(reader.getEntryData('b.bin')!.length).toBe(2048);
      expect(reader.getTotalUncompressed()).toBe(11 + 2048);
    }
  });

  it('声明长度超过单条目上限时构造即失败', () => {
    const zip = makeZip([{ name: 'big.bin', data: repeated(1, 1024) }]);
    expect(() => new ZipReader(zip, { maxEntrySize: 100 }))
      .toThrow(ZipLimitError);
  });

  it('条目数上限生效', () => {
    const zip = makeZip([
      { name: 'a.bin', data: repeated(1, 10) },
      { name: 'b.bin', data: repeated(2, 10) }
    ]);

    expect(() => new ZipReader(zip, { maxEntryCount: 1 }))
      .toThrow(ZipLimitError);
  });

  it('累计解压上限生效', () => {
    const zip = makeZip([
      { name: 'a.bin', data: repeated(1, 600) },
      { name: 'b.bin', data: repeated(2, 600) },
      { name: 'c.bin', data: repeated(3, 600) }
    ]);

    expect(() => new ZipReader(zip, { maxEntrySize: 1000, maxTotalSize: 1000 }))
      .toThrow(ZipLimitError);
  });

  it('实际解压长度超过上限时抛错（即使声明长度撒谎）', () => {
    const zip = makeZip([{ name: 'bomb.bin', data: repeated(7, 1000) }], 6);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const eocd = findEocd(zip);
    const centralOffset = view.getUint32(eocd + 16, true);

    // 把中央目录中的 uncompressedSize 从 1000 改成 10。
    view.setUint32(centralOffset + 24, 10, true);

    const reader = new ZipReader(zip, { maxEntrySize: 100 });
    expect(() => reader.getEntryData('bomb.bin')).toThrow(ZipLimitError);
  });

  it('压缩数据越界时给出可识别错误而不是静默截断', () => {
    const zip = makeZip([{ name: 'a.bin', data: repeated(9, 64) }]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const eocd = findEocd(zip);
    const centralOffset = view.getUint32(eocd + 16, true);

    view.setUint32(centralOffset + 20, 0xFFFFF, true);

    expect(() => new ZipReader(zip)).toThrow(/out of bounds/);
  });
});
