import { useMemo } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import WorkbenchChart from '../../components/WorkbenchChart';
import { escapeEchartsRichText } from '../../components/charts/chartSafety';
import { getChartPalette } from '../../theme/palettes';
import { useThemeMode } from '../../theme/ThemeModeProvider';
import { useI18n } from '../../i18n/I18nProvider';
import { getCurrentLocale, translate } from '../../i18n';

/** 默认高度参考值：保持 `size = 360` 的既有默认值语义。 */
const DEFAULT_SIZE = 360;
/** 单序列 / A/B 叠加的半透明填充：低透明度避免遮盖网格与维度轴。 */
const SINGLE_AREA_OPACITY = 0.18;
const OVERLAY_AREA_OPACITY = 0.12;

/**
 * 评测科学口径的分数硬收敛。
 *
 * <p>非法输入（`NaN` / `±Infinity` / 布尔 / 非数字字符串 / 对象）一律回退 `0`；
 * 合法数值夹紧到 `[0, 100]`。这里**只做收敛，不做任何补分或插值**。
 */
function clampScore(value) {
  if (value == null || typeof value === 'boolean') return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, number));
}

/** 样本数归一化：只接受有限非负数值，其余保持 `null`（不伪造样本）。 */
function normalizeSampleCount(value) {
  if (value == null || typeof value === 'boolean') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return number;
}

/** 维度归一化：兼容调用方可能传入的空值 / 非数组，绝不产生 `undefined` 标签。 */
function normalizeCategories(categories) {
  if (!Array.isArray(categories)) return [];
  return categories.map((category, index) => {
    const code = category?.code ?? `category-${index}`;
    return { code: String(code), label: category?.label ?? String(code) };
  });
}

/**
 * 序列归一化：逐维度判定「已测 / 未测」并产出绘图值。
 *
 * <p>未测维度（`values[code] == null`）固定绘制为 `0`，同时记录 `tested = false`；
 * 该标记驱动虚线描边、图例/Tooltip/摘要中的「未测」文案——绝不参与相邻维度插值。
 */
function normalizeSeries(series, dimensions) {
  if (!Array.isArray(series)) return [];
  return series.map((item, index) => {
    const rawValues = item?.values;
    const rawCounts = item?.sampleCounts;
    const values = [];
    const sampleCounts = [];
    const tested = [];
    dimensions.forEach(dimension => {
      const raw = rawValues?.[dimension.code];
      const measured = raw != null;
      tested.push(measured);
      values.push(measured ? clampScore(raw) : 0);
      sampleCounts.push(normalizeSampleCount(rawCounts?.[dimension.code]));
    });
    return {
      key: item?.key ?? `series-${index}`,
      label: item?.label == null ? '' : String(item.label),
      values,
      sampleCounts,
      tested,
      hasUntested: tested.some(measured => !measured)
    };
  });
}

/** Canvas 只能消费真实解析色值：系列色统一取主题 `palette.series` 轮转。 */
function seriesColor(palette, index) {
  const colors = Array.isArray(palette?.series) ? palette.series.filter(Boolean) : [];
  if (colors.length) return colors[index % colors.length];
  return palette?.primary ?? 'transparent';
}

/** 缺省色板兜底：图表从未初始化时仍返回可序列化的合法配置。 */
function resolvePalette(palette) {
  return palette ?? getChartPalette('light');
}

/** 「未测」文案：组件内优先用 i18n 上下文，纯函数直接调用默认取模块语言。 */
function resolveUntestedLabel(options) {
  if (options?.untestedLabel != null) return String(options.untestedLabel);
  return translate(getCurrentLocale(), 'chart.radar.untested');
}

/**
 * 纯函数：把维度与系列整理成可访问 DOM 摘要数据。
 *
 * <p>返回结构不依赖色板，可直接被单测与 DOM 渲染共用：
 * - `dimensions[].cells[]`：每个维度的得分、样本数与是否已测；
 * - `series[]`：每个系列的标签、是否存在未测维度及其维度名清单。
 *
 * @param {Array<{ code: string, label?: string }>} categories 六个能力维度
 * @param {Array<{ key?: string, label?: string, values?: object, sampleCounts?: object }>} series
 * @returns {{ dimensions: Array, series: Array }}
 */
export function buildRadarSummary(categories = [], series = []) {
  const dimensions = normalizeCategories(categories);
  const normalized = normalizeSeries(series, dimensions);
  return {
    dimensions: dimensions.map((dimension, index) => ({
      code: dimension.code,
      label: dimension.label,
      cells: normalized.map(item => ({
        key: item.key,
        label: item.label,
        value: item.values[index],
        sampleCount: item.sampleCounts[index],
        tested: item.tested[index]
      }))
    })),
    series: normalized.map(item => ({
      key: item.key,
      label: item.label,
      hasUntested: item.hasUntested,
      untestedDimensions: dimensions
        .filter((_, index) => !item.tested[index])
        .map(dimension => dimension.label)
    }))
  };
}

/**
 * 纯函数：构建 ECharts 雷达配置。
 *
 * <p>评测科学口径硬不变量：
 * 1. 所有维度分数收敛到 `[0, 100]`，非法值回退 `0`，零 `NaN` / `Infinity`；
 * 2. 缺失或未测维度按 `0` 绘制，该系列 `lineStyle.type = 'dashed'`，
 *    图例名 / Tooltip 显式标注「未测」，**绝不插值、绝不补分**；
 * 3. 单批次与 A/B 双系列共用同一套 `palette.series` 轮转色，叠加层低透明度；
 * 4. 维度轴名、系列名与 Tooltip 文本全部经 `escapeEchartsRichText` 清洗，
 *    阻断 `{img|}` 类 ECharts 富文本注入。
 *
 * @param {Array<{ code: string, label?: string }>} categories 六个能力维度
 * @param {Array<{ key?: string, label?: string, values?: object, sampleCounts?: object }>} series
 * @param {object} palette `getChartPalette(resolvedMode)` 返回的真实色板
 * @param {{ untestedLabel?: string }} [options] 仅用于注入 i18n「未测」文案
 * @returns {object} ECharts option
 */
export function buildRadarOption(categories = [], series = [], palette, options = {}) {
  const dimensions = normalizeCategories(categories);
  const normalized = normalizeSeries(series, dimensions);
  const resolvedPalette = resolvePalette(palette);
  const untestedLabel = escapeEchartsRichText(resolveUntestedLabel(options));
  const indicatorNames = dimensions.map(dimension => escapeEchartsRichText(dimension.label));

  /** 系列显示名：含未测维度时在名称尾部显式标注，图例与 Tooltip 同步可见。 */
  const displayName = item => {
    const base = escapeEchartsRichText(item.label);
    return item.hasUntested ? `${base} · ${untestedLabel}` : base;
  };

  /** Tooltip 单行：已测输出 `维度: 75.0% (n=6)`，未测输出 `维度: 未测`。 */
  const describeRow = (data, index) => {
    const name = indicatorNames[index] ?? '';
    const measured = data?.tested?.[index] !== false;
    if (!measured) return `${name}: ${untestedLabel}`;
    const rawValue = Number(data?.value?.[index]);
    const value = Number.isFinite(rawValue) ? Math.max(0, Math.min(100, rawValue)) : 0;
    const count = data?.sampleCounts?.[index];
    const sample = count == null ? '' : ` (n=${count})`;
    return `${name}: ${value.toFixed(1)}%${sample}`;
  };

  /**
   * Tooltip 文本：纯文本多行，不含任何 HTML；所有动态字段（系列名、维度名）
   * 均已转义。雷达按系列整体悬停，因此一次展示该系列全部维度。
   */
  const tooltipFormatter = params => {
    const entries = Array.isArray(params) ? params : [params];
    return entries
      .filter(Boolean)
      .map(entry => {
        const data = entry.data ?? null;
        const header = escapeEchartsRichText(entry.seriesName ?? data?.name ?? '');
        const rows = indicatorNames.map((_, index) => describeRow(data, index));
        return [header, ...rows].filter(Boolean).join('\n');
      })
      .join('\n\n');
  };

  const legendNames = normalized.map(displayName);

  return {
    animationDuration: 360,
    legend: {
      // Canvas 图例无法被辅助技术逐项朗读；视觉图例由组件底部 DOM 承担。
      show: false,
      data: legendNames
    },
    tooltip: {
      trigger: 'item',
      renderMode: 'richText',
      confine: true,
      backgroundColor: resolvedPalette.tooltipBg,
      borderWidth: 0,
      padding: [7, 10],
      textStyle: { color: resolvedPalette.tooltipFg, fontSize: 12 },
      formatter: tooltipFormatter
    },
    radar: {
      indicator: indicatorNames.map(name => ({ name, max: 100 })),
      center: ['50%', '52%'],
      radius: '62%',
      axisName: { color: resolvedPalette.axis, fontSize: 11 },
      axisLine: { lineStyle: { color: resolvedPalette.splitLine } },
      splitLine: { lineStyle: { color: resolvedPalette.splitLine } },
      splitArea: { show: false }
    },
    series: normalized.map((item, index) => {
      const color = seriesColor(resolvedPalette, index);
      const name = displayName(item);
      return {
        type: 'radar',
        name,
        symbol: 'circle',
        symbolSize: 4,
        lineStyle: {
          width: 2,
          type: item.hasUntested ? 'dashed' : 'solid',
          color
        },
        itemStyle: { color },
        areaStyle: {
          color,
          opacity: normalized.length > 1 ? OVERLAY_AREA_OPACITY : SINGLE_AREA_OPACITY
        },
        emphasis: { focus: 'series', lineStyle: { width: 3 } },
        data: [
          {
            name,
            value: item.values.slice(),
            sampleCounts: item.sampleCounts.slice(),
            tested: item.tested.slice(),
            hasUntested: item.hasUntested
          }
        ]
      };
    })
  };
}

/** `size` 仅作高度参考：非法值回退默认 360px，不做宽度伪映射。 */
function resolveHeight(size) {
  const numeric = Number(size);
  if (!Number.isFinite(numeric) || numeric <= 0) return DEFAULT_SIZE;
  return Math.round(numeric);
}

/** 单条摘要文本：已测展示得分与样本数，未测只显示「未测」。 */
function summaryCellText(cell, untestedLabel) {
  if (!cell.tested) return untestedLabel;
  const score = `${cell.value.toFixed(1)}%`;
  return cell.sampleCount == null ? score : `${score} · n=${cell.sampleCount}`;
}

/**
 * 评测六维能力雷达（V9 Phase 3B 图种 2）。
 *
 * <p>入参契约保持 `{ categories, series, ariaLabel, size }`，支持单批次与 A/B 双图层；
 * Canvas 负责专业图形，底部保留真实文本图例与各维度得分/样本数摘要，
 * 弥补 Canvas 无法被辅助技术逐项朗读的短板，并显式标注「未测」。
 */
export default function EvalRadarChart({
  categories = [],
  series = [],
  ariaLabel = 'Eval radar',
  size = DEFAULT_SIZE
}) {
  const { t } = useI18n();
  const { resolvedMode } = useThemeMode();
  const palette = useMemo(() => getChartPalette(resolvedMode), [resolvedMode]);
  const untestedLabel = t('chart.radar.untested');
  const option = useMemo(
    () => buildRadarOption(categories, series, palette, { untestedLabel }),
    [categories, series, palette, untestedLabel]
  );
  const summary = useMemo(() => buildRadarSummary(categories, series), [categories, series]);
  const multiSeries = summary.series.length > 1;

  return (
    <Box sx={{ width: '100%' }}>
      <WorkbenchChart
        option={option}
        height={resolveHeight(size)}
        ariaLabel={ariaLabel}
        testId="eval-radar-chart"
      />
      {summary.series.length > 0 && (
        <Box sx={{ mt: 1, pt: 1, borderTop: '1px solid var(--wb-outline-soft)' }}>
          <Stack
            direction="row"
            spacing={1.5}
            data-testid="eval-radar-legend"
            sx={{ flexWrap: 'wrap', gap: 0.75, justifyContent: 'center' }}
          >
            {summary.series.map((item, index) => {
              const color = seriesColor(palette, index);
              return (
                <Stack
                  key={item.key}
                  direction="row"
                  spacing={0.6}
                  data-testid="eval-radar-series"
                  data-series-key={item.key}
                  data-color={color}
                  data-untested={String(item.hasUntested)}
                  sx={{ alignItems: 'center' }}
                >
                  <Box
                    aria-hidden="true"
                    sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color }}
                  />
                  <Typography variant="caption" color="text.secondary">
                    {item.hasUntested ? `${item.label} · ${untestedLabel}` : item.label}
                  </Typography>
                </Stack>
              );
            })}
          </Stack>
          <Box
            component="ul"
            role="list"
            aria-label={t('chart.radar.summary')}
            data-testid="eval-radar-summary"
            sx={{
              m: 0,
              mt: 0.75,
              p: 0,
              listStyle: 'none',
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
              columnGap: 1.5,
              rowGap: 0.4
            }}
          >
            {summary.dimensions.map(dimension => (
              <Box
                component="li"
                key={dimension.code}
                data-testid="eval-radar-summary-row"
                data-dimension={dimension.code}
                sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, minWidth: 0 }}
              >
                <Typography variant="caption" sx={{ minWidth: 76, flexShrink: 0, fontWeight: 600 }}>
                  {dimension.label}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 0.5, minWidth: 0 }}>
                  {dimension.cells.map(cell => (
                    <Typography
                      key={cell.key}
                      variant="caption"
                      data-testid="eval-radar-summary-cell"
                      data-series-key={cell.key}
                      data-tested={String(cell.tested)}
                      data-value={cell.value}
                      data-sample-count={cell.sampleCount ?? ''}
                      color={cell.tested ? 'text.secondary' : 'text.disabled'}
                      sx={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {multiSeries ? `${cell.label} ` : ''}
                      {summaryCellText(cell, untestedLabel)}
                    </Typography>
                  ))}
                </Stack>
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </Box>
  );
}
