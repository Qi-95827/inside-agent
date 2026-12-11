import { useMemo, useState } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import WorkbenchChart from '../../../components/WorkbenchChart';
import { escapeEchartsRichText } from '../../../components/charts/chartSafety';
import { getChartPalette, getResolvedTokens } from '../../../theme/palettes';
import { useThemeMode } from '../../../theme/ThemeModeProvider';
import { getCurrentLocale, translate } from '../../../i18n';

const L = (key, params) => translate(getCurrentLocale(), key, params);

/**
 * 图表色板（V9 Phase 3B）。
 *
 * <p>`Canvas 2D` 不识别 `var(--wb-*)`，因此这里不再导出 CSS 变量，而是取 3A 主题的
 * **Light 解析色值**；组件内部绘制一律用 `getChartPalette(resolvedMode)` 现场取色，
 * 保证 Light / Dark 双主题联动。键名与 Phase 2 完全一致，既有调用方零改动。
 */
const LIGHT_PALETTE = getChartPalette('light');
const LIGHT_TOKENS = getResolvedTokens('light');

export const CHART_COLORS = {
  primary: LIGHT_PALETTE.primary,
  primarySoft: LIGHT_PALETTE.primarySoft,
  success: LIGHT_PALETTE.success,
  successSoft: LIGHT_PALETTE.successSoft,
  warning: LIGHT_PALETTE.warning,
  warningSoft: LIGHT_PALETTE.warningSoft,
  error: LIGHT_PALETTE.error,
  errorSoft: LIGHT_PALETTE.errorSoft,
  neutral: LIGHT_PALETTE.neutral,
  neutralSoft: LIGHT_PALETTE.neutralSoft,
  purple: LIGHT_PALETTE.purple,
  teal: LIGHT_PALETTE.teal,
  orange: LIGHT_PALETTE.orange
};

/** Donut 兜底色板：真实十六进制，供仍按旧契约取色的调用方使用（组件内部用主题色板）。 */
export const DONUT_PALETTE = [
  CHART_COLORS.primary,
  CHART_COLORS.success,
  CHART_COLORS.warning,
  CHART_COLORS.error,
  CHART_COLORS.purple,
  CHART_COLORS.teal,
  CHART_COLORS.orange,
  CHART_COLORS.neutral,
  LIGHT_TOKENS.infoFg,
  LIGHT_TOKENS.purpleAccent
];

/** 三段阈值：`≥80` 成功 / `≥50` 警告 / `<50` 错误。 */
const GAUGE_SUCCESS_THRESHOLD = 80;
const GAUGE_WARNING_THRESHOLD = 50;

/** 半圆表盘尺寸：与 Phase 2 的 `190 × 108` 视觉占位接近。 */
const GAUGE_HEIGHT = 104;

/** 趋势图高度：与既有 SVG `760 × 250` 的纵横比接近。 */
const TREND_HEIGHT = 250;

/** Donut 画布尺寸：与既有 `190 × 190` 圆形占位一致。 */
const DONUT_HEIGHT = 190;

/** 防御性读取色板：外部若传了不完整对象，回退到 Light 主题色板，绝不把 `undefined` 交给 Canvas。 */
function resolvePalette(palette) {
  return palette && Array.isArray(palette.series) && palette.series.length
    ? palette
    : getChartPalette('light');
}

/** 表格化的非负计数：非法、负数、`NaN` / `Infinity` 一律回退 0。 */
function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * 耗时点：`null` / `undefined` / 非有限值全部保留为真正的「空值」，
 * 由 `connectNulls: false` 呈现自然断点，绝不插值伪造数据。
 */
function toDuration(value) {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** 小数位数统一 1 位，避免 72.5% 与 72.50% 混排。 */
function percentText(value, total) {
  if (!total) return '0%';
  return `${((value / total) * 100).toFixed(1)}%`;
}

/** 收敛仪表盘数值到 `[0, 100]`；`NaN` / `Infinity` / `null` 回退 0。 */
function normalizeGaugeValue(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, number));
}

/** 三段阈值色：`≥80` 成功 / `≥50` 警告 / `<50` 错误。 */
function gaugeToneColor(value, palette) {
  if (value >= GAUGE_SUCCESS_THRESHOLD) return palette.success;
  if (value >= GAUGE_WARNING_THRESHOLD) return palette.warning;
  return palette.error;
}

/** 坐标轴刻度压缩：`1.2k` / `3.4M`，避免长数字挤爆 Y 轴。 */
function compactNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '0';
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(1)}k`;
  return String(Math.round(number));
}

/** Donut 扇区色：按主题色板轮转，Canvas 与 DOM 图例共用同一套真实色值。 */
function donutColor(palette, index) {
  const series = palette.series;
  return series[index % series.length];
}

// ---------------------------------------------------------------------------
// 纯函数 option builder：单测直接断言产物，组件只负责装配。
// 所有动态文本都经 `escapeEchartsRichText` 清洗，Tooltip 只由 builder 提供函数 formatter。
// ---------------------------------------------------------------------------

/**
 * 半圆仪表盘选项：`startAngle: 180 → endAngle: 0`，数值已收敛到 `[0, 100]`。
 *
 * <p>不提供 Tooltip：表盘只表达单一百分比，详情由 DOM 文本摘要承担（更利于辅助技术）。
 */
export function buildGaugeOption(value, palette) {
  const colors = resolvePalette(palette);
  const safeValue = normalizeGaugeValue(value);
  const tone = gaugeToneColor(safeValue, colors);
  return {
    series: [
      {
        type: 'gauge',
        startAngle: 180,
        endAngle: 0,
        min: 0,
        max: 100,
        center: ['50%', '88%'],
        radius: '136%',
        silent: true,
        axisLine: {
          roundCap: true,
          lineStyle: { width: 13, color: [[1, colors.neutralSoft]] }
        },
        progress: {
          show: true,
          roundCap: true,
          width: 13,
          itemStyle: { color: tone }
        },
        pointer: { show: false },
        anchor: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { show: false },
        title: { show: false },
        detail: { show: false },
        data: [{ value: safeValue }]
      }
    ]
  };
}

/** 趋势图 Tooltip：纯文本（`richText`）函数 formatter，动态标签已转义。 */
function formatTrendTooltip(metric, points, params) {
  const rows = Array.isArray(params) ? params : [params];
  const index = rows[0]?.dataIndex ?? 0;
  const point = points[index] ?? {};
  const bucketLabel = escapeEchartsRichText(point.bucketLabel ?? '');
  if (metric === 'runs') {
    return [
      bucketLabel,
      `${L('monitoring.chart.runs', { count: toCount(point.runCount) })} · ${L(
        'monitoring.chart.successCount',
        { count: toCount(point.successCount) }
      )} · ${L('monitoring.chart.failedCount', { count: toCount(point.failedCount) })}`
    ].join('\n');
  }
  if (metric === 'duration') {
    const durationMs = toDuration(point.avgDurationMs);
    return [
      bucketLabel,
      `${L('monitoring.chart.avgDuration')} ${durationMs == null ? '—' : `${durationMs}ms`}`
    ].join('\n');
  }
  if (point.totalTokens == null) {
    return [bucketLabel, L('monitoring.chart.tokensMissing')].join('\n');
  }
  return [
    bucketLabel,
    `${escapeEchartsRichText(L('monitoring.chart.tokens'))} ${toCount(
      point.totalTokens
    ).toLocaleString()}`
  ].join('\n');
}

/** 三色堆叠柱的单段配置。 */
function stackedBarSeries(name, data, color) {
  return {
    name: escapeEchartsRichText(name),
    type: 'bar',
    stack: 'runs',
    barMaxWidth: 28,
    itemStyle: { color },
    emphasis: { focus: 'series' },
    data
  };
}

/** 按 metric 产出系列：runs 三色堆叠柱 / duration 折线 / tokens 面积折线。 */
function buildTrendSeries(metric, points, colors) {
  if (metric === 'runs') {
    const success = points.map(point => toCount(point?.successCount));
    const failed = points.map(point => toCount(point?.failedCount));
    const other = points.map((point, index) =>
      Math.max(0, toCount(point?.runCount) - success[index] - failed[index])
    );
    return [
      stackedBarSeries(L('monitoring.chart.success'), success, colors.success),
      stackedBarSeries(L('monitoring.chart.failed'), failed, colors.error),
      stackedBarSeries(L('monitoring.chart.other'), other, colors.neutralSoft)
    ];
  }
  if (metric === 'duration') {
    return [
      {
        name: escapeEchartsRichText(L('monitoring.chart.avgDuration')),
        type: 'line',
        connectNulls: false,
        smooth: false,
        showSymbol: true,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { width: 2.5, color: colors.primary },
        itemStyle: { color: colors.primary },
        emphasis: { scale: 1.4 },
        data: points.map(point => toDuration(point?.avgDurationMs))
      }
    ];
  }
  return [
    {
      name: escapeEchartsRichText(L('monitoring.chart.tokens')),
      type: 'line',
      smooth: false,
      // 孤立 0 点必须可见；null 不插值，折线在缺观测处断开。
      showSymbol: true,
      symbol: 'circle',
      symbolSize: 6,
      connectNulls: false,
      lineStyle: { width: 2.5, color: colors.primary },
      itemStyle: { color: colors.primary },
      areaStyle: { color: colors.primarySoft, opacity: 0.75 },
      data: points.map(point => (point?.totalTokens == null ? null : toCount(point?.totalTokens)))
    }
  ];
}

/**
 * 时序趋势图选项：三类 metric 共用同一套坐标轴、网格与 Tooltip 语言。
 *
 * <p>`metric="duration"` 的 `null` 数据点原样保留，`connectNulls: false` 让折线在断点处断开。
 */
export function buildTrendOption(points, metric, palette) {
  const colors = resolvePalette(palette);
  const list = Array.isArray(points) ? points : [];
  const mode = metric === 'duration' || metric === 'tokens' ? metric : 'runs';
  const categories = list.map(point => escapeEchartsRichText(point?.bucketLabel ?? ''));
  return {
    grid: { left: 6, right: 14, top: 16, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      backgroundColor: colors.tooltipBg,
      borderWidth: 0,
      padding: [6, 8],
      textStyle: { color: colors.tooltipFg, fontSize: 11 },
      axisPointer: {
        type: mode === 'runs' ? 'shadow' : 'line',
        lineStyle: { color: colors.axis, type: 'dashed' }
      },
      formatter: params => formatTrendTooltip(mode, list, params)
    },
    xAxis: {
      type: 'category',
      data: categories,
      boundaryGap: mode === 'runs',
      axisLine: { lineStyle: { color: colors.splitLine } },
      axisTick: { show: false },
      // 紧凑横轴：优先自动隐藏重叠标签，避免时间桶文字叠成一团。
      axisLabel: { color: colors.axis, fontSize: 10, hideOverlap: true, margin: 8 }
    },
    yAxis: {
      type: 'value',
      minInterval: mode === 'runs' ? 1 : 0,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: colors.axis, fontSize: 10, formatter: value => compactNumber(value) },
      splitLine: { lineStyle: { color: colors.splitLine, type: 'dashed' } }
    },
    series: buildTrendSeries(mode, list, colors)
  };
}

/**
 * 环形分布图选项：扇区名称全部转义，Tooltip 为纯文本函数 formatter。
 *
 * <p>中心汇总文字由组件用 DOM 覆盖层渲染（可被辅助技术朗读），Canvas 只画环。
 */
export function buildDonutOption(slices, palette) {
  const colors = resolvePalette(palette);
  const list = Array.isArray(slices) ? slices : [];
  const data = list.map((slice, index) => ({
    name: escapeEchartsRichText(slice?.label ?? ''),
    value: toCount(slice?.value),
    itemStyle: { color: donutColor(colors, index) }
  }));
  const total = data.reduce((sum, item) => sum + item.value, 0);
  return {
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      confine: true,
      backgroundColor: colors.tooltipBg,
      borderWidth: 0,
      padding: [6, 8],
      textStyle: { color: colors.tooltipFg, fontSize: 11 },
      formatter: params => {
        const value = toCount(params?.value);
        return `${escapeEchartsRichText(params?.name ?? '')}: ${value.toLocaleString()} · ${percentText(
          value,
          total
        )}`;
      }
    },
    series: [
      {
        type: 'pie',
        radius: ['56%', '80%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: true,
        label: { show: false },
        labelLine: { show: false },
        emphasis: { scale: true, scaleSize: 6 },
        data
      }
    ]
  };
}

// ---------------------------------------------------------------------------
// 组件：保留 Phase 2 的导出与 Props 契约，内部改为 `WorkbenchChart` + 纯函数 builder。
// ---------------------------------------------------------------------------

/** 半圆仪表盘：用于成功率等单一百分比指标，DOM 同步给出可读百分比摘要。 */
export function GaugeArc({ value = 0, label = L('monitoring.successRate'), color }) {
  const { resolvedMode } = useThemeMode();
  const palette = useMemo(() => getChartPalette(resolvedMode), [resolvedMode]);
  const safeValue = normalizeGaugeValue(value);
  const percent = `${safeValue.toFixed(1)}%`;
  // `color` 是既有的强制着色入参：覆盖三段阈值色，而不是绕开 builder。
  const effectivePalette = useMemo(
    () => (color ? { ...palette, success: color, warning: color, error: color } : palette),
    [color, palette]
  );
  const option = useMemo(
    () => buildGaugeOption(safeValue, effectivePalette),
    [effectivePalette, safeValue]
  );
  const ariaLabel = `${label} ${percent}`;

  return (
    <Box sx={{ position: 'relative', width: '100%', maxWidth: 190 }}>
      <WorkbenchChart
        option={option}
        height={GAUGE_HEIGHT}
        ariaLabel={ariaLabel}
        testId="gauge-arc-chart"
      />
      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'flex-end',
          pb: 0.4,
          pointerEvents: 'none',
          textAlign: 'center'
        }}
      >
        <Typography
          data-testid="gauge-arc-value"
          sx={{ fontSize: 22, fontWeight: 600, lineHeight: 1.2, color: 'var(--wb-text)' }}
        >
          {percent}
        </Typography>
        <Typography variant="caption" sx={{ fontSize: 11, color: 'var(--wb-text-secondary)' }}>
          {label}
        </Typography>
      </Box>
    </Box>
  );
}

/** 图例圆点：DOM 图例与 Canvas 系列共用同一主题色。 */
function LegendDot({ color, label }) {
  return (
    <Stack direction="row" spacing={0.6} sx={{ alignItems: 'center' }}>
      <Box sx={{ width: 9, height: 9, borderRadius: '2px', bgcolor: color }} />
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
    </Stack>
  );
}

/**
 * 时序趋势图：运行量堆叠柱、平均耗时折线、Token 面积图共用同一套坐标与 richText Tooltip。
 * 空数据沿用既有 i18n 空态；`avgDurationMs == null` 的真实断点绝不插值。
 */
export function TrendChart({
  points = [],
  metric = 'runs',
  title = L('monitoring.chart.trendTitle')
}) {
  const { resolvedMode } = useThemeMode();
  const palette = useMemo(() => getChartPalette(resolvedMode), [resolvedMode]);
  const list = useMemo(() => (Array.isArray(points) ? points : []), [points]);
  const option = useMemo(() => buildTrendOption(list, metric, palette), [list, metric, palette]);

  if (!list.length) {
    return (
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ py: 6, textAlign: 'center' }}
        data-testid="trend-chart-empty"
      >
        {L('monitoring.chart.noTrend')}
      </Typography>
    );
  }

  return (
    <Box sx={{ width: '100%' }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, mb: 0.5, px: 0.5 }}>
        {metric === 'runs' && (
          <>
            <LegendDot color={palette.success} label={L('monitoring.chart.success')} />
            <LegendDot color={palette.error} label={L('monitoring.chart.failed')} />
            <LegendDot color={palette.neutralSoft} label={L('monitoring.chart.other')} />
          </>
        )}
        {metric === 'duration' && (
          <LegendDot color={palette.primary} label={L('monitoring.chart.avgDuration')} />
        )}
        {metric === 'tokens' && (
          <LegendDot color={palette.primary} label={L('monitoring.chart.tokens')} />
        )}
      </Box>
      <WorkbenchChart
        option={option}
        height={TREND_HEIGHT}
        minHeight={220}
        ariaLabel={title}
        testId="trend-chart"
      />
    </Box>
  );
}

/**
 * Donut 圆环图：左侧 Canvas 环 + 右侧结构化 DOM 图例（名称 / 数值 / 百分比）。
 *
 * <p>图例行 `tabIndex={0}`，鼠标悬停或键盘聚焦都会通过 `highlightAction` 联动 Canvas 高亮；
 * Canvas 侧 hover 也会反向同步图例选中态，形成双向联动。
 */
export function DonutChart({ slices = [], totalLabel = L('common.total'), valueSuffix = '' }) {
  const { resolvedMode } = useThemeMode();
  const palette = useMemo(() => getChartPalette(resolvedMode), [resolvedMode]);
  const list = useMemo(() => (Array.isArray(slices) ? slices : []), [slices]);
  const rows = useMemo(
    () =>
      list.map((slice, index) => ({
        key: slice?.key ?? index,
        label: String(slice?.label ?? ''),
        value: toCount(slice?.value),
        color: donutColor(palette, index)
      })),
    [list, palette]
  );
  const total = useMemo(() => rows.reduce((sum, row) => sum + row.value, 0), [rows]);
  const option = useMemo(() => buildDonutOption(list, palette), [list, palette]);
  const [activeIndex, setActiveIndex] = useState(null);
  const activeRow = activeIndex != null ? rows[activeIndex] : null;
  const activeSafeIndex = activeRow ? activeIndex : null;
  const highlightAction = useMemo(
    () => (activeSafeIndex == null ? null : { seriesIndex: 0, dataIndex: activeSafeIndex }),
    [activeSafeIndex]
  );

  const handleChartHover = params => {
    const index = params?.dataIndex;
    if (typeof index === 'number') setActiveIndex(index);
  };
  const handleChartOut = () => setActiveIndex(null);

  if (!rows.length || total <= 0) {
    return (
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ py: 5, textAlign: 'center' }}
        data-testid="donut-chart-empty"
      >
        {L('monitoring.chart.noDistribution')}
      </Typography>
    );
  }

  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={2}
      sx={{ alignItems: 'center', justifyContent: 'center' }}
      data-testid="donut-chart-root"
      data-highlight-index={activeSafeIndex ?? ''}
    >
      <Box sx={{ position: 'relative', width: 190, flexShrink: 0 }}>
        <WorkbenchChart
          option={option}
          height={DONUT_HEIGHT}
          ariaLabel={L('monitoring.chart.distribution')}
          testId="donut-chart"
          highlightAction={highlightAction}
          onMouseOver={handleChartHover}
          onMouseOut={handleChartOut}
        />
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            px: 5,
            pointerEvents: 'none',
            textAlign: 'center'
          }}
        >
          <Typography
            variant="caption"
            sx={{ fontSize: 11, color: 'var(--wb-text-secondary)', maxWidth: '100%' }}
            noWrap
          >
            {activeRow ? activeRow.label : totalLabel}
          </Typography>
          <Typography
            data-testid="donut-chart-center-value"
            sx={{
              fontSize: 20,
              fontWeight: 600,
              lineHeight: 1.25,
              color: 'var(--wb-text)',
              fontVariantNumeric: 'tabular-nums'
            }}
          >
            {activeRow
              ? `${activeRow.value.toLocaleString()}${valueSuffix}`
              : total.toLocaleString()}
          </Typography>
          {activeRow && (
            <Typography variant="caption" sx={{ fontSize: 11, color: 'var(--wb-text-secondary)' }}>
              {percentText(activeRow.value, total)}
            </Typography>
          )}
        </Box>
      </Box>

      <Box
        component="ul"
        aria-label={L('chart.donut.legend')}
        sx={{
          listStyle: 'none',
          m: 0,
          p: 0,
          flex: 1,
          minWidth: 0,
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          gap: 0.75
        }}
      >
        {rows.map((row, index) => {
          const isActive = activeSafeIndex === index;
          return (
            <Box
              component="li"
              key={row.key}
              tabIndex={0}
              data-testid={`donut-legend-row-${index}`}
              data-active={isActive ? 'true' : 'false'}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseLeave={() => setActiveIndex(current => (current === index ? null : current))}
              onFocus={() => setActiveIndex(index)}
              onBlur={() => setActiveIndex(current => (current === index ? null : current))}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 0.8,
                minWidth: 0,
                px: 0.5,
                py: 0.35,
                borderRadius: 1.5,
                cursor: 'default',
                outline: 'none',
                bgcolor: isActive ? 'var(--wb-hover)' : 'transparent',
                transition: 'background-color .15s ease',
                '&:hover': { bgcolor: 'var(--wb-hover)' },
                '&:focus-visible': {
                  bgcolor: 'var(--wb-hover)',
                  boxShadow: 'inset 0 0 0 2px var(--wb-primary)'
                }
              }}
            >
              <Box
                sx={{
                  width: 9,
                  height: 9,
                  borderRadius: '50%',
                  bgcolor: row.color,
                  flexShrink: 0
                }}
              />
              <Typography
                variant="caption"
                sx={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {row.label}
              </Typography>
              <Typography
                variant="caption"
                sx={{
                  flexShrink: 0,
                  color: 'var(--wb-text-secondary)',
                  fontVariantNumeric: 'tabular-nums'
                }}
              >
                {`${row.value.toLocaleString()}${valueSuffix} · ${percentText(row.value, total)}`}
              </Typography>
            </Box>
          );
        })}
      </Box>
    </Stack>
  );
}
