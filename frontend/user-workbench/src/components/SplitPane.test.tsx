import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SplitPane from './SplitPane';
import {
  LEFT_PANEL_ID,
  RIGHT_PANEL_ID,
  clearStoredSizes,
  isValidSizes,
  layoutToSizes,
  parseStoredSizes,
  readStoredSizes,
  sizesToLayout,
  writeStoredSizes,
  type SizeStorage
} from './split/sizes';

const KEY = 'wb.test.split';

/** 内存存储：不触碰真实 localStorage，纯函数测试用。 */
function memoryStorage(initial: Record<string, string> = {}): SizeStorage & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: key => (key in data ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: key => {
      delete data[key];
    }
  };
}

function renderSplit(overrides: Partial<React.ComponentProps<typeof SplitPane>> = {}) {
  return render(
    <div style={{ height: 400 }}>
      <SplitPane
        storageKey={KEY}
        defaultSizes={[66, 34]}
        minSizes={[45, 22]}
        rightVisible
        ariaLabel="调整画布与检查器宽度"
        testId="split-probe"
        left={<div data-testid="left-content">左栏</div>}
        right={<div data-testid="right-content">右栏</div>}
        {...overrides}
      />
    </div>
  );
}

/**
 * 给容器补一个稳定尺寸。
 *
 * <p>jsdom 不做布局，`react-resizable-panels` 在拿不到容器宽高时会把布局标记为
 * “deferred”，此时任何调宽（imperative 或键盘）都不会落到 DOM。真实浏览器里容器总有尺寸，
 * 因此这里补足测量值，让「双击复位」和「方向键调宽」在单测中也能被真实验证，而不是只断言被调用。
 */
function stubMeasuredLayout() {
  const rect = {
    width: 1000,
    height: 400,
    top: 0,
    left: 0,
    right: 1000,
    bottom: 400,
    x: 0,
    y: 0,
    toJSON: () => ({})
  };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => rect as DOMRect);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => 1000);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => 400);
  class LiveResizeObserver {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      const entry = {
        target,
        contentRect: rect,
        borderBoxSize: [{ inlineSize: 1000, blockSize: 400 }],
        contentBoxSize: [{ inlineSize: 1000, blockSize: 400 }]
      } as unknown as ResizeObserverEntry;
      this.callback([entry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', LiveResizeObserver);
}

/** 读取两侧面板的真实布局占比（库把比例写在 flex-grow 上）。 */
function panelRatios() {
  const panels = Array.from(document.querySelectorAll('[data-panel="true"]'));
  return panels.map(panel => Math.round(Number((panel as HTMLElement).style.flexGrow) * 100));
}

describe('SplitPane 纯函数：比例校验与持久化', () => {
  it('合法比例原样返回，并保留两位小数', () => {
    expect(parseStoredSizes('[66,34]', [50, 50], [45, 22])).toEqual([66, 34]);
    expect(parseStoredSizes('[66.666,33.334]', [50, 50], [45, 22])).toEqual([66.67, 33.33]);
  });

  it('损坏 JSON / 非 2 元数组 / 非有限数字 / 越界 / 总和异常一律回退默认值', () => {
    const defaults: [number, number] = [66, 34];
    const mins: [number, number] = [45, 22];
    expect(parseStoredSizes('not-json', defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('{"left":66}', defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('[66]', defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('[66,34,0]', defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('["66","34"]', defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('[null,34]', defaults, mins)).toEqual(defaults);
    // 越界：左侧低于下限、右侧低于下限（等于下限仍算合法）。
    expect(parseStoredSizes('[40,60]', defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('[79,21]', defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('[78,22]', defaults, mins)).toEqual([78, 22]);
    // 总和偏离超过 1 个百分点。
    expect(parseStoredSizes('[60,30]', defaults, mins)).toEqual(defaults);
    // 负数即使总和凑成 100 也不合法。
    expect(parseStoredSizes('[-10,110]', defaults, mins)).toEqual(defaults);
    // 空值等同于没有保存过。
    expect(parseStoredSizes(null, defaults, mins)).toEqual(defaults);
    expect(parseStoredSizes('', defaults, mins)).toEqual(defaults);
  });

  it('总和容差为 ±1：恰好 99 与 101 都接受，98.9 拒绝', () => {
    expect(parseStoredSizes('[65,34]', [66, 34], [45, 22])).toEqual([65, 34]);
    expect(parseStoredSizes('[66.5,34.5]', [66, 34], [45, 22])).toEqual([66.5, 34.5]);
    expect(parseStoredSizes('[66,33]', [66, 30], [45, 22])).toEqual([66, 33]);
    expect(parseStoredSizes('[64,34.9]', [66, 30], [45, 22])).toEqual([66, 30]);
  });

  it('存储读写与清除全部容错，抛错的存储不会向外冒泡', () => {
    const storage = memoryStorage();
    writeStoredSizes(KEY, [70, 30], storage);
    expect(storage.data[KEY]).toBe('[70,30]');
    expect(readStoredSizes(KEY, [66, 34], [45, 22], storage)).toEqual([70, 30]);
    clearStoredSizes(KEY, storage);
    expect(storage.data[KEY]).toBeUndefined();

    const throwing: SizeStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      }
    };
    expect(readStoredSizes(KEY, [66, 34], [45, 22], throwing)).toEqual([66, 34]);
    expect(() => writeStoredSizes(KEY, [70, 30], throwing)).not.toThrow();
    expect(() => clearStoredSizes(KEY, throwing)).not.toThrow();
    // 存储不可用（null）同样不抛错。
    expect(readStoredSizes(KEY, [66, 34], [45, 22], null)).toEqual([66, 34]);
    expect(() => writeStoredSizes(KEY, [70, 30], null)).not.toThrow();
  });

  it('布局映射与反向映射严格使用稳定面板 ID', () => {
    expect(LEFT_PANEL_ID).toBe('wb-left');
    expect(RIGHT_PANEL_ID).toBe('wb-right');
    expect(sizesToLayout([66, 34])).toEqual({ 'wb-left': 66, 'wb-right': 34 });
    expect(layoutToSizes({ 'wb-left': 70, 'wb-right': 30 }, [45, 22])).toEqual([70, 30]);
    // 库回传的中间值不合法时必须返回 null，由调用方保留上一次合法比例。
    expect(layoutToSizes({ 'wb-left': 30, 'wb-right': 70 }, [45, 22])).toBeNull();
    expect(layoutToSizes(null, [45, 22])).toBeNull();
    expect(isValidSizes([66, 34], [45, 22])).toBe(true);
    expect(isValidSizes([NaN, 34], [45, 22])).toBe(false);
  });
});

describe('SplitPane 真实渲染（不 mock react-resizable-panels）', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('双栏渲染并暴露带 aria-label 的 role=separator 分割柄', () => {
    renderSplit();
    expect(screen.getByTestId('split-probe')).toHaveAttribute('data-split-mode', 'split');
    expect(screen.getByTestId('left-content')).toBeInTheDocument();
    expect(screen.getByTestId('right-content')).toBeInTheDocument();

    const separator = screen.getByRole('separator', { name: '调整画布与检查器宽度' });
    expect(separator).toBeInTheDocument();
    expect(separator).toHaveAttribute('aria-valuenow', '66');
    // 分割柄必须可键盘聚焦，方向键才有落点。
    expect(separator).toHaveAttribute('tabindex', '0');
  });

  it('挂载时读取已保存比例并应用到两侧面板', () => {
    window.localStorage.setItem(KEY, '[55,45]');
    renderSplit();
    expect(panelRatios()).toEqual([55, 45]);
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '55');
  });

  it('损坏 JSON 静默回退默认比例，不白屏也不抛错', () => {
    window.localStorage.setItem(KEY, '{oops');
    renderSplit();
    expect(panelRatios()).toEqual([66, 34]);
  });

  it('越界与总和异常同样回退默认比例', () => {
    window.localStorage.setItem(KEY, '[20,80]');
    const first = renderSplit();
    expect(panelRatios()).toEqual([66, 34]);
    first.unmount();

    window.localStorage.setItem(KEY, '[50,20]');
    renderSplit();
    expect(panelRatios()).toEqual([66, 34]);
  });

  it('localStorage.getItem 抛错时仍按默认比例渲染', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderSplit();
    expect(screen.getByTestId('split-probe')).toHaveAttribute('data-split-mode', 'split');
    expect(panelRatios()).toEqual([66, 34]);
  });

  it('右侧隐藏时退回单栏全宽，且绝不把 [100,0] 写回已保存比例', () => {
    window.localStorage.setItem(KEY, '[20,80]');
    renderSplit({ rightVisible: false });

    expect(screen.getByTestId('split-probe')).toHaveAttribute('data-split-mode', 'single');
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.queryByTestId('right-content')).toBeNull();
    expect(screen.getByTestId('left-content')).toBeInTheDocument();
    // 关键不变量：隐藏右栏不得覆盖用户此前保存的双栏比例。
    expect(window.localStorage.getItem(KEY)).toBe('[20,80]');
  });

  it('双击分割柄把两侧复位到默认比例并重置存储', () => {
    stubMeasuredLayout();
    window.localStorage.setItem(KEY, '[55,45]');
    renderSplit();
    expect(panelRatios()).toEqual([55, 45]);

    fireEvent.doubleClick(screen.getByRole('separator'));

    expect(panelRatios()).toEqual([66, 34]);
    expect(window.localStorage.getItem(KEY)).toBe('[66,34]');
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', '66');
  });

  it('分割柄支持方向键调宽，并把新比例写回存储', () => {
    stubMeasuredLayout();
    renderSplit();
    const separator = screen.getByRole('separator');
    expect(separator).toHaveAttribute('aria-valuenow', '66');

    fireEvent.keyDown(separator, { key: 'ArrowLeft' });
    const afterLeft = Number(separator.getAttribute('aria-valuenow'));
    expect(afterLeft).toBeLessThan(66);

    const stored = window.localStorage.getItem(KEY);
    expect(stored).not.toBeNull();
    const sizes = JSON.parse(stored as string);
    expect(sizes).toHaveLength(2);
    expect(sizes[0] + sizes[1]).toBe(100);
    expect(sizes[0]).toBeCloseTo(afterLeft, 0);

    fireEvent.keyDown(separator, { key: 'ArrowRight' });
    expect(Number(separator.getAttribute('aria-valuenow'))).toBeGreaterThan(afterLeft);
  });

  it('两侧都挂载在面板容器内，避免分割线外溢', () => {
    const { container } = renderSplit();
    const panels = container.querySelectorAll('[data-panel="true"]');
    expect(panels).toHaveLength(2);
    expect(within(panels[0] as HTMLElement).getByTestId('left-content')).toBeInTheDocument();
    expect(within(panels[1] as HTMLElement).getByTestId('right-content')).toBeInTheDocument();
  });

  it('rightVisible 与 stacked 反复切换时不重挂载有状态子树，且不覆盖已保存双栏比例', () => {
    window.localStorage.setItem(KEY, '[55,45]');
    let leftMounts = 0;
    let rightMounts = 0;
    function StatefulLeft() {
      useEffect(() => {
        leftMounts += 1;
      }, []);
      return <div data-testid="stateful-left">左子树</div>;
    }
    function StatefulRight() {
      useEffect(() => {
        rightMounts += 1;
      }, []);
      return <div data-testid="stateful-right">右子树</div>;
    }

    const { rerender } = render(
      <div style={{ height: 400 }}>
        <SplitPane
          storageKey={KEY}
          defaultSizes={[66, 34]}
          minSizes={[45, 22]}
          rightVisible={false}
          ariaLabel="调整宽度"
          testId="split-stable"
          left={<StatefulLeft />}
          right={<StatefulRight />}
        />
      </div>
    );
    expect(leftMounts).toBe(1);
    expect(screen.getByTestId('split-stable')).toHaveAttribute('data-split-mode', 'single');

    // 打开右栏进入水平双栏：左子树不得重挂载，已保存比例不被改写。
    rerender(
      <div style={{ height: 400 }}>
        <SplitPane
          storageKey={KEY}
          defaultSizes={[66, 34]}
          minSizes={[45, 22]}
          rightVisible
          stacked={false}
          ariaLabel="调整宽度"
          testId="split-stable"
          left={<StatefulLeft />}
          right={<StatefulRight />}
        />
      </div>
    );
    expect(leftMounts).toBe(1);
    expect(rightMounts).toBe(1);
    expect(screen.getByTestId('split-stable')).toHaveAttribute('data-split-mode', 'split');
    expect(window.localStorage.getItem(KEY)).toBe('[55,45]');

    // 切到窄屏 stacked 堆叠再切回 split：左右子树均不得重挂载，且不覆写比例。
    rerender(
      <div style={{ height: 400 }}>
        <SplitPane
          storageKey={KEY}
          defaultSizes={[66, 34]}
          minSizes={[45, 22]}
          rightVisible
          stacked
          ariaLabel="调整宽度"
          testId="split-stable"
          left={<StatefulLeft />}
          right={<StatefulRight />}
        />
      </div>
    );
    expect(leftMounts).toBe(1);
    expect(rightMounts).toBe(1);
    expect(screen.getByTestId('split-stable')).toHaveAttribute('data-split-mode', 'stacked');
    expect(screen.queryByRole('separator')).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBe('[55,45]');

    rerender(
      <div style={{ height: 400 }}>
        <SplitPane
          storageKey={KEY}
          defaultSizes={[66, 34]}
          minSizes={[45, 22]}
          rightVisible
          stacked={false}
          ariaLabel="调整宽度"
          testId="split-stable"
          left={<StatefulLeft />}
          right={<StatefulRight />}
        />
      </div>
    );
    expect(leftMounts).toBe(1);
    expect(rightMounts).toBe(1);
    expect(window.localStorage.getItem(KEY)).toBe('[55,45]');
  });
});
