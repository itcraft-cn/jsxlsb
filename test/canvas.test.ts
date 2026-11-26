import { describe, it, expect, vi, afterEach } from 'vitest';
import { CanvasRenderer } from '../src/render/canvas/CanvasRenderer';
import { XlsbWriter } from '../src/api/XlsbWriter';
import { XlsbReader } from '../src/api/XlsbReader';
import { CellData } from '../src/core/cell/CellData';

const TOTAL_ROWS = 1000;
const COLUMNS = 5;

function buildWorkbook(): Uint8Array {
  const writer = XlsbWriter.builder().buffer().build();
  writer.startSheet('canvas', COLUMNS);
  for (let offset = 0; offset < TOTAL_ROWS; offset += 500) {
    const count = Math.min(500, TOTAL_ROWS - offset);
    const chunk: CellData[][] = new Array(count);
    for (let r = 0; r < count; r++) {
      const row = offset + r;
      chunk[r] = [CellData.text(`R${row}`), CellData.number(row), CellData.number(row + 1), CellData.number(row + 2), CellData.text('x')];
    }
    writer.writeRows(chunk);
  }
  writer.endSheet();
  return writer.close() as Uint8Array;
}

function createContext() {
  const ctx: any = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: '',
    textBaseline: '',
    measureCalls: 0,
    scaleCalls: 0,
    setTransformCalls: 0,
    measureText(text: string) {
      ctx.measureCalls++;
      return { width: text.length * 7 };
    },
    fillRect() {},
    fillText() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    setTransform() {
      ctx.setTransformCalls++;
    },
    scale() {
      ctx.scaleCalls++;
    }
  };
  return ctx;
}

function createCanvas(ctx: any) {
  const listeners = new Map<string, Set<Function>>();
  const canvas: any = {
    clientWidth: 800,
    clientHeight: 600,
    width: 0,
    height: 0,
    style: {},
    listeners,
    getContext() {
      return ctx;
    },
    addEventListener(type: string, handler: Function) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(handler);
    },
    removeEventListener(type: string, handler: Function) {
      listeners.get(type)?.delete(handler);
    },
    dispatch(type: string, event: any) {
      for (const handler of listeners.get(type) || []) {
        handler(event);
      }
    }
  };
  return canvas;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Canvas 视口渲染', () => {
  it('只加载视口窗口、按采样行测宽，滚动范围随窗口移动', () => {
    vi.stubGlobal('window', { devicePixelRatio: 2 });

    const buffer = buildWorkbook();
    const reader = XlsbReader.builder().buffer(buffer).build();
    const ctx = createContext();
    const canvas = createCanvas(ctx);
    const renderer = new CanvasRenderer({
      maxRenderRows: 10,
      maxRenderColumns: COLUMNS,
      sampleRows: 5
    });

    renderer.render(canvas, reader, 0);

    const state: any = renderer;
    expect(state.viewRows.length).toBe(10);
    expect(state.viewport.startRow).toBe(0);
    expect(state.viewport.endRow).toBe(9);

    // 只对前 5 行 × 5 列执行 measureText，而不是全表。
    expect(ctx.measureCalls).toBeLessThanOrEqual(5 * COLUMNS);

    canvas.dispatch('wheel', { deltaY: 500, deltaX: 0, preventDefault() {} } as any);
    expect(state.viewport.startRow).toBe(10);
    expect(state.viewport.endRow).toBe(19);
    expect(state.viewRows.length).toBe(10);

    // 重新 render 不会累积 wheel 监听。
    renderer.render(canvas, reader, 0);
    expect(canvas.listeners.get('wheel')!.size).toBe(1);

    // resize 只重置变换，不累乘 scale。
    renderer.resize(1000, 600);
    expect(ctx.scaleCalls).toBe(0);
    expect(ctx.setTransformCalls).toBeGreaterThan(0);

    renderer.destroy();
    expect(canvas.listeners.get('wheel')!.size).toBe(0);
    reader.close();
  });
});
