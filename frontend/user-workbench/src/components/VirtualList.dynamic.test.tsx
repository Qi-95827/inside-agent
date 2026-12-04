import { StrictMode, createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import VirtualList from './VirtualList';
import type { VirtualListHandle } from './VirtualList';

/**
 * 动态行高专项回归（Step 2D）。
 *
 * <p>jsdom 不做布局，因此这里用**可控的布局桩**模拟真实浏览器：
 * - `Element.prototype.getBoundingClientRect`：列表容器返回视口高，行返回「按事件 ID 记录的行高」
 *   （未记录时回退 56px 估计值），其余元素返回零矩形；
 * - `ResizeObserver`：记录被观测元素，测试可显式投递一次 resize，驱动 `@tanstack/react-virtual`
 *   重新测量该行——这正是浏览器里展开一行后发生的事；
 * - `Element.prototype.scrollTo`：只在测试内补齐「写入 scrollTop + 派发 scroll」，
 *   因为 jsdom 既不实现滚动也不允许非滚动容器保留 scrollTop。
 *
 * 三处桩都在 `afterEach` 还原，不污染其它测试与生产代码。
 */

const VIEWPORT_HEIGHT = 400;
const ROW_HEIGHT = 56;
const EXPANDED_HEIGHT = 180;

let rowHeights: Map<string, number>;
let containerHeight: number;
let restoreRect: (() => void) | null = null;
let restoreScrollTo: (() => void) | null = null;

function makeRect(width: number, height: number): DOMRect {
  return {
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({})
  } as DOMRect;
}

/** 可投递的 ResizeObserver：浏览器里由它驱动行高重算。 */
class ControllableResizeObserver implements ResizeObserver {
  static instances: ControllableResizeObserver[] = [];
  private targets = new Set<Element>();

  constructor(private callback: ResizeObserverCallback) {
    ControllableResizeObserver.instances.push(this);
  }

  observe(target: Element) {
    this.targets.add(target);
  }

  unobserve(target: Element) {
    this.targets.delete(target);
  }

  disconnect() {
    this.targets.clear();
  }

  /** 向观测了该元素的所有实例投递一次 resize 回调。 */
  static deliver(target: Element) {
    for (const observer of ControllableResizeObserver.instances) {
      if (!observer.targets.has(target)) continue;
      observer.callback(
        [{ target } as unknown as ResizeObserverEntry],
        observer as unknown as ResizeObserver
      );
    }
  }
}

function installLayout(height: number) {
  rowHeights = new Map();
  containerHeight = height;
  ControllableResizeObserver.instances = [];

  const originalRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function getBoundingClientRect(this: Element) {
    if (this.getAttribute('role') === 'list') return makeRect(600, containerHeight);
    if (this.hasAttribute('data-index')) {
      const key = this.querySelector('[data-row-key]')?.getAttribute('data-row-key') ?? '';
      return makeRect(600, rowHeights.get(key) ?? ROW_HEIGHT);
    }
    return makeRect(0, 0);
  };
  restoreRect = () => {
    Element.prototype.getBoundingClientRect = originalRect;
  };

  // jsdom 不实现滚动：写入 scrollTop 并派发 scroll，让虚拟器收到真实滚动通知。
  const originalScrollTo = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function scrollTo(
    this: Element,
    x?: number | ScrollToOptions,
    y?: number
  ) {
    const top = typeof x === 'number' ? (y ?? 0) : x?.top;
    if (typeof top !== 'number') return;
    Object.defineProperty(this, 'scrollTop', {
      value: top,
      writable: true,
      configurable: true
    });
    this.dispatchEvent(new Event('scroll'));
  } as typeof Element.prototype.scrollTo;
  restoreScrollTo = () => {
    Element.prototype.scrollTo = originalScrollTo;
  };

  vi.stubGlobal('ResizeObserver', ControllableResizeObserver);
}

const makeItems = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `e-${index}`, label: `item ${index}` }));

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

/** 让虚拟器重新测量某一行（模拟浏览器展开后的 ResizeObserver 通知）。 */
async function remeasure(itemId: string, height: number) {
  rowHeights.set(itemId, height);
  const row = screen.getByText(`item ${itemId.slice(2)}`).closest('[data-index]');
  expect(row).not.toBeNull();
  await act(async () => {
    ControllableResizeObserver.deliver(row as Element);
  });
  await flush();
}

function rowOf(itemId: string): HTMLElement {
  const row = screen.getByText(`item ${itemId.slice(2)}`).closest('[data-index]');
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

function translateY(element: HTMLElement): number {
  const match = /translateY\((-?[\d.]+)px\)/.exec(element.style.transform);
  return match ? Number(match[1]) : 0;
}

function list(): HTMLElement {
  return screen.getByTestId('virtual-list');
}

/** 直接写 scrollTop 并派发 scroll：与既有固定行高用例同一手法。 */
function scrollTo(offset: number) {
  Object.defineProperty(list(), 'scrollTop', {
    value: offset,
    writable: true,
    configurable: true
  });
  fireEvent.scroll(list());
}

describe('VirtualList 动态行高（真实渲染 @tanstack/react-virtual）', () => {
  beforeEach(() => {
    installLayout(VIEWPORT_HEIGHT);
  });

  afterEach(() => {
    restoreRect?.();
    restoreScrollTo?.();
    restoreRect = null;
    restoreScrollTo = null;
    vi.unstubAllGlobals();
  });

  it('展开后行高真实增长：内容不截断、后续行整体下移且无定高/裁切', async () => {
    const items = makeItems(200);
    const expanded = new Set<string>();
    const renderRow = (item: { id: string; label: string }) => (
      <div data-row-key={item.id}>
        <span>{item.label}</span>
        {expanded.has(item.id) && (
          <p data-testid={`body-${item.id}`}>展开后的完整正文，不允许被裁切</p>
        )}
      </div>
    );
    const { rerender } = render(
      <VirtualList
        items={items}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        renderRow={renderRow}
      />
    );
    await flush();

    // 折叠态：第 3 行起点 = 3 × 56，行容器没有固定高度与 overflow 裁切。
    const before = rowOf('e-3');
    expect(translateY(before)).toBe(3 * ROW_HEIGHT);
    expect(before.style.height).toBe('');
    expect(before.style.overflow).toBe('');
    expect(translateY(rowOf('e-5'))).toBe(5 * ROW_HEIGHT);

    expanded.add('e-2');
    rerender(
      <VirtualList
        items={items}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        renderRow={renderRow}
      />
    );
    await remeasure('e-2', EXPANDED_HEIGHT);

    // 展开行的正文完整渲染，且第 3/5 行按真实高度整体下移、互不重叠。
    expect(screen.getByTestId('body-e-2')).toHaveTextContent('展开后的完整正文，不允许被裁切');
    expect(translateY(rowOf('e-2'))).toBe(2 * ROW_HEIGHT);
    expect(translateY(rowOf('e-3'))).toBe(2 * ROW_HEIGHT + EXPANDED_HEIGHT);
    expect(translateY(rowOf('e-5'))).toBe(2 * ROW_HEIGHT + EXPANDED_HEIGHT + 2 * ROW_HEIGHT);
    const row2 = rowOf('e-2');
    const row3 = rowOf('e-3');
    expect(translateY(row2) + EXPANDED_HEIGHT).toBeLessThanOrEqual(translateY(row3));

    // 动态模式不写死总高度：展开后只渲染窗口量级行，远小于数据总量。
    expect(Number(list().getAttribute('data-rendered'))).toBeLessThan(200);
  });

  it('千级数据连续快速滚动仍维持窗口量级，且滚动位置准确落位', async () => {
    const items = makeItems(1000);
    const expanded = new Set<string>();
    const renderRow = (item: { id: string; label: string }) => (
      <div data-row-key={item.id}>
        <span>{item.label}</span>
        {expanded.has(item.id) && <p data-testid={`body-${item.id}`}>展开正文</p>}
      </div>
    );
    const { rerender } = render(
      <VirtualList
        items={items}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        renderRow={renderRow}
      />
    );
    await flush();

    for (const offset of [8000, 24000, 12000]) {
      scrollTo(offset);
      await flush();
      const rendered = Number(list().getAttribute('data-rendered'));
      expect(rendered).toBeGreaterThan(0);
      // 视口 400 / 估计 56 ≈ 8 行 + 上下 overscan 4，远小于 1000。
      expect(rendered).toBeLessThanOrEqual(35);
      // 目标区间条目可见，且从未渲染的尾部条目不在 DOM 中。
      const expectedIndex = Math.floor(offset / ROW_HEIGHT);
      expect(screen.getByText(`item ${expectedIndex}`)).toBeInTheDocument();
      expect(screen.queryByText('item 999')).toBeNull();
    }

    // 深滚动位置下展开「视口上方但仍然挂载」的一行：锚定只做小幅补偿，绝不把视口拉回顶部，
    // 且下方条目的屏幕位置保持不动（无论补偿写在 scrollTop 还是内部的 hold 偏移上）。
    // 先向前滚动一步：虚拟器只在非回溯方向上做上方条目变高的补偿（避免上滚时连环跳动）。
    scrollTo(13000);
    await flush();
    const before = list().scrollTop;
    expect(before).toBe(13000);

    const rowsBefore = screen.getAllByRole('listitem');
    const anchorKey = rowsBefore[0]
      .querySelector('[data-row-key]')
      ?.getAttribute('data-row-key') as string;
    const bottomRowBefore = rowsBefore[rowsBefore.length - 1];
    const bottomKey = bottomRowBefore
      .querySelector('[data-row-key]')
      ?.getAttribute('data-row-key') as string;
    const bottomScreenBefore = translateY(bottomRowBefore) - list().scrollTop;

    expanded.add(anchorKey);
    rowHeights.set(anchorKey, EXPANDED_HEIGHT);
    rerender(
      <VirtualList
        items={items}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        renderRow={renderRow}
      />
    );
    const anchorRow = screen
      .getAllByRole('listitem')
      .find(row => row.querySelector('[data-row-key]')?.getAttribute('data-row-key') === anchorKey);
    expect(anchorRow).toBeTruthy();
    await act(async () => {
      ControllableResizeObserver.deliver(anchorRow as Element);
    });
    await flush();

    expect(list().scrollTop).toBeGreaterThan(0);
    const bottomRowAfter = screen
      .getAllByRole('listitem')
      .find(row => row.querySelector('[data-row-key]')?.getAttribute('data-row-key') === bottomKey);
    expect(bottomRowAfter).toBeTruthy();
    expect(
      Math.abs(translateY(bottomRowAfter as HTMLElement) - list().scrollTop - bottomScreenBefore)
    ).toBeLessThanOrEqual(1);
    expect(Number(list().getAttribute('data-rendered'))).toBeLessThanOrEqual(35);
  });

  it('getKey 身份稳定：筛选/重排后高度缓存跟随事件 ID，绝不串到下标本位', async () => {
    const items = makeItems(40);
    const expanded = new Set(['e-20']);
    const renderRow = (item: { id: string; label: string }) => (
      <div data-row-key={item.id}>
        <span>{item.label}</span>
        {expanded.has(item.id) && <p data-testid={`body-${item.id}`}>展开正文</p>}
      </div>
    );
    // 视口拉高到能容纳下标 20，便于直接断言位置（容器桩同步拉高）。
    containerHeight = 1200;
    const { rerender } = render(
      <VirtualList
        items={items}
        dynamic
        height={1200}
        overscan={4}
        getKey={item => item.id}
        renderRow={renderRow}
      />
    );
    await flush();
    await remeasure('e-20', EXPANDED_HEIGHT);

    // 原顺序：e-20 位于下标 20，其后的 e-21 起点 = 20×56 + 180。
    expect(translateY(rowOf('e-21'))).toBe(20 * ROW_HEIGHT + EXPANDED_HEIGHT);

    // 重排：e-20 移到下标 0。若缓存按下标存，下标 0 会退回 56；按 ID 存则保持 180。
    const reordered = [items[20], ...items.slice(0, 20), ...items.slice(21)];
    rerender(
      <VirtualList
        items={reordered}
        dynamic
        height={1200}
        overscan={4}
        getKey={item => item.id}
        renderRow={renderRow}
      />
    );
    await flush();

    expect(translateY(rowOf('e-20'))).toBe(0);
    // 紧随其后的 e-0 起点必须是 180：说明 180 跟着 e-20 走了，而不是留在下标 20。
    expect(translateY(rowOf('e-0'))).toBe(EXPANDED_HEIGHT);
    // 下标本位 20 现在是 e-19：起点 = 180 + 19×56，且没有继承 180 的高度。
    expect(translateY(rowOf('e-19'))).toBe(EXPANDED_HEIGHT + 19 * ROW_HEIGHT);
    expect(screen.getByTestId('body-e-20')).toBeInTheDocument();
  });

  it('列表缩容到越界偏移时钳制滚动位置，首条正常渲染不白屏', async () => {
    const items = makeItems(1000);
    const { rerender } = render(
      <VirtualList
        items={items}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        renderRow={item => <div data-row-key={item.id}>{item.label}</div>}
      />
    );
    await flush();
    scrollTo(20000);
    await flush();
    expect(Number(list().getAttribute('data-rendered'))).toBeGreaterThan(0);

    rerender(
      <VirtualList
        items={items.slice(0, 3)}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        renderRow={item => <div data-row-key={item.id}>{item.label}</div>}
      />
    );
    await flush();

    expect(list()).toHaveAttribute('data-total', '3');
    expect(screen.getByText('item 0')).toBeInTheDocument();
    expect(list().scrollTop).toBe(0);
  });

  it('scrollResetKey 变化时把滚动容器复位到顶部', async () => {
    const items = makeItems(500);
    const renderList = (scrollResetKey: string) => (
      <VirtualList
        items={items}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        scrollResetKey={scrollResetKey}
        renderRow={item => <div data-row-key={item.id}>{item.label}</div>}
      />
    );
    const { rerender } = render(renderList('run-a|all|'));
    await flush();
    scrollTo(6000);
    await flush();
    expect(list().scrollTop).toBe(6000);

    rerender(renderList('run-b|all|'));
    await flush();

    expect(list().scrollTop).toBe(0);
    expect(screen.getByText('item 0')).toBeInTheDocument();
  });

  it('经历空态卸载再恢复非空数据（scrollResetKey 不变）时自动复位到顶部，不沿用旧偏移', async () => {
    const items = makeItems(500);
    const renderList = (nextItems: { id: string; label: string }[]) => (
      <VirtualList
        items={nextItems}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        emptyState={<p>暂无记录</p>}
        renderRow={item => <div data-row-key={item.id}>{item.label}</div>}
      />
    );
    const { rerender } = render(renderList(items));
    await flush();
    scrollTo(6000);
    await flush();
    expect(list().scrollTop).toBe(6000);

    // 切到空态卸载滚动容器，再恢复非空列表。
    rerender(renderList([]));
    expect(screen.getByText('暂无记录')).toBeInTheDocument();

    rerender(renderList(items));
    await flush();
    expect(list().scrollTop).toBe(0);
    expect(screen.getByText('item 0')).toBeInTheDocument();
  });

  it('固定模式保持同一 items 与 getKey 引用仅变更 rowHeight 时，行位置与列表总高同步重算', () => {
    const items = makeItems(30);
    const getKey = (item: { id: string; label: string }) => item.id;
    const renderRow = (item: { id: string; label: string }) => (
      <div data-row-key={item.id}>{item.label}</div>
    );
    const handleRef = createRef<VirtualListHandle>();

    const { rerender } = render(
      <VirtualList
        ref={handleRef}
        items={items}
        rowHeight={40}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={getKey}
        renderRow={renderRow}
      />
    );

    const innerBefore = list().firstElementChild as HTMLElement;
    expect(handleRef.current?.getTotalSize()).toBe(30 * 40);
    expect(innerBefore.style.height).toBe(`${30 * 40}px`);
    const rowsBefore = screen.getAllByRole('listitem');
    expect(rowsBefore[0].style.height).toBe('40px');
    expect(translateY(rowsBefore[1])).toBe(40);

    // 仅改 rowHeight（同一 items 数组与 getKey 函数引用），同一次渲染内位置与总高必须同步更新。
    rerender(
      <VirtualList
        ref={handleRef}
        items={items}
        rowHeight={80}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={getKey}
        renderRow={renderRow}
      />
    );

    const innerAfter = list().firstElementChild as HTMLElement;
    expect(handleRef.current?.getTotalSize()).toBe(30 * 80);
    expect(innerAfter.style.height).toBe(`${30 * 80}px`);
    const rowsAfter = screen.getAllByRole('listitem');
    expect(rowsAfter[0].style.height).toBe('80px');
    expect(translateY(rowsAfter[1])).toBe(80);
    expect(translateY(rowsAfter[2])).toBe(160);
  });

  it('亚像素测量值（0 < height < 0.5）至少保留 1px 正高度，绝不向缓存写入 0', async () => {
    const items = makeItems(20);
    render(
      <VirtualList
        items={items}
        dynamic
        rowHeight={ROW_HEIGHT}
        height={VIEWPORT_HEIGHT}
        overscan={4}
        getKey={item => item.id}
        renderRow={item => (
          <div data-row-key={item.id}>
            <span>{item.label}</span>
          </div>
        )}
      />
    );
    await flush();

    // 0.3px 若直接 Math.round 会得到 0 写进缓存导致第 1 行与第 0 行重叠。
    await remeasure('e-0', 0.3);

    expect(translateY(rowOf('e-0'))).toBe(0);
    expect(translateY(rowOf('e-1'))).toBeGreaterThanOrEqual(1);
    expect(translateY(rowOf('e-1'))).toBe(1);
  });

  it('极端入参防御与 StrictMode 双调：0/负数/NaN 不产生 Infinity 视口或空列表', async () => {
    render(
      <StrictMode>
        <VirtualList
          items={makeItems(50)}
          dynamic
          rowHeight={0}
          height={0}
          overscan={-5}
          getKey={item => item.id}
          renderRow={item => <div data-row-key={item.id}>{item.label}</div>}
        />
      </StrictMode>
    );
    await flush();

    const rendered = Number(list().getAttribute('data-rendered'));
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThanOrEqual(50);
    expect(Number(list().getAttribute('data-viewport-rows'))).toBeGreaterThanOrEqual(1);
    expect(Number(list().getAttribute('data-viewport-rows'))).toBeLessThan(50);
    expect(screen.getByText('item 0')).toBeInTheDocument();
    // 默认兜底视口高度 360，容器内高度仍是有限值。
    expect(Number(list().getAttribute('data-total'))).toBe(50);
  });

  it('动态模式同样保留 role/aria 契约与空状态行为', async () => {
    const { rerender } = render(
      <VirtualList
        items={makeItems(30)}
        dynamic
        height={VIEWPORT_HEIGHT}
        ariaLabel="事件顺序"
        getKey={item => item.id}
        renderRow={item => <div data-row-key={item.id}>{item.label}</div>}
      />
    );
    await flush();
    expect(list()).toHaveAttribute('role', 'list');
    expect(list()).toHaveAttribute('aria-label', '事件顺序');
    const rows = screen.getAllByRole('listitem');
    expect(rows[0]).toHaveAttribute('aria-posinset', '1');
    expect(rows[0]).toHaveAttribute('aria-setsize', '30');

    rerender(
      <VirtualList
        items={[]}
        dynamic
        height={VIEWPORT_HEIGHT}
        emptyState={<p>空状态</p>}
        renderRow={(item: { id: string; label: string }) => (
          <div data-row-key={item.id}>{item.label}</div>
        )}
      />
    );
    expect(screen.getByText('空状态')).toBeInTheDocument();
    expect(screen.queryByTestId('virtual-list')).toBeNull();
  });
});
