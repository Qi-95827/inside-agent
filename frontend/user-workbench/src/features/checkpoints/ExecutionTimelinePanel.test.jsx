import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ExecutionTimelinePanel, {
  buildGanttOption,
  ganttItems,
  ganttLaneOrder,
  ganttOpenTarget,
  isInstantSpan,
  renderGanttItem,
  resolveGanttZoomRange,
  timelineWindow,
  zoomGanttRange
} from './ExecutionTimelinePanel';
import { runsApi } from '../../api/runs';
import { setModuleLocale } from '../../i18n';
import { getTimelinePalette } from '../../theme/palettes';
import {
  findDisallowedGraphicTypes,
  sanitizeChartOption
} from '../../components/charts/chartSafety';

/**
 * 甘特时间轴单测（V9 Phase 3B · 图种 3）。
 *
 * <p>覆盖边界：① 纯函数契约（窗口、泳道顺序、缩放区间、图元 builder）；② jsdom 内真实渲染的
 * DOM 契约（7 泳道、5 个汇总 Chip、空态、无时钟态、索引条选中态、键盘等价激活）；
 * ③ 恶意文本在 `renderItem` / Tooltip 两条受控输出上的实际安全表现。
 *
 * <p>明确标注：jsdom 不做 Canvas 布局，`WorkbenchChart` 的容器会照常渲染但不会初始化画布，
 * 因此本文件验证的是**契约与纯函数产物**，不冒充真实浏览器像素与缩放流畅性验收。
 */

const BASE = 1764147600000;

const timeline = {
  schemaVersion: 1,
  runId: 'run-1',
  summary: {
    status: 'COMPLETED',
    elapsedMs: 5400,
    rounds: 2,
    tools: 3,
    modelCalls: 2,
    toolCalls: 3,
    inputTokens: 120,
    outputTokens: 80,
    completedNodes: 2,
    totalNodes: 2
  },
  spans: [
    {
      id: 'node:n1',
      kind: 'NODE',
      nodeId: 'n1',
      nodeKey: 'analyze',
      label: '分析',
      status: 'COMPLETED',
      startMs: BASE,
      endMs: BASE + 2000
    },
    {
      id: 'attempt:a1',
      kind: 'ATTEMPT',
      nodeId: 'n1',
      nodeKey: 'analyze',
      label: '尝试 1',
      status: 'COMPLETED',
      startMs: BASE,
      endMs: BASE + 1800
    },
    {
      id: 'model:m1',
      kind: 'MODEL',
      nodeId: 'n1',
      nodeKey: 'analyze',
      label: 'deepseek-chat',
      status: 'COMPLETED',
      startMs: BASE + 200,
      endMs: BASE + 1200
    },
    {
      id: 'tool:t1',
      kind: 'TOOL',
      nodeId: 'n1',
      nodeKey: 'analyze',
      label: 'workspace_write',
      status: 'SUCCEEDED',
      startMs: BASE + 1300,
      endMs: BASE + 1500
    },
    {
      id: 'approval:a1',
      kind: 'APPROVAL',
      nodeId: 'n2',
      nodeKey: 'implement',
      label: 'workspace_write',
      status: 'APPROVED',
      startMs: BASE + 3000,
      endMs: BASE + 5000
    },
    {
      // 结束时刻与起点相同：只能画瞬时标记，绝不拉伸。
      id: 'compaction:c1',
      kind: 'COMPACTION',
      nodeId: null,
      nodeKey: null,
      label: '上下文压缩',
      status: 'COMPLETED',
      startMs: BASE + 2200,
      endMs: BASE + 2200
    },
    {
      // 运行级检查点：没有结束时刻，也没有节点，只聚焦展示详情。
      id: 'checkpoint:cp1',
      kind: 'CHECKPOINT',
      nodeId: null,
      nodeKey: null,
      label: '运行级检查点',
      status: 'COMPLETED',
      startMs: BASE + 5200,
      endMs: null
    }
  ],
  limitations: ['部分模型调用没有记录耗时，时间轴只显示其开始时刻。']
};

const PALETTE = getTimelinePalette('light');
const FIXTURE_WINDOW = timelineWindow(timeline.spans);

const renderPanel = props => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ExecutionTimelinePanel runId="run-1" {...props} />
    </QueryClientProvider>
  );
};

/**
 * `renderItem` 的最小 api 桩：只实现 builder 实际用到的 `value` / `coord` / `size`。
 *
 * <p>坐标换算保持与真实笛卡尔坐标系同构（时间线性映射到像素、泳道索引映射到行中心），
 * 因此断言到的几何量与浏览器里的相对关系一致，只是不做像素级布局。
 */
function makeApi(dataItem, window = FIXTURE_WINDOW) {
  const span = Math.max(1, window.to - window.from);
  return {
    value: dim => dataItem[dim],
    coord: ([value, lane]) => [((value - window.from) / span) * 600 + 100, 40 + Number(lane) * 34],
    size: () => [600, 34]
  };
}

/** 取出图元树里的全部文本槽（唯一可能承载动态文本的位置）。 */
function collectTexts(node, out = []) {
  if (Array.isArray(node)) {
    node.forEach(item => collectTexts(item, out));
    return out;
  }
  if (node === null || typeof node !== 'object') return out;
  if (typeof node.style?.text === 'string') out.push(node.style.text);
  if (node.children) collectTexts(node.children, out);
  return out;
}

describe('timelineWindow', () => {
  it('只按真实时间戳取窗口，缺时间的 Span 不参与拉伸', () => {
    const window = timelineWindow([
      { startMs: 100, endMs: 200 },
      { startMs: 300, endMs: null },
      { startMs: null, endMs: 900 }
    ]);
    expect(window).toEqual({ from: 100, to: 300 });
  });

  it('全部缺起点时返回 null，而不是编造一个窗口', () => {
    expect(timelineWindow([{ startMs: null }, { endMs: 900 }])).toBeNull();
    expect(timelineWindow([])).toBeNull();
  });

  it('所有 Span 都瞬时且同起点时给出 1ms 的最小非零窗口', () => {
    expect(
      timelineWindow([
        { startMs: 100, endMs: 100 },
        { startMs: 100, endMs: null }
      ])
    ).toEqual({
      from: 100,
      to: 101
    });
  });
});

describe('甘特纯函数 builder', () => {
  it('7 条泳道顺序固定，且只保留真实存在的泳道', () => {
    expect(ganttLaneOrder).toEqual([
      'NODE',
      'ATTEMPT',
      'MODEL',
      'TOOL',
      'APPROVAL',
      'COMPACTION',
      'CHECKPOINT'
    ]);

    const option = buildGanttOption(timeline.spans, PALETTE, FIXTURE_WINDOW, {
      labels: { NODE: '节点', TOOL: '工具调用' }
    });
    expect(option.yAxis.data).toHaveLength(7);
    expect(option.series).toHaveLength(1);
    expect(option.series[0].type).toBe('custom');
    expect(option.series[0].data).toHaveLength(7);

    // 只给两条真实泳道时，画布也只画这两条，绝不补空泳道。
    const filtered = buildGanttOption(timeline.spans, PALETTE, FIXTURE_WINDOW, {
      lanes: ['NODE', 'TOOL']
    });
    expect(filtered.yAxis.data).toHaveLength(2);
    expect(filtered.series[0].data).toHaveLength(2);
  });

  it('双 dataZoom（inside + slider）区间来自受控状态，不是写死百分比', () => {
    const option = buildGanttOption(timeline.spans, PALETTE, FIXTURE_WINDOW, {
      zoom: { startValue: BASE + 1000, endValue: BASE + 3000 }
    });
    const [inside, slider] = option.dataZoom;
    expect(inside.type).toBe('inside');
    expect(inside.zoomOnMouseWheel).toBe(true);
    expect(inside.moveOnMouseMove).toBe(true);
    expect(slider.type).toBe('slider');
    for (const zoom of [inside, slider]) {
      expect(zoom.startValue).toBe(BASE + 1000);
      expect(zoom.endValue).toBe(BASE + 3000);
    }

    // 缺省区间就是整窗，且不含任何百分比硬编码。
    const full = buildGanttOption(timeline.spans, PALETTE, FIXTURE_WINDOW);
    expect(full.dataZoom[0].startValue).toBe(FIXTURE_WINDOW.from);
    expect(full.dataZoom[0].endValue).toBe(FIXTURE_WINDOW.to);
    expect(full.dataZoom[0].start).toBeUndefined();
    expect(full.dataZoom[0].end).toBeUndefined();
  });

  it('瞬时 Span（endMs 缺失或等于 startMs）在 builder 里保留零长度并画出可见菱形', () => {
    const spans = [
      { id: 'a', kind: 'NODE', label: '缺结束', startMs: BASE, endMs: null },
      { id: 'b', kind: 'MODEL', label: '零长度', startMs: BASE + 1000, endMs: BASE + 1000 },
      // 结束早于起点属于脏数据：夹到起点，仍然只画瞬时标记。
      { id: 'c', kind: 'TOOL', label: '倒挂', startMs: BASE + 2000, endMs: BASE + 100 }
    ];
    expect(spans.map(isInstantSpan)).toEqual([true, true, true]);

    const option = buildGanttOption(spans, PALETTE, { from: BASE, to: BASE + 3000 });
    // 数据层：结束时刻绝不被猜测——瞬时 Span 的起止完全相同。
    for (const item of option.series[0].data) {
      expect(item[1]).toBe(item[0]);
    }

    for (let index = 0; index < spans.length; index += 1) {
      const tree = option.series[0].renderItem(
        { dataIndex: index },
        makeApi(option.series[0].data[index], { from: BASE, to: BASE + 3000 })
      );
      expect(findDisallowedGraphicTypes(tree)).toEqual([]);
      const polygon = tree.children.find(child => child.type === 'polygon');
      expect(polygon).toBeTruthy();
      const xs = polygon.shape.points.map(point => point[0]);
      const ys = polygon.shape.points.map(point => point[1]);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(8);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThanOrEqual(8);
      // 瞬时标记不得退化成零宽块。
      expect(tree.children.some(child => child.type === 'rect' && child.shape.width === 0)).toBe(
        false
      );
    }
  });

  it('有时长的 Span 画出真实宽度矩形，选中时叠加焦点描边与转义后的名称', () => {
    const option = buildGanttOption(timeline.spans, PALETTE, FIXTURE_WINDOW, {
      selectedId: 'node:n1'
    });
    const index = ganttItems(timeline.spans).findIndex(item => item.span.id === 'node:n1');
    const tree = option.series[0].renderItem(
      { dataIndex: index },
      makeApi(option.series[0].data[index])
    );
    expect(findDisallowedGraphicTypes(tree)).toEqual([]);
    const rect = tree.children.find(child => child.type === 'rect');
    expect(rect.shape.width).toBeGreaterThan(0);
    expect(rect.shape.height).toBeGreaterThan(0);
    // 选中态：焦点描边 + 名称文本槽（名称已转义，可安全进入富文本）。
    expect(tree.children.filter(child => child.type === 'text')).toHaveLength(1);
    expect(collectTexts(tree)).toEqual(['分析']);
  });

  it('缩放区间收敛在真实窗口内，放大/缩小/复位都以视口中心为锚', () => {
    const window = { from: 0, to: 1000 };
    expect(resolveGanttZoomRange(window, null)).toEqual({ startValue: 0, endValue: 1000 });
    expect(resolveGanttZoomRange(window, { startValue: -50, endValue: 5000 })).toEqual({
      startValue: 0,
      endValue: 1000
    });
    // 非法区间（起点不早于终点）回落到整窗，绝不产生负宽度。
    expect(resolveGanttZoomRange(window, { startValue: 800, endValue: 200 })).toEqual({
      startValue: 0,
      endValue: 1000
    });

    const zoomed = zoomGanttRange(window, null, 0.5);
    expect(zoomed).toEqual({ startValue: 250, endValue: 750 });
    // 再缩小不会越过真实窗口。
    expect(zoomGanttRange(window, zoomed, 10)).toEqual({ startValue: 0, endValue: 1000 });
    // 反复放大也不会塌成零宽。
    let current = null;
    for (let index = 0; index < 60; index += 1) current = zoomGanttRange(window, current, 0.6);
    expect(current.endValue - current.startValue).toBeGreaterThan(0);
  });

  it('只有真实 nodeId 才产生打开节点的目标', () => {
    expect(ganttOpenTarget({ nodeId: 'n1' })).toBe('n1');
    expect(ganttOpenTarget({ nodeId: null })).toBeNull();
    expect(ganttOpenTarget({ nodeId: '' })).toBeNull();
    expect(ganttOpenTarget({})).toBeNull();
    expect(ganttOpenTarget(null)).toBeNull();
  });

  it('renderGanttItem 对缺数据的下标返回 null，不抛错', () => {
    expect(
      renderGanttItem({ dataIndex: 99 }, makeApi([0, 0, 0]), { items: [], palette: PALETTE })
    ).toBeNull();
  });
});

describe('ExecutionTimelinePanel', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.spyOn(runsApi, 'timeline').mockResolvedValue(timeline);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('7 条泳道、5 个汇总 Chip 与限制说明都来自真实记录', async () => {
    renderPanel();
    // 先等画布容器（数据 + 图表懒加载都已完成），再断言泳道与汇总，避免并行跑全量时
    // 抢在懒加载 chunk 落地前读取。
    const frame = await screen.findByTestId('timeline-chart-frame');
    expect(await screen.findByTestId('execution-timeline')).toBeInTheDocument();

    for (const kind of ganttLaneOrder) {
      expect(await screen.findByTestId(`timeline-span-${kind}`)).toBeInTheDocument();
    }

    expect(await screen.findByText('2 个节点')).toBeInTheDocument();
    expect(screen.getByText('模型 2 次')).toBeInTheDocument();
    expect(screen.getByText('工具 3 次')).toBeInTheDocument();
    expect(screen.getByText('Token 入 120 / 出 80')).toBeInTheDocument();
    expect(screen.getByText('耗时 5400 ms')).toBeInTheDocument();
    expect(screen.getByText(/部分模型调用没有记录耗时/)).toBeInTheDocument();

    // 画布容器真实挂载（jsdom 不初始化 Canvas，但容器与无障碍名照常存在）。
    expect(frame).toHaveAttribute('data-lane-count', '7');
    expect(frame).toHaveAttribute('data-zoom-start', String(BASE));
    expect(frame).toHaveAttribute('data-zoom-end', String(BASE + 5200));
    expect(await screen.findByTestId('timeline-gantt')).toHaveAttribute('role', 'img');
  });

  it('没有记录时给出空状态而不是画一条时间轴', async () => {
    runsApi.timeline.mockResolvedValue({ ...timeline, spans: [], limitations: [] });
    renderPanel();
    await waitFor(() => expect(screen.getByTestId('timeline-empty')).toBeInTheDocument());
    expect(screen.queryByTestId('execution-timeline')).not.toBeInTheDocument();
  });

  it('没有任何时间戳时给出 noClock 提示，但计数与 Span 一条都不隐藏', async () => {
    runsApi.timeline.mockResolvedValue({
      ...timeline,
      spans: timeline.spans.map(span => ({ ...span, startMs: null, endMs: null }))
    });
    renderPanel();
    expect(await screen.findByTestId('timeline-no-clock')).toBeInTheDocument();
    expect(screen.queryByTestId('timeline-chart-frame')).not.toBeInTheDocument();
    expect(screen.getByText('2 个节点')).toBeInTheDocument();
    expect(screen.getByText('模型 2 次')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-span-NODE')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-span-CHECKPOINT')).toBeInTheDocument();
  });

  it('点击有 nodeId 的 Span 直接把该节点交给上层打开玻璃盒', async () => {
    const onOpenNode = vi.fn();
    renderPanel({ onOpenNode });
    const span = await screen.findByTestId('timeline-span-NODE');
    fireEvent.click(span);
    expect(onOpenNode).toHaveBeenCalledWith('n1');
    expect(screen.getByTestId('timeline-span-NODE')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('timeline-span-NODE')).toHaveAttribute('aria-pressed', 'true');
  });

  it('无 nodeId 的运行级 Span 只聚焦展示详情，绝不误调 onOpenNode', async () => {
    const onOpenNode = vi.fn();
    renderPanel({ onOpenNode });

    const checkpoint = await screen.findByTestId('timeline-span-CHECKPOINT');
    fireEvent.click(checkpoint);
    expect(onOpenNode).not.toHaveBeenCalled();
    expect(screen.getByTestId('timeline-span-CHECKPOINT')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('checkpoint:cp1');
    // 瞬时事件在详情里显示瞬时文案，而不是编造一个时长。
    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('瞬时事件');

    const compaction = screen.getByTestId('timeline-span-COMPACTION');
    fireEvent.click(compaction);
    expect(onOpenNode).not.toHaveBeenCalled();
    expect(screen.getByTestId('timeline-span-COMPACTION')).toHaveAttribute('aria-pressed', 'true');
    // 选中态互斥：上一次选中自动取消。
    expect(screen.getByTestId('timeline-span-CHECKPOINT')).toHaveAttribute('aria-pressed', 'false');
  });

  it('Enter 与 Space 激活索引条，与点击完全等价', async () => {
    const onOpenNode = vi.fn();
    renderPanel({ onOpenNode });

    const node = await screen.findByTestId('timeline-span-NODE');
    expect(node).toHaveAttribute('tabindex', '0');
    expect(node).toHaveAttribute('role', 'button');

    fireEvent.keyDown(node, { key: 'Enter' });
    expect(onOpenNode).toHaveBeenCalledWith('n1');
    expect(screen.getByTestId('timeline-span-NODE')).toHaveAttribute('data-selected', 'true');

    fireEvent.keyDown(screen.getByTestId('timeline-span-MODEL'), { key: ' ' });
    expect(onOpenNode).toHaveBeenCalledTimes(2);
    expect(onOpenNode).toHaveBeenLastCalledWith('n1');
    expect(screen.getByTestId('timeline-span-MODEL')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('timeline-span-NODE')).toHaveAttribute('aria-pressed', 'false');

    // 其它按键不得触发激活，避免误开节点。
    fireEvent.keyDown(screen.getByTestId('timeline-span-APPROVAL'), { key: 'a' });
    expect(onOpenNode).toHaveBeenCalledTimes(2);
  });

  it('放大 / 缩小 / 复位按钮驱动受控缩放区间', async () => {
    renderPanel();
    const frame = await screen.findByTestId('timeline-chart-frame');
    expect(frame).toHaveAttribute('data-zoom-start', String(BASE));
    expect(frame).toHaveAttribute('data-zoom-end', String(BASE + 5200));

    fireEvent.click(screen.getByTestId('timeline-zoom-in'));
    const zoomed = screen.getByTestId('timeline-chart-frame');
    const zoomStart = Number(zoomed.getAttribute('data-zoom-start'));
    const zoomEnd = Number(zoomed.getAttribute('data-zoom-end'));
    expect(zoomEnd - zoomStart).toBeLessThan(5200);
    expect(zoomStart).toBeGreaterThan(BASE);
    expect(zoomEnd).toBeLessThan(BASE + 5200);

    fireEvent.click(screen.getByTestId('timeline-zoom-out'));
    expect(Number(screen.getByTestId('timeline-chart-frame').getAttribute('data-zoom-start'))).toBe(
      BASE
    );

    fireEvent.click(screen.getByTestId('timeline-zoom-in'));
    fireEvent.click(screen.getByTestId('timeline-zoom-in'));
    fireEvent.click(screen.getByTestId('timeline-zoom-reset'));
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute(
      'data-zoom-start',
      String(BASE)
    );
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute(
      'data-zoom-end',
      String(BASE + 5200)
    );

    // 三个按钮都是真实可聚焦的原生按钮（键盘 Enter/Space 天然可用）。
    for (const testId of ['timeline-zoom-in', 'timeline-zoom-out', 'timeline-zoom-reset']) {
      const button = screen.getByTestId(testId);
      expect(button.tagName).toBe('BUTTON');
      expect(button).not.toBeDisabled();
      expect(button).toHaveAttribute('aria-label');
    }
  });

  it('缩放后选中 Span 仍保留缩放区间；切换 runId 时重置选中、泳道筛选与缩放', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ExecutionTimelinePanel runId="run-1" />
      </QueryClientProvider>
    );
    await screen.findByTestId('timeline-chart-frame');

    fireEvent.click(screen.getByTestId('timeline-zoom-in'));
    const zoomedStart = screen.getByTestId('timeline-chart-frame').getAttribute('data-zoom-start');
    const zoomedEnd = screen.getByTestId('timeline-chart-frame').getAttribute('data-zoom-end');

    // 点击 Span 后缩放区间不被重置。
    fireEvent.click(screen.getByTestId('timeline-span-NODE'));
    expect(screen.getByTestId('timeline-span-NODE')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute(
      'data-zoom-start',
      zoomedStart
    );
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute('data-zoom-end', zoomedEnd);

    // 切换 runId 后复位缩放、选中态与泳道筛选。
    fireEvent.click(screen.getByTestId('timeline-lane-filter-TOOL'));
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute('data-lane-count', '1');

    rerender(
      <QueryClientProvider client={client}>
        <ExecutionTimelinePanel runId="run-2" />
      </QueryClientProvider>
    );
    await waitFor(() => {
      const frame = screen.getByTestId('timeline-chart-frame');
      expect(frame).toHaveAttribute('data-lane-count', '7');
      expect(frame).toHaveAttribute('data-zoom-start', String(BASE));
      expect(frame).toHaveAttribute('data-zoom-end', String(BASE + 5200));
    });
    expect(screen.queryByTestId('timeline-selected')).not.toBeInTheDocument();
  });

  it('索引条可按泳道筛选，并同步画布泳道数', async () => {
    renderPanel();
    await screen.findByTestId('timeline-chart-frame');
    expect(screen.getByTestId('timeline-span-NODE')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('timeline-lane-filter-TOOL'));
    await waitFor(() => expect(screen.queryByTestId('timeline-span-NODE')).not.toBeInTheDocument());
    expect(screen.getByTestId('timeline-span-TOOL')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute('data-lane-count', '1');
    expect(screen.getByTestId('timeline-span-index')).toHaveAttribute('data-total', '1');

    fireEvent.click(screen.getByTestId('timeline-lane-filter-all'));
    await waitFor(() => expect(screen.getByTestId('timeline-span-NODE')).toBeInTheDocument());
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute('data-lane-count', '7');
  });

  it('Span 超过 80 条时索引条走虚拟列表，DOM 保持轻量', async () => {
    const many = Array.from({ length: 120 }, (_, index) => ({
      id: `tool:bulk-${index}`,
      kind: 'TOOL',
      nodeId: index % 2 ? 'n1' : null,
      nodeKey: 'analyze',
      label: `工具 ${index}`,
      status: 'SUCCEEDED',
      startMs: BASE + index * 10,
      endMs: BASE + index * 10 + 5
    }));
    runsApi.timeline.mockResolvedValue({ ...timeline, spans: many });

    renderPanel();
    const list = await screen.findByTestId('timeline-span-index');
    expect(list).toHaveAttribute('data-total', '120');
    const rendered = screen
      .queryAllByTestId(/^timeline-span-/)
      .filter(element => element.getAttribute('data-span-id'));
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(120);
    // 虚拟化后每一行仍然保留完整契约。
    expect(rendered[0]).toHaveAttribute('role', 'button');
    expect(rendered[0]).toHaveAttribute('tabindex', '0');
    expect(rendered[0]).toHaveAttribute('data-testid', 'timeline-span-TOOL');

    // 虚拟列表里的行同样可激活；选中后同步高亮并把该行滚进视口（ref 句柄路径）。
    fireEvent.click(rendered[0]);
    expect(rendered[0]).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('tool:bulk-0');
  });
});

describe('恶意文本只进入受控文本槽', () => {
  const EVIL_LABELS = [
    '{evil|injected}',
    '<img src=x onerror=alert(1)>',
    'https://evil.example/p.png'
  ];
  const evilSpans = EVIL_LABELS.map((label, index) => ({
    id: `evil:${index}`,
    kind: 'TOOL',
    nodeId: null,
    nodeKey: null,
    label,
    status: 'FAILED',
    startMs: BASE + index * 100,
    endMs: BASE + index * 100 + 50
  }));

  it('renderItem 图元树只含白名单图元，绝无 image，文本槽已转义且保留字面 URL', () => {
    evilSpans.forEach((span, index) => {
      const option = buildGanttOption(evilSpans, PALETTE, FIXTURE_WINDOW, {
        selectedId: span.id,
        // 泳道文案同样视为不可信输入。
        labels: { TOOL: '{lane|injected}' }
      });

      // 图元白名单：rect / polygon / line / text / group，绝无 image。
      const tree = option.series[0].renderItem(
        { dataIndex: index },
        makeApi(option.series[0].data[index])
      );
      expect(findDisallowedGraphicTypes(tree)).toEqual([]);
      expect(JSON.stringify(tree)).not.toMatch(/"type":"image"/);
      expect(JSON.stringify(tree)).not.toMatch(/image:\/\//);

      const texts = collectTexts(tree);
      expect(texts.length).toBeGreaterThan(0);
      // 图元树的 JSON 里 `{` / `}` 只可能来自 JSON 语法本身；真正要守住的是「内容槽」：
      // 文本槽不得出现任何未转义的富文本控制符，原始注入串也必须整体消失。
      expect(texts.join('\n')).not.toMatch(/[{}]/);
      expect(JSON.stringify(texts)).not.toMatch(/[{}]/);
      expect(JSON.stringify(tree)).not.toContain('{evil|injected}');
      // 纯文本槽如实保留字面 URL 与尖括号文本：它们是内容，不是注入。
      if (span.label.includes('evil.example')) {
        expect(texts.join('\n')).toContain('evil.example');
      }
      if (span.label.startsWith('<img')) {
        expect(texts.join('\n')).toContain('<img src=x onerror=alert(1)>');
      }

      // Tooltip 同样是受控 richText：无 HTML 拼接、无未转义控制符、字面 URL 保留。
      expect(option.tooltip.renderMode).toBe('richText');
      expect(typeof option.tooltip.formatter).toBe('function');
      const tooltip = option.tooltip.formatter({ dataIndex: index });
      expect(typeof tooltip).toBe('string');
      expect(tooltip).not.toMatch(/[{}]/);
      expect(tooltip).not.toContain('{evil|injected}');
      if (span.label.includes('evil.example')) expect(tooltip).toContain('evil.example');

      // 泳道标签同样转义后再进坐标轴。
      expect(option.yAxis.data.join('\n')).not.toMatch(/[{}]/);
    });
  });

  it('恶意文本在真实渲染的索引条里按字面显示，不产生任何图片元素', async () => {
    setModuleLocale('zh-CN');
    vi.spyOn(runsApi, 'timeline').mockResolvedValue({ ...timeline, spans: evilSpans });
    const { container } = renderPanel();

    const rows = await screen.findAllByTestId('timeline-span-TOOL');
    expect(rows).toHaveLength(3);
    // 恶意文本在 DOM 里只是文本：React 转义，浏览器不会解析成标签或资源引用。
    expect(rows[0]).toHaveTextContent('{evil|injected}');
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.innerHTML).not.toMatch(/src=["']https:\/\/evil\.example/);
  });

  it('经 sanitizeChartOption 兜底后仍保留受控 builder，且静态配置零外域资源引用', () => {
    const option = sanitizeChartOption(
      buildGanttOption(evilSpans, PALETTE, FIXTURE_WINDOW, {
        selectedId: evilSpans[2].id,
        labels: { TOOL: '{lane|injected}' },
        tooltipBg: PALETTE.axis,
        tooltipFg: PALETTE.label
      })
    );

    // richText 兜底 + 函数 formatter / renderItem 均未被清洗掉（只有字符串 formatter 会被丢弃）。
    expect(option.tooltip.renderMode).toBe('richText');
    expect(option.tooltip.extraCssText).toBeUndefined();
    expect(typeof option.tooltip.formatter).toBe('function');
    expect(typeof option.series[0].renderItem).toBe('function');

    // 静态配置里不存在任何外域 / data: / image:// 资源引用（函数会被 JSON.stringify 忽略）。
    const serialized = JSON.stringify(option);
    expect(serialized).not.toMatch(/https?:\/\//);
    expect(serialized).not.toMatch(/image:\/\//);
    expect(serialized).not.toMatch(/"data:/);
  });
});
