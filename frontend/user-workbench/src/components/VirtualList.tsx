import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef
} from 'react';
import type { CSSProperties, ReactNode, Ref } from 'react';
import { Box } from '@mui/material';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Rect, Virtualizer } from '@tanstack/react-virtual';

/** 命令式句柄：供业务在「上一步 / 下一步 / 自动播放」时把目标行滚动进视口。 */
export interface VirtualListHandle {
  scrollToIndex: (
    index: number,
    options?: { align?: 'start' | 'center' | 'end' | 'auto'; behavior?: 'auto' | 'smooth' }
  ) => void;
  scrollToOffset: (offset: number, options?: { align?: 'start' | 'center' | 'end' }) => void;
  getScrollElement: () => HTMLDivElement | null;
  getTotalSize: () => number;
}

export interface VirtualListProps<T> {
  items?: T[];
  /** 固定行高模式下的行高；在 `dynamic=true` 时作为默认估计行高。 */
  rowHeight?: number;
  height?: number;
  overscan?: number;
  renderRow: (item: T, index: number) => ReactNode;
  getKey?: (item: T, index: number) => string | number;
  emptyState?: ReactNode;
  ariaLabel?: string;
  testId?: string;
  /** 启用动态行高测量（默认 false，保持既有固定行高行为完全不变）。 */
  dynamic?: boolean;
  estimateSize?: (index: number) => number;
  /** 变更时将滚动容器复位至顶部（切换运行 / 筛选条件时防止悬空在越界偏移处）。 */
  scrollResetKey?: string | number;
  ref?: Ref<VirtualListHandle>;
}

const DEFAULT_ROW_HEIGHT = 56;
const DEFAULT_HEIGHT = 360;
const DEFAULT_OVERSCAN = 6;
/** jsdom 不做布局：容器宽度测不出来时给一个稳定兜底，避免百分比宽度失效导致文本不折行。 */
const FALLBACK_VIEWPORT_WIDTH = 600;

/** 有限正数防御：`0` / 负数 / `NaN` / `Infinity` 一律回退默认值。 */
function positive(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** 正测量值取整且保证严格大于 0：防止 `0 < height < 0.5` 亚像素被 `Math.round` 舍入为 0 写入缓存。 */
function positiveMeasured(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.max(1, Math.round(parsed));
}

/**
 * 虚拟滚动列表（Step 2D，基于 `@tanstack/react-virtual`）。
 *
 * <p>两种模式共用同一套 DOM/ARIA 契约：
 * - `dynamic === false`（默认）：固定行高、`overflow: hidden`，行用 `translateY(start)` 精确定位，
 *   行为与旧自研实现完全一致；
 * - `dynamic === true`：行高由真实 DOM 测量，移除定高与裁切，允许正文自然折行与展开。
 *
 * <p>三个硬不变量：
 * ① `getItemKey` 严格绑定调用方 `getKey`，筛选/插入后尺寸缓存跟随真实 ID 而不是数组下标；
 * ② jsdom 等零像素环境不塌缩——容器测不到高度时回退调用方给定视口高，行测不到高度时回退估计值，
 *   绝不把 0 写进高度缓存；
 * ③ 只在「缩容」时钳制滚动位置，展开变高或正常滚动绝不把视口拉回顶部。
 */
export default function VirtualList<T>({
  items = [],
  rowHeight = DEFAULT_ROW_HEIGHT,
  height = DEFAULT_HEIGHT,
  overscan = DEFAULT_OVERSCAN,
  renderRow,
  getKey,
  emptyState = null,
  ariaLabel,
  testId = 'virtual-list',
  dynamic = false,
  estimateSize,
  scrollResetKey,
  ref
}: VirtualListProps<T>) {
  const scroller = useRef<HTMLDivElement | null>(null);

  const safeRowHeight = positive(rowHeight, DEFAULT_ROW_HEIGHT);
  const safeHeight = positive(height, DEFAULT_HEIGHT);
  const safeOverscan = Math.max(
    0,
    Math.trunc(Number.isFinite(Number(overscan)) ? Number(overscan) : DEFAULT_OVERSCAN)
  );
  const total = items?.length ?? 0;

  /** 固定行高的估计函数：依赖稳定，避免虚拟器每次渲染重建尺寸缓存。 */
  const estimateFixed = useCallback(() => safeRowHeight, [safeRowHeight]);

  /** 动态行高的估计函数：调用方给不出合法值时回退固定行高。 */
  const estimateDynamic = useCallback(
    (index: number) => positive(estimateSize?.(index), safeRowHeight),
    [estimateSize, safeRowHeight]
  );

  /**
   * 容器矩形观测：真实高度 > 0 时用真实值，否则回退调用方视口高。
   *
   * <p>`@tanstack/virtual-core` 的默认实现对 jsdom 的 `{width:0,height:0}` 零像素矩形
   * 会算出 0 行视口，导致整表不渲染；这里只在测量失败时兜底，浏览器行为不变。
   */
  const observeElementRect = useCallback(
    (instance: Virtualizer<HTMLDivElement, Element>, cb: (rect: Rect) => void) => {
      const element = instance.scrollElement;
      if (!element) return undefined;
      const measure = () => {
        const rect = element.getBoundingClientRect();
        cb({
          width: rect.width > 0 ? rect.width : FALLBACK_VIEWPORT_WIDTH,
          height: rect.height > 0 ? rect.height : safeHeight
        });
      };
      measure();
      const Observer = instance.targetWindow?.ResizeObserver;
      if (!Observer) return () => {};
      const observer = new Observer(measure);
      observer.observe(element);
      return () => observer.disconnect();
    },
    [safeHeight]
  );

  /**
   * 逐行真实测量：优先 ResizeObserverEntry.borderBoxSize（避免浏览器强制回流），
   * 其次 `getBoundingClientRect().height` 与 `offsetHeight`，
   * 均不可用或为 0（jsdom / 未布局）时回退估计值；任何正的亚像素测量值至少返回 1，绝不写入 0 高度。
   */
  const measureItem = useCallback(
    (
      element: Element,
      entry: ResizeObserverEntry | undefined,
      instance: Virtualizer<HTMLDivElement, Element>
    ) => {
      const boxSize = positiveMeasured(entry?.borderBoxSize?.[0]?.blockSize);
      if (boxSize !== null) return boxSize;
      const rect = element.getBoundingClientRect();
      const measured =
        positiveMeasured(rect.height) ?? positiveMeasured((element as HTMLElement).offsetHeight);
      if (measured !== null) return measured;
      const index = Number((element as HTMLElement).getAttribute('data-index'));
      return Number.isFinite(index) ? instance.options.estimateSize(index) : safeRowHeight;
    },
    [safeRowHeight]
  );

  /**
   * 项身份解析：严格跟随调用方 `getKey`；数组缩容瞬态取不到元素时退回下标，
   * 绝不对 `undefined` 调用 `getKey`。
   *
   * <p>固定模式下将 `safeRowHeight` 纳入依赖：当调用方保持同一 `items`/`getKey` 仅变更 `rowHeight` 时，
   * `getItemKey` 引用同步变化，使 `@tanstack/virtual-core` 的 `getMeasurementOptions` 在同一次渲染内
   * 重新计算所有行起点与总高度，避免行 CSS 高度与虚拟器缓存的偏移/总高脱节。
   * 动态模式下 `fixedRowHeightDep` 恒为 0，不影响已测量的动态高度缓存。
   */
  const fixedRowHeightDep = dynamic ? 0 : safeRowHeight;
  const itemKey = useMemo(() => {
    void fixedRowHeightDep;
    return (index: number) => {
      const item = items?.[index];
      return item !== undefined && getKey ? getKey(item, index) : index;
    };
  }, [fixedRowHeightDep, getKey, items]);

  const virtualizer = useVirtualizer<HTMLDivElement, Element>({
    count: total,
    getScrollElement: () => scroller.current,
    estimateSize: dynamic ? estimateDynamic : estimateFixed,
    overscan: safeOverscan,
    getItemKey: itemKey,
    initialRect: { width: FALLBACK_VIEWPORT_WIDTH, height: safeHeight },
    observeElementRect,
    // React 19 下避免在 useLayoutEffect/useEffect 生命周期内同步调用 flushSync 触发告警。
    useFlushSync: false,
    ...(dynamic ? { measureElement: measureItem } : {})
  });

  // 若同一实例从动态模式切回固定模式，清空残留的动态行高缓存，确保按固定 rowHeight 排列。
  const prevDynamicRef = useRef(dynamic);
  useLayoutEffect(() => {
    const wasDynamic = prevDynamicRef.current;
    prevDynamicRef.current = dynamic;
    if (wasDynamic && !dynamic) {
      virtualizer.measure();
    }
  }, [dynamic, virtualizer]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToIndex: (index, options) => virtualizer.scrollToIndex(index, options),
      scrollToOffset: (offset, options) => virtualizer.scrollToOffset(offset, options),
      getScrollElement: () => scroller.current,
      getTotalSize: () => virtualizer.getTotalSize()
    }),
    [virtualizer]
  );

  // 切换运行/筛选条件或经历空态卸载后重新有数据：回到顶部，避免残留旧列表越界偏移；
  // 首次挂载且 scrollResetKey 未变化时不发多余滚动命令。
  const prevScrollResetKeyRef = useRef(scrollResetKey);
  const pendingResetRef = useRef(false);
  useEffect(() => {
    const keyChanged = !Object.is(prevScrollResetKeyRef.current, scrollResetKey);
    prevScrollResetKeyRef.current = scrollResetKey;
    if (total === 0) {
      pendingResetRef.current = true;
      return;
    }
    if (!keyChanged && !pendingResetRef.current) return;
    const element = scroller.current;
    if (!element) {
      pendingResetRef.current = true;
      return;
    }
    pendingResetRef.current = false;
    element.scrollTop = 0;
    virtualizer.scrollToOffset(0);
  }, [scrollResetKey, total, virtualizer]);

  // 仅缩容时钳制：总高度变小且当前偏移越界时回落到合法最大偏移，绝不跳回顶部。
  const totalSize = virtualizer.getTotalSize();
  const previousTotalSize = useRef(totalSize);
  useEffect(() => {
    const previous = previousTotalSize.current;
    previousTotalSize.current = totalSize;
    if (totalSize >= previous) return;
    const element = scroller.current;
    if (!element) return;
    const maxOffset = Math.max(0, totalSize - safeHeight);
    if (element.scrollTop > maxOffset) {
      element.scrollTop = maxOffset;
      virtualizer.scrollToOffset(maxOffset);
    }
  }, [safeHeight, totalSize, virtualizer]);

  if (total === 0) return <>{emptyState}</>;

  const virtualItems = virtualizer.getVirtualItems();
  const estimatedRow = dynamic ? estimateDynamic(0) : safeRowHeight;
  const viewport = Math.max(1, Math.ceil(safeHeight / estimatedRow));

  /** 动态模式不写死高度、也不裁切；固定模式保留旧实现的定高与溢出裁剪。 */
  const rowSizing: CSSProperties = dynamic ? {} : { height: safeRowHeight, overflow: 'hidden' };

  return (
    <Box
      ref={scroller}
      role="list"
      aria-label={ariaLabel}
      data-testid={testId}
      data-total={total}
      data-rendered={virtualItems.length}
      data-viewport-rows={viewport}
      sx={{
        height: safeHeight,
        overflowY: 'auto',
        overflowX: 'hidden',
        position: 'relative',
        // 稳定滚动条宽度，避免出现/消失时行内容重新折行。
        scrollbarGutter: 'stable'
      }}
    >
      <Box style={{ height: totalSize, width: '100%', position: 'relative' }}>
        {virtualItems.map(virtualRow => (
          <Box
            key={virtualRow.key}
            role="listitem"
            aria-posinset={virtualRow.index + 1}
            aria-setsize={total}
            {...(dynamic
              ? { 'data-index': virtualRow.index, ref: virtualizer.measureElement }
              : {})}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${virtualRow.start}px)`,
              ...rowSizing
            }}
          >
            {renderRow(items[virtualRow.index], virtualRow.index)}
          </Box>
        ))}
      </Box>
    </Box>
  );
}
