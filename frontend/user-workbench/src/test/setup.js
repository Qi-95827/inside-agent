import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';
import zhCN from '../i18n/locales/zh-CN.json';
import enUS from '../i18n/locales/en-US.json';
import { registerLocaleMessages } from '../i18n';

// 测试环境预注册双语词典，确保全部既有单测继续同步即时读取文案。
registerLocaleMessages('zh-CN', zhCN);
registerLocaleMessages('en-US', enUS);

/*
 * 图表组件经 React.lazy 动态加载真实 ECharts 实现，全量并行跑 98 个测试文件时，
 * 懒加载 chunk 落地可能超过 Testing Library 默认的 1s 异步等待上限，从而出现与
 * 断言语义无关的偶发超时。这里只放宽 findBy/waitFor 的等待预算，断言内容不变。
 */
configure({ asyncUtilTimeout: 5000 });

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

// cmdk 在选中项变化时会调用 scrollIntoView 保证可见；jsdom 没有该方法。
// 只在缺失时补空实现，不改变任何真实滚动行为。
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

/**
 * 可控的 matchMedia 桩（Step 2C）。
 *
 * <p>`sonner` 的 reduced-motion 检测与 MUI `useMediaQuery` 都依赖 `window.matchMedia`；
 * jsdom 完全不实现它。这里给出一份可查询、可派发 change 的最小实现：
 * - 默认所有查询都返回 `matches: false`，因此既有断点行为（窄屏分支）保持不变；
 * - 单测可通过 `globalThis.__wbMedia.set(query, true)` 精确模拟
 *   `(prefers-reduced-motion: reduce)`、`(min-width:1024px)`、`(min-width:900px)`；
 * - `reset()` 在用例之间复位，避免状态泄漏到后续用例。
 */
const mediaQueries = new Map();

/**
 * 归一化媒体查询键：
 * CSS 规范中 `(prefers-reduced-motion)`（布尔上下文，motion-dom 实际订阅此写法）与
 * `(prefers-reduced-motion: reduce)` 等价同真；归一化为同一键保证两者同步命中与派发 change。
 */
function normalizeMediaQuery(query) {
  const trimmed = String(query).trim();
  if (trimmed === '(prefers-reduced-motion)' || trimmed === '(prefers-reduced-motion: reduce)') {
    return '(prefers-reduced-motion: reduce)';
  }
  return trimmed;
}

function createMediaQueryList(query) {
  const normalized = normalizeMediaQuery(query);
  const listeners = new Set();
  const legacyListeners = new Set();
  const notify = event => {
    listeners.forEach(listener => listener?.(event));
    legacyListeners.forEach(listener => listener?.(event));
  };
  return {
    media: query,
    __normalized: normalized,
    get matches() {
      return mediaQueries.get(normalized) === true;
    },
    onchange: null,
    addEventListener(type, listener) {
      if (type === 'change' && listener) listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'change' && listener) listeners.delete(listener);
    },
    addListener(listener) {
      if (listener) legacyListeners.add(listener);
    },
    removeListener(listener) {
      if (listener) legacyListeners.delete(listener);
    },
    dispatchEvent(event) {
      notify(event);
      return true;
    }
  };
}

const installedQueryLists = [];

globalThis.window.matchMedia = query => {
  const list = createMediaQueryList(String(query));
  installedQueryLists.push(list);
  return list;
};

globalThis.__wbMedia = {
  /** 设定某个媒体查询的匹配结果，并向所有等价规范键的已挂载监听器派发 change。 */
  set(query, matches) {
    const key = normalizeMediaQuery(query);
    const next = Boolean(matches);
    mediaQueries.set(key, next);
    for (const list of installedQueryLists) {
      if (list.__normalized === key) {
        list.dispatchEvent({ matches: next, media: list.media });
      }
    }
  },
  /** 读取当前设定值；未设定时与真实实现默认值一致返回 false。 */
  get(query) {
    return mediaQueries.get(normalizeMediaQuery(query)) === true;
  },
  /** 用例间复位：同时通知常驻全局监听器（如 motion-dom）回落为 false，防止状态粘滞。 */
  reset() {
    const activeKeys = new Set();
    for (const [key, value] of mediaQueries.entries()) {
      if (value) activeKeys.add(key);
    }
    mediaQueries.clear();
    for (const list of installedQueryLists) {
      if (activeKeys.has(list.__normalized)) {
        list.dispatchEvent({ matches: false, media: list.media });
      }
    }
  }
};

afterEach(() => {
  cleanup();
  globalThis.__wbMedia?.reset();
});
