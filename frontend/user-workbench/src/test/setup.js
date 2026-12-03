import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom 没有 ResizeObserver：React Flow 的画布容器依赖它测量尺寸。
// 这里提供最小实现，让画布类组件可以在单测中挂载；不参与任何生产逻辑。
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// jsdom 不做布局，Range 上没有几何 API；CodeMirror 6 在测量光标与行高时会调用它们。
// 这里只补“返回空矩形”的最小兜底，让真实编辑器能在单测里挂载，不伪造任何布局结果。
if (typeof Range !== 'undefined') {
  const emptyRect = () => ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({})
  });
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () => [];
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = emptyRect;
  }
}

afterEach(() => {
  cleanup();
});
