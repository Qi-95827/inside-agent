import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  IconButton,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import ZoomInRounded from '@mui/icons-material/ZoomInRounded';
import ZoomOutRounded from '@mui/icons-material/ZoomOutRounded';
import RestartAltRounded from '@mui/icons-material/RestartAltRounded';
import BiotechOutlined from '@mui/icons-material/BiotechOutlined';
import { useQuery } from '@tanstack/react-query';
import { runsApi } from '../../api/runs';
import { translate } from '../../i18n';
import { useI18n } from '../../i18n/I18nProvider';
import WorkbenchChart from '../../components/WorkbenchChart';
import VirtualList from '../../components/VirtualList';
import { escapeEchartsRichText } from '../../components/charts/chartSafety';
import { getChartPalette, getTimelinePalette } from '../../theme/palettes';
import { useThemeMode } from '../../theme/ThemeModeProvider';

/**
 * 可缩放甘特时间轴（V9 Phase 3B · 图种 3）。
 *
 * <p>三条硬边界：
 * ① **数据保真**：只画后端真实返回的 Span。缺 `startMs` 的 Span 不参与窗口拉伸、不落在画布上
 *    （但仍保留在下方索引条里，数据一条都不隐藏）；`endMs` 缺失或等于 `startMs` 时只画菱形瞬时标记，
 *    绝不按相邻记录猜一个结束时刻。
 * ② **图元安全**：Canvas 图元只由本文件的受控 builder（`buildGanttOption` / `renderGanttItem`）
 *    产出，类型仅限 `rect / polygon / line / text / group`，绝不生成 `image`；所有动态文本先经
 *    `escapeEchartsRichText` 清洗，纯文本槽里允许如实显示字面 URL 与尖括号文本。
 * ③ **等价键盘入口**：Canvas 无法按 Tab 遍历单个 Span，因此下方索引条保留
 *    `role="button"` / `tabIndex={0}` / `Enter`、`Space` 激活与 `data-testid`/`data-span-id` 契约，
 *    并与画布选中态双向同步；Span 很多时用 `VirtualList` 保持 DOM 轻量。
 *
 * <p>存量契约（不可破坏）：`timelineWindow(spans)` 纯函数语义、默认导出组件、`execution-timeline` /
 * `timeline-empty` / `timeline-span-${kind}` / `data-span-id`、顶部 5 个汇总 Chip、
 * `window == null` 时的 `timeline.noClock` 与 `timeline.data.limitations` 诚实说明、
 * 7 条泳道仅展示含真实 Span 的泳道。
 */

/** 7 条泳道的固定顺序：与后端 Span kind 一一对应，顺序即画布自上而下的行序。 */
export const ganttLaneOrder = Object.freeze([
  'NODE',
  'ATTEMPT',
  'MODEL',
  'TOOL',
  'APPROVAL',
  'COMPACTION',
  'CHECKPOINT'
]);

/** 泳道 → i18n 键。 */
const LANE_LABEL_KEYS = Object.freeze({
  NODE: 'timeline.lane.node',
  ATTEMPT: 'timeline.lane.attempt',
  MODEL: 'timeline.lane.model',
  TOOL: 'timeline.lane.tool',
  APPROVAL: 'timeline.lane.approval',
  COMPACTION: 'timeline.lane.compaction',
  CHECKPOINT: 'timeline.lane.checkpoint'
});

/** 状态 → DOM 文本色（画布色值一律走 `getTimelinePalette`，这里只用于索引条文字）。 */
const STATUS_TONE = {
  RUNNING: 'var(--wb-teal-fg)',
  PENDING: 'var(--wb-text-disabled)',
  PAUSED: 'var(--wb-warning-soft)',
  COMPLETED: 'var(--wb-success-fg)',
  SUCCEEDED: 'var(--wb-success-fg)',
  APPROVED: 'var(--wb-success-fg)',
  FAILED: 'var(--wb-error-fg)',
  CANCELLED: 'var(--wb-text-disabled)',
  LIMITED: 'var(--wb-warning-deep)',
  BLOCKED: 'var(--wb-error-fg)',
  INTERRUPTED: 'var(--wb-warning-deep)'
};

/** 索引条「全部泳道」选项值。 */
const ALL_LANES = 'ALL';

/** 索引条行高、虚拟化阈值与最大可视高度。 */
const INDEX_ROW_HEIGHT = 34;
const INDEX_VIRTUALIZE_THRESHOLD = 80;
const INDEX_MAX_HEIGHT = 320;

/** 画布几何：单条泳道高度、条高、瞬时菱形半径、最小可见宽度与图表上下留白。 */
const LANE_BAND_HEIGHT = 34;
const BAR_HEIGHT = 12;
const INSTANT_HALF_SIZE = 5;
const MIN_BAR_WIDTH = 1.5;
const CHART_PADDING = 92;
const MIN_CHART_HEIGHT = 140;

/** 缩放单步倍率与最小可见时间跨度（毫秒）。 */
const ZOOM_FACTOR_IN = 0.6;
const ZOOM_FACTOR_OUT = 1 / ZOOM_FACTOR_IN;
const MIN_ZOOM_SPAN_MS = 1;

/** 时间轴窗口：只按真实记录的起止时间算，缺起点的 Span 无法定位，也不参与拉伸。 */
export function timelineWindow(spans) {
  const positioned = spans.filter(span => Number.isFinite(span.startMs));
  if (!positioned.length) return null;
  const from = Math.min(...positioned.map(span => span.startMs));
  const to = Math.max(
    ...positioned.map(span => (Number.isFinite(span.endMs) ? span.endMs : span.startMs))
  );
  return { from, to: to === from ? from + 1 : to };
}

/** Span 的真实起点；缺起点返回 `null`（既不参与窗口拉伸，也不落在画布上）。 */
function spanStart(span) {
  return Number.isFinite(span?.startMs) ? span.startMs : null;
}

/** Span 的真实终点：缺失或早于起点时回落到起点，绝不猜测结束时间。 */
function spanEnd(span, start) {
  return Number.isFinite(span?.endMs) ? Math.max(span.endMs, start) : start;
}

/** 瞬时 Span：没有可用的结束时刻（缺失或与起点相同）。 */
export function isInstantSpan(span) {
  const start = spanStart(span);
  if (start == null) return false;
  return spanEnd(span, start) <= start;
}

/** 展示用名称：优先真实 label，其次 kind，绝不留空。 */
function spanText(span) {
  const label = span?.label;
  return typeof label === 'string' && label.length ? label : String(span?.kind ?? '');
}

/** 时长文案：缺时间戳 → `—`；瞬时 → 瞬时文案；否则真实毫秒数。 */
function spanDurationText(span, instantLabel) {
  const start = spanStart(span);
  if (start == null) return '—';
  const end = spanEnd(span, start);
  return end <= start ? instantLabel : `${Math.round(end - start)} ms`;
}

/**
 * 画布点击 / 键盘激活后应打开的节点。
 *
 * <p>只有真实 `nodeId` 才交给上层；运行级检查点、上下文压缩等没有节点的 Span 一律返回 `null`，
 * 只做聚焦与详情展示，绝不误调 `onOpenNode`。
 */
export function ganttOpenTarget(span) {
  const nodeId = span?.nodeId;
  return typeof nodeId === 'string' && nodeId.length ? nodeId : null;
}

/**
 * 画布上真实落位的 Span 列表（按泳道过滤、按输入顺序），下标与 series data 严格一一对应。
 *
 * <p>缺 `startMs` 的 Span 无法定位，直接不进入画布；它们仍保留在下方索引条中。
 */
export function ganttItems(spans, lanes = ganttLaneOrder) {
  const laneSet = new Set(Array.isArray(lanes) ? lanes : ganttLaneOrder);
  const items = [];
  for (const span of Array.isArray(spans) ? spans : []) {
    const start = spanStart(span);
    if (start == null || !laneSet.has(span.kind)) continue;
    const end = spanEnd(span, start);
    items.push({ span, start, end, instant: end <= start });
  }
  return items;
}

/** 受控缩放区间：缺省为整窗；越界或非法值一律收敛回真实窗口。 */
export function resolveGanttZoomRange(window, zoom) {
  const from = Number.isFinite(window?.from) ? window.from : 0;
  const to = Number.isFinite(window?.to) ? window.to : from + 1;
  const startValue = Number.isFinite(zoom?.startValue) ? Math.max(from, zoom.startValue) : from;
  const endValue = Number.isFinite(zoom?.endValue) ? Math.min(to, zoom.endValue) : to;
  if (!(startValue < endValue)) return { startValue: from, endValue: to };
  return { startValue, endValue };
}

/** 以当前视口中心为锚缩放：`factor < 1` 放大、`> 1` 缩小，结果始终夹在真实窗口内。 */
export function zoomGanttRange(window, zoom, factor) {
  const full = resolveGanttZoomRange(window, null);
  const current = resolveGanttZoomRange(window, zoom);
  const fullSpan = Math.max(MIN_ZOOM_SPAN_MS, full.endValue - full.startValue);
  const currentSpan = Math.max(MIN_ZOOM_SPAN_MS, current.endValue - current.startValue);
  const nextSpan = Math.min(fullSpan, Math.max(MIN_ZOOM_SPAN_MS, currentSpan * factor));
  const center = (current.startValue + current.endValue) / 2;
  let startValue = center - nextSpan / 2;
  let endValue = center + nextSpan / 2;
  if (startValue < full.startValue) {
    startValue = full.startValue;
    endValue = startValue + nextSpan;
  }
  if (endValue > full.endValue) {
    endValue = full.endValue;
    startValue = endValue - nextSpan;
  }
  return { startValue, endValue };
}

/**
 * 受控 `renderItem`：甘特图**唯一**的图元来源。
 *
 * <p>产出严格限制在 `rect / polygon / line / text / group` 白名单内，绝不生成 `image`；
 * 唯一的动态文本槽（选中 Span 的名称）先经 `escapeEchartsRichText` 清洗。
 * 其余不可信数据只进入数值坐标与颜色，不进入任何富文本或资源加载位置。
 */
export function renderGanttItem(params, api, context = {}) {
  const entry = context.items?.[params?.dataIndex];
  const palette = context.palette;
  if (!entry || !palette || typeof api?.coord !== 'function') return null;

  const laneIndex = typeof api.value === 'function' ? api.value(2) : 0;
  const startPoint = api.coord([entry.start, laneIndex]);
  const endPoint = api.coord([entry.end, laneIndex]);
  const band = typeof api.size === 'function' ? api.size([0, 1]) : null;
  const bandHeight = Array.isArray(band) ? Math.abs(band[1]) : 0;
  const barHeight = Math.max(6, Math.min(BAR_HEIGHT, bandHeight * 0.44 || BAR_HEIGHT));
  const centerY = startPoint[1];
  const selected = context.selectedId != null && context.selectedId === entry.span.id;
  const laneColor = palette.lanes?.[entry.span.kind] ?? palette.axis;

  const children = [];
  let markLeft;
  let markWidth;
  let markTop;
  let markHeight;

  if (entry.instant) {
    // 瞬时事件：只画菱形标记，绝不按相邻记录猜一个结束时刻。
    const half = Math.max(INSTANT_HALF_SIZE, barHeight / 2);
    markLeft = startPoint[0] - half;
    markWidth = half * 2;
    markTop = centerY - half;
    markHeight = half * 2;
    children.push({
      type: 'polygon',
      shape: {
        points: [
          [startPoint[0], centerY - half],
          [startPoint[0] + half, centerY],
          [startPoint[0], centerY + half],
          [startPoint[0] - half, centerY]
        ]
      },
      style: { fill: palette.instant, stroke: palette.instant, lineWidth: 1 },
      z2: 2
    });
  } else {
    markLeft = Math.min(startPoint[0], endPoint[0]);
    markWidth = Math.max(Math.abs(endPoint[0] - startPoint[0]), MIN_BAR_WIDTH);
    markTop = centerY - barHeight / 2;
    markHeight = barHeight;
    children.push({
      type: 'rect',
      shape: {
        x: markLeft,
        y: markTop,
        width: markWidth,
        height: markHeight,
        r: Math.min(3, barHeight / 2)
      },
      style: { fill: laneColor },
      z2: 1
    });
  }

  if (selected) {
    // 选中态：外圈焦点描边 + 右侧名称（唯一的动态文本槽，必须转义）。
    children.push({
      type: 'rect',
      shape: {
        x: markLeft - 2,
        y: markTop - 2,
        width: markWidth + 4,
        height: markHeight + 4,
        r: 4
      },
      style: { fill: 'none', stroke: palette.focus, lineWidth: 2 },
      z2: 3,
      silent: true
    });
    children.push({
      type: 'text',
      style: {
        x: markLeft + markWidth + 6,
        y: centerY,
        text: escapeEchartsRichText(spanText(entry.span)),
        fill: palette.label,
        fontSize: 11,
        align: 'left',
        verticalAlign: 'middle'
      },
      z2: 4,
      silent: true
    });
  }

  return { type: 'group', children };
}

/**
 * 受控 richText Tooltip：所有动态字段先转义，绝不拼接 HTML 字符串。
 *
 * <p>返回纯文本（`renderMode: 'richText'`），字面 URL 与尖括号文本如实保留，但 `{` / `}` 与
 * 控制字符一律清洗，阻断 `{img|}` 之类的富文本样式伪造。
 */
function ganttTooltipFormatter(context) {
  return params => {
    const entry = context.items?.[params?.dataIndex];
    if (!entry) return '';
    const label = escapeEchartsRichText(spanText(entry.span));
    const kind = escapeEchartsRichText(entry.span.kind);
    const status = escapeEchartsRichText(entry.span.status ?? '—');
    const duration = entry.instant
      ? escapeEchartsRichText(context.instantLabel ?? '')
      : `${Math.max(0, Math.round(entry.end - entry.start))} ms`;
    return [label, `${kind} · ${status}`, duration].join('\n');
  };
}

/** 画布内泳道标签（i18n 文案同样过一遍转义，保持「所有动态文本同一条防线」）。 */
function ganttLaneLabels(lanes, labels) {
  return lanes.map(kind => escapeEchartsRichText(labels?.[kind] ?? kind));
}

/** `dataZoom` 样式：全部取自 3A 解析后的真实色值，Canvas 里不出现 `var(--wb-*)`。 */
function ganttDataZoomStyle(palette) {
  return {
    backgroundColor: 'transparent',
    borderColor: palette.grid,
    fillerColor: palette.grid,
    handleStyle: { color: palette.axis, borderColor: palette.axis },
    moveHandleStyle: { color: palette.axis },
    dataBackground: {
      lineStyle: { color: palette.grid },
      areaStyle: { color: palette.grid }
    },
    selectedDataBackground: {
      lineStyle: { color: palette.axis },
      areaStyle: { color: palette.grid }
    },
    textStyle: { color: palette.axis, fontSize: 10 }
  };
}

/**
 * 纯函数 option builder（供组件与单测直接调用）。
 *
 * <p>`options` 全部为可选受控输入：`labels`（泳道文案）、`selectedId`（选中 Span）、
 * `lanes`（泳道筛选）、`zoom`（受控缩放区间）、`instantLabel`、`tooltipBg` / `tooltipFg`（主题色）。
 * 未提供时退化为「全部泳道 + 整窗 + 无选中」，绝不依赖任何外部可变状态。
 */
export function buildGanttOption(spans, palette, window, options = {}) {
  const safePalette = palette ?? {};
  const list = Array.isArray(spans) ? spans : [];
  if (window == null || !Number.isFinite(window.from) || !Number.isFinite(window.to)) {
    return {
      animation: false,
      backgroundColor: 'transparent',
      series: [],
      xAxis: { type: 'time', min: 0, max: 1 },
      yAxis: { type: 'category', data: [] },
      dataZoom: []
    };
  }

  const laneFilter = Array.isArray(options.lanes) && options.lanes.length ? options.lanes : null;
  const lanes = ganttLaneOrder.filter(
    kind =>
      (!laneFilter || laneFilter.includes(kind)) &&
      list.some(span => span?.kind === kind && Number.isFinite(span.startMs))
  );
  const items = ganttItems(list, lanes);
  const laneIndexByKind = new Map(lanes.map((kind, index) => [kind, index]));
  const range = resolveGanttZoomRange(window, options.zoom);
  const context = {
    items,
    palette: safePalette,
    selectedId: options.selectedId ?? null,
    instantLabel: options.instantLabel ?? ''
  };

  return {
    // 自定义图元不做入场/缩放过渡：缩放由 dataZoom 的几何重排承担，动画反而造成抖动。
    animation: false,
    backgroundColor: 'transparent',
    grid: { left: 104, right: 20, top: 16, bottom: 64, containLabel: false },
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      confine: true,
      backgroundColor: options.tooltipBg,
      borderWidth: 0,
      padding: [6, 8],
      textStyle: { color: options.tooltipFg, fontSize: 12 },
      formatter: ganttTooltipFormatter(context)
    },
    xAxis: {
      type: 'time',
      min: window.from,
      max: window.to,
      axisLine: { lineStyle: { color: safePalette.axis } },
      axisTick: { show: false },
      axisLabel: { color: safePalette.axis, fontSize: 10, hideOverlap: true },
      splitLine: { show: true, lineStyle: { color: safePalette.grid } }
    },
    yAxis: {
      type: 'category',
      data: ganttLaneLabels(lanes, options.labels),
      inverse: true,
      axisLine: { show: true, lineStyle: { color: safePalette.grid } },
      axisTick: { show: false },
      axisLabel: { color: safePalette.axis, fontSize: 11, width: 96, overflow: 'truncate' },
      splitLine: { show: false }
    },
    dataZoom: [
      {
        // 滚轮 / 触控板缩放 + 拖拽平移；区间由受控状态给出，不写死百分比。
        type: 'inside',
        xAxisIndex: 0,
        filterMode: 'weakFilter',
        startValue: range.startValue,
        endValue: range.endValue,
        zoomOnMouseWheel: true,
        moveOnMouseMove: true,
        moveOnMouseWheel: false,
        throttle: 40
      },
      {
        // 底部缩略条：可拖拽两端与整体窗口。
        type: 'slider',
        xAxisIndex: 0,
        filterMode: 'weakFilter',
        startValue: range.startValue,
        endValue: range.endValue,
        height: 14,
        bottom: 6,
        ...ganttDataZoomStyle(safePalette)
      }
    ],
    series: [
      {
        type: 'custom',
        name: 'gantt-spans',
        renderItem: (params, api) => renderGanttItem(params, api, context),
        encode: { x: [0, 1], y: 2 },
        data: items.map(entry => [entry.start, entry.end, laneIndexByKind.get(entry.span.kind)]),
        clip: true,
        z: 2,
        animation: false
      }
    ]
  };
}

/** 单行索引条：保留 `role="button"` / `tabIndex` / `Enter`、`Space` 与既有 testid 契约。 */
function SpanIndexRow({ span, selected, focused, instant, palette, instantLabel, onActivate }) {
  const laneColor = palette.lanes?.[span.kind] ?? palette.axis;
  const statusTone = STATUS_TONE[span.status] ?? 'var(--wb-text-secondary)';
  const activate = () => onActivate(span);

  return (
    <Box
      role="button"
      tabIndex={0}
      data-testid={`timeline-span-${span.kind}`}
      data-span-id={span.id}
      data-selected={selected ? 'true' : 'false'}
      data-focused-span-id={focused ? span.id : undefined}
      aria-current={focused ? 'true' : undefined}
      aria-pressed={selected}
      aria-label={`${spanText(span)} · ${span.kind}${span.status ? ` · ${span.status}` : ''}`}
      onClick={activate}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
        event.preventDefault();
        activate();
      }}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        height: INDEX_ROW_HEIGHT,
        px: 1,
        borderRadius: 1,
        cursor: 'pointer',
        bgcolor: selected ? 'var(--wb-selected-soft)' : 'transparent',
        boxShadow: selected ? 'inset 0 0 0 1px var(--wb-primary)' : 'none',
        '&:hover': { bgcolor: 'var(--wb-hover)' },
        '&:focus-visible': { boxShadow: 'inset 0 0 0 2px var(--wb-primary)' }
      }}
    >
      <Box
        aria-hidden
        sx={{
          width: 7,
          height: 7,
          flexShrink: 0,
          // 瞬时 Span 用菱形（与画布标记同形同色），有时长的用泳道圆点。
          borderRadius: instant ? 0.5 : '50%',
          transform: instant ? 'rotate(45deg)' : 'none',
          bgcolor: instant ? palette.instant : laneColor
        }}
      />
      <Typography
        variant="caption"
        noWrap
        sx={{
          minWidth: 0,
          flex: '1 1 auto',
          color: 'var(--wb-text)',
          fontWeight: selected ? 600 : 400
        }}
      >
        {spanText(span)}
      </Typography>
      <Typography
        variant="caption"
        noWrap
        sx={{ flexShrink: 0, color: 'var(--wb-text-secondary)' }}
      >
        {span.kind}
      </Typography>
      <Typography
        variant="caption"
        noWrap
        sx={{ flexShrink: 0, minWidth: 64, textAlign: 'right', color: statusTone }}
      >
        {span.status ?? '—'}
      </Typography>
      <Typography
        variant="caption"
        noWrap
        sx={{ flexShrink: 0, minWidth: 76, textAlign: 'right', color: 'var(--wb-text-secondary)' }}
      >
        {spanDurationText(span, instantLabel)}
      </Typography>
    </Box>
  );
}

/**
 * 执行时间轴甘特图：把一次运行的真实记录压成可缩放的时间轴。
 *
 * <p>点击画布色块或键盘激活下方索引条，都会选中同一个 Span；只有带真实 `nodeId` 的 Span
 * 才会把节点交给上层打开玻璃盒。
 */
export default function ExecutionTimelinePanel({
  runId,
  onOpenNode,
  onOpenMicroscope = null,
  savedState = null,
  onStateChange = undefined,
  focusedSpanId = null
}) {
  const { t, locale } = useI18n();
  const { resolvedMode } = useThemeMode();
  const [selectedId, setSelectedId] = useState(() => savedState?.selectedId ?? null);
  const [laneFilter, setLaneFilter] = useState(() => savedState?.laneFilter ?? ALL_LANES);
  const [zoom, setZoom] = useState(() => savedState?.zoom ?? null);
  const indexListRef = useRef(null);
  const previousRunIdRef = useRef(runId);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  // 仅在真正切换到其他运行时重置选中、泳道筛选与缩放区间；同一运行卸载重挂时保留 savedState。
  useEffect(() => {
    if (previousRunIdRef.current === runId) return;
    previousRunIdRef.current = runId;
    setSelectedId(savedState?.selectedId ?? null);
    setLaneFilter(savedState?.laneFilter ?? ALL_LANES);
    setZoom(savedState?.zoom ?? null);
    // 仅响应 runId 切换；savedState 只作新运行的初始快照。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  useEffect(() => {
    onStateChangeRef.current?.({ selectedId, laneFilter, zoom });
  }, [selectedId, laneFilter, zoom]);

  const timeline = useQuery({
    queryKey: ['run-timeline', runId],
    queryFn: () => runsApi.timeline(runId),
    enabled: Boolean(runId)
  });

  const spans = useMemo(() => timeline.data?.spans ?? [], [timeline.data]);

  // P6 从非默认 Span 进入时真实选中该 Span；目标不存在则保持当前选择，不猜测替代项。
  useEffect(() => {
    if (!focusedSpanId) return;
    if (!spans.some(span => span.id === focusedSpanId)) return;
    setSelectedId(focusedSpanId);
  }, [focusedSpanId, spans]);
  const window = useMemo(() => timelineWindow(spans), [spans]);
  const palette = useMemo(() => getTimelinePalette(resolvedMode), [resolvedMode]);
  const chartPalette = useMemo(() => getChartPalette(resolvedMode), [resolvedMode]);
  const instantLabel = translate(locale, 'chart.gantt.instant');

  /** 只展示含真实 Span 的泳道，顺序固定为 `ganttLaneOrder`。 */
  const lanes = useMemo(
    () => ganttLaneOrder.filter(kind => spans.some(span => span.kind === kind)),
    [spans]
  );
  const activeLane =
    laneFilter !== ALL_LANES && lanes.includes(laneFilter) ? laneFilter : ALL_LANES;

  const laneLabels = useMemo(
    () =>
      Object.fromEntries(
        ganttLaneOrder.map(kind => [kind, translate(locale, LANE_LABEL_KEYS[kind])])
      ),
    [locale]
  );

  // 画布只画「有真实起点」的泳道：缺时间戳的 Span 留在索引条里，但不在时间轴上占一行。
  const chartLanes = useMemo(() => {
    const present = ganttLaneOrder.filter(kind =>
      spans.some(span => span.kind === kind && Number.isFinite(span.startMs))
    );
    return activeLane === ALL_LANES ? present : present.filter(kind => kind === activeLane);
  }, [activeLane, spans]);
  const chartItems = useMemo(() => ganttItems(spans, chartLanes), [chartLanes, spans]);
  const indexedSpans = useMemo(
    () => (activeLane === ALL_LANES ? spans : spans.filter(span => span.kind === activeLane)),
    [activeLane, spans]
  );

  const selectedSpan = useMemo(
    () =>
      indexedSpans.find(span => span.id === selectedId) ??
      spans.find(span => span.id === selectedId) ??
      null,
    [indexedSpans, selectedId, spans]
  );

  /** 画布与索引条共用的激活逻辑：先同步选中态，再按真实 nodeId 决定是否打开节点。 */
  const activateSpan = useCallback(
    span => {
      if (!span) return;
      setSelectedId(span.id);
      const target = ganttOpenTarget(span);
      if (target && onOpenNode) onOpenNode(target);
    },
    [onOpenNode]
  );

  const handleChartClick = useCallback(
    params => {
      const entry = chartItems[params?.dataIndex];
      if (entry) activateSpan(entry.span);
    },
    [activateSpan, chartItems]
  );

  // 画布选中后把索引条滚到同一行：索引条很长时，选中态不能只停留在视口之外。
  useEffect(() => {
    if (!selectedId || !indexListRef.current) return;
    const index = indexedSpans.findIndex(span => span.id === selectedId);
    if (index >= 0) indexListRef.current.scrollToIndex(index, { align: 'auto' });
  }, [indexedSpans, selectedId]);

  const zoomRange = useMemo(() => resolveGanttZoomRange(window, zoom), [window, zoom]);

  const option = useMemo(
    () =>
      buildGanttOption(spans, palette, window, {
        labels: laneLabels,
        selectedId,
        lanes: activeLane === ALL_LANES ? null : [activeLane],
        zoom,
        instantLabel,
        tooltipBg: chartPalette.tooltipBg,
        tooltipFg: chartPalette.tooltipFg
      }),
    [
      activeLane,
      chartPalette.tooltipBg,
      chartPalette.tooltipFg,
      instantLabel,
      laneLabels,
      palette,
      selectedId,
      spans,
      window,
      zoom
    ]
  );

  const handleZoomIn = useCallback(
    () => setZoom(current => (window ? zoomGanttRange(window, current, ZOOM_FACTOR_IN) : current)),
    [window]
  );
  const handleZoomOut = useCallback(
    () => setZoom(current => (window ? zoomGanttRange(window, current, ZOOM_FACTOR_OUT) : current)),
    [window]
  );
  const handleZoomReset = useCallback(() => setZoom(null), []);
  // 自由滚轮/滑块缩放区间回写到受控 zoom：后续点选 Span 重建 option 时完整保持用户视口。
  const handleDataZoom = useCallback(
    range => {
      if (!window || !range) return;
      const next = resolveGanttZoomRange(window, range);
      setZoom(current =>
        current &&
        Math.abs(current.startValue - next.startValue) < 0.5 &&
        Math.abs(current.endValue - next.endValue) < 0.5
          ? current
          : next
      );
    },
    [window]
  );

  const renderRow = useCallback(
    span => (
      <SpanIndexRow
        span={span}
        selected={span.id === selectedId}
        focused={Boolean(focusedSpanId) && span.id === focusedSpanId}
        instant={isInstantSpan(span)}
        palette={palette}
        instantLabel={instantLabel}
        onActivate={activateSpan}
      />
    ),
    [activateSpan, focusedSpanId, instantLabel, palette, selectedId]
  );

  if (timeline.isLoading) return <Typography variant="body2">{t('common.loading')}</Typography>;
  if (timeline.error) return <Alert severity="error">{timeline.error.message}</Alert>;
  if (!spans.length)
    return (
      <Alert severity="info" data-testid="timeline-empty">
        {t('timeline.empty')}
      </Alert>
    );

  const summary = timeline.data.summary ?? {};
  const chartHeight = Math.max(
    MIN_CHART_HEIGHT,
    chartLanes.length * LANE_BAND_HEIGHT + CHART_PADDING
  );
  const virtualized = indexedSpans.length > INDEX_VIRTUALIZE_THRESHOLD;
  const listHeight = Math.min(
    INDEX_MAX_HEIGHT,
    Math.max(INDEX_ROW_HEIGHT * 3, indexedSpans.length * INDEX_ROW_HEIGHT)
  );

  return (
    <Box data-testid="execution-timeline">
      <Stack direction="row" spacing={1} sx={{ mb: 1, flexWrap: 'wrap', rowGap: 0.5 }}>
        <Chip size="small" label={t('timeline.summaryNodes', { count: summary.totalNodes })} />
        <Chip size="small" label={t('timeline.summaryModels', { count: summary.modelCalls })} />
        <Chip size="small" label={t('timeline.summaryTools', { count: summary.toolCalls })} />
        <Chip
          size="small"
          label={t('timeline.summaryTokens', {
            input: summary.inputTokens,
            output: summary.outputTokens
          })}
        />
        <Chip size="small" label={t('timeline.summaryElapsed', { ms: summary.elapsedMs })} />
      </Stack>

      {window == null && (
        <Alert severity="info" data-testid="timeline-no-clock" sx={{ mb: 1 }}>
          {t('timeline.noClock')}
        </Alert>
      )}

      {window != null && (
        <Box
          data-testid="timeline-chart-frame"
          data-zoom-start={zoomRange.startValue}
          data-zoom-end={zoomRange.endValue}
          data-lane-count={chartLanes.length}
          sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1, mb: 1 }}
        >
          <Stack
            direction="row"
            spacing={1}
            sx={{
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              rowGap: 0.5,
              mb: 0.5
            }}
          >
            <Typography variant="caption" color="text.secondary">
              {t('run.tab.timeline')}
            </Typography>
            <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
              {onOpenMicroscope && (
                <IconButton
                  size="small"
                  data-testid="timeline-open-microscope"
                  aria-label={t('timeline.openMicroscope')}
                  title={t('timeline.openMicroscope')}
                  disabled={!selectedId}
                  onClick={() => onOpenMicroscope(selectedId)}
                >
                  <BiotechOutlined fontSize="small" />
                </IconButton>
              )}
              <IconButton
                size="small"
                data-testid="timeline-zoom-out"
                aria-label={t('chart.gantt.zoomOut')}
                title={t('chart.gantt.zoomOut')}
                onClick={handleZoomOut}
              >
                <ZoomOutRounded fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                data-testid="timeline-zoom-in"
                aria-label={t('chart.gantt.zoomIn')}
                title={t('chart.gantt.zoomIn')}
                onClick={handleZoomIn}
              >
                <ZoomInRounded fontSize="small" />
              </IconButton>
              <IconButton
                size="small"
                data-testid="timeline-zoom-reset"
                aria-label={t('chart.gantt.resetZoom')}
                title={t('chart.gantt.resetZoom')}
                onClick={handleZoomReset}
              >
                <RestartAltRounded fontSize="small" />
              </IconButton>
            </Stack>
          </Stack>

          <WorkbenchChart
            option={option}
            height={chartHeight}
            ariaLabel={t('run.tab.timeline')}
            testId="timeline-gantt"
            onChartClick={handleChartClick}
            onDataZoom={handleDataZoom}
          />

          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', mt: 0.5 }}>
            <Box
              aria-hidden
              sx={{
                width: 8,
                height: 8,
                borderRadius: 0.5,
                transform: 'rotate(45deg)',
                bgcolor: palette.instant
              }}
            />
            <Typography variant="caption" color="text.secondary">
              {instantLabel}
            </Typography>
          </Stack>
        </Box>
      )}

      <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1 }}>
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            rowGap: 0.5,
            mb: 0.75
          }}
        >
          <Typography variant="caption" color="text.secondary">
            {t('common.items', { count: indexedSpans.length })}
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={activeLane}
            onChange={(_, value) => value && setLaneFilter(value)}
            aria-label={t('chart.gantt.laneFilter')}
            data-testid="timeline-lane-filter"
          >
            <ToggleButton value={ALL_LANES} data-testid="timeline-lane-filter-all">
              {t('chart.gantt.allLanes')}
            </ToggleButton>
            {lanes.map(kind => (
              <ToggleButton key={kind} value={kind} data-testid={`timeline-lane-filter-${kind}`}>
                {t(LANE_LABEL_KEYS[kind])}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>

        {virtualized ? (
          <VirtualList
            ref={indexListRef}
            items={indexedSpans}
            renderRow={renderRow}
            getKey={span => span.id}
            height={listHeight}
            rowHeight={INDEX_ROW_HEIGHT}
            testId="timeline-span-index"
            ariaLabel={t('run.tab.timeline')}
            scrollResetKey={activeLane}
          />
        ) : (
          <Box
            role="list"
            data-testid="timeline-span-index"
            data-total={indexedSpans.length}
            sx={{ display: 'flex', flexDirection: 'column' }}
          >
            {indexedSpans.map(span => (
              <Box role="listitem" key={span.id}>
                {renderRow(span)}
              </Box>
            ))}
          </Box>
        )}
      </Box>

      {selectedSpan && (
        <Typography
          variant="caption"
          color="text.secondary"
          data-testid="timeline-selected"
          data-focused-span-id={
            focusedSpanId && selectedSpan.id === focusedSpanId ? focusedSpanId : undefined
          }
          sx={{ mt: 0.75, display: 'block' }}
        >
          {t('timeline.focused', { id: selectedSpan.id })}
          {' · '}
          {selectedSpan.kind}
          {selectedSpan.status ? ` · ${selectedSpan.status}` : ''}
          {' · '}
          {spanDurationText(selectedSpan, instantLabel)}
        </Typography>
      )}

      {(timeline.data.limitations ?? []).map(item => (
        <Typography key={item} variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          · {item}
        </Typography>
      ))}
    </Box>
  );
}
