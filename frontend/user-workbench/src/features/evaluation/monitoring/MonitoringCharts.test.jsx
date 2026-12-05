import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { setModuleLocale } from '../../../i18n';
import { getChartPalette } from '../../../theme/palettes';
import {
  buildDonutOption,
  buildGaugeOption,
  buildTrendOption,
  CHART_COLORS,
  DONUT_PALETTE,
  DonutChart,
  GaugeArc,
  TrendChart
} from './MonitoringCharts';

/**
 * 监控三图的 jsdom 契约测试（V9 Phase 3B 图种 1）。
 *
 * <p>真实渲染 `WorkbenchChart`（不 mock），用 `findByTestId` 等待 `React.lazy` 解析；
 * jsdom 里容器 `clientWidth === 0`，因此不会真正初始化 Canvas——这里验证的是
 * **纯函数 option builder 的数据/安全契约 + 可访问的 DOM 摘要与图例联动**，
 * 不冒充真实 Canvas 像素验收（真浏览器验收见 3B 门禁）。
 */

const palette = getChartPalette('light');

/** 便捷读取表盘三段阈值色：builder 把阈值色放在 `progress.itemStyle.color`。 */
function gaugeToneColor(option) {
  return option.series[0].progress.itemStyle.color;
}

/** 断言配置里绝不出现 Canvas 无法解析的 CSS 变量。 */
function expectNoCssVariables(option) {
  expect(JSON.stringify(option)).not.toContain('var(--wb');
}

describe('GaugeArc 半圆表盘', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
  });

  it('把任意输入收敛到 0–100 并按三段阈值着色', () => {
    const cases = [
      { input: -10, value: 0, tone: palette.error },
      { input: 0, value: 0, tone: palette.error },
      { input: 49.9, value: 49.9, tone: palette.error },
      { input: 50, value: 50, tone: palette.warning },
      { input: 79.9, value: 79.9, tone: palette.warning },
      { input: 80, value: 80, tone: palette.success },
      { input: 100, value: 100, tone: palette.success },
      { input: 180, value: 100, tone: palette.success },
      // 非有限值（NaN / ±Infinity）按需求统一回退 0，而不是把 Infinity 当作 100。
      { input: Number.NaN, value: 0, tone: palette.error },
      { input: Number.POSITIVE_INFINITY, value: 0, tone: palette.error },
      { input: Number.NEGATIVE_INFINITY, value: 0, tone: palette.error },
      { input: null, value: 0, tone: palette.error },
      { input: undefined, value: 0, tone: palette.error }
    ];

    for (const { input, value, tone } of cases) {
      const option = buildGaugeOption(input, palette);
      const series = option.series[0];
      expect(series.type, String(input)).toBe('gauge');
      expect(series.data[0].value, String(input)).toBe(value);
      expect(gaugeToneColor(option), String(input)).toBe(tone);
      // 半圆弧固定为 180 → 0，且不画指针，避免与 DOM 百分比文字重复表达。
      expect(series.startAngle).toBe(180);
      expect(series.endAngle).toBe(0);
      expect(series.pointer.show).toBe(false);
      expectNoCssVariables(option);
    }
  });

  it('DOM 中提供屏幕阅读器可读的百分比文本摘要', async () => {
    const { rerender } = render(<GaugeArc value={72.46} label="任务成功率" />);
    await screen.findByTestId('gauge-arc-chart');
    expect(screen.getByTestId('gauge-arc-value')).toHaveTextContent('72.5%');
    expect(screen.getByLabelText('任务成功率 72.5%')).toBeInTheDocument();

    rerender(<GaugeArc value={Number.NaN} label="任务成功率" />);
    expect(screen.getByTestId('gauge-arc-value')).toHaveTextContent('0.0%');

    rerender(<GaugeArc value={Number.POSITIVE_INFINITY} label="任务成功率" />);
    expect(screen.getByTestId('gauge-arc-value')).toHaveTextContent('0.0%');

    rerender(<GaugeArc value={180} label="任务成功率" />);
    expect(screen.getByTestId('gauge-arc-value')).toHaveTextContent('100.0%');
  });
});

describe('TrendChart 时序趋势', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
  });

  const points = [
    {
      bucketLabel: '11-21',
      runCount: 4,
      successCount: 2,
      failedCount: 1,
      avgDurationMs: 1200,
      totalTokens: 300
    },
    {
      bucketLabel: '11-22',
      runCount: 1,
      successCount: 1,
      failedCount: 0,
      avgDurationMs: null,
      totalTokens: 80
    },
    {
      bucketLabel: '11-23',
      runCount: 2,
      successCount: 0,
      failedCount: 2,
      avgDurationMs: 800,
      totalTokens: 40
    }
  ];

  it('空数据沿用既有 i18n 空态，不渲染图表', () => {
    render(<TrendChart points={[]} />);
    expect(screen.getByTestId('trend-chart-empty')).toHaveTextContent('该时间段暂无趋势样本');
    expect(screen.queryByTestId('trend-chart')).not.toBeInTheDocument();
  });

  it('duration 把 null 耗时保留为空值并禁止插值', () => {
    const option = buildTrendOption(points, 'duration', palette);
    const series = option.series[0];
    expect(series.type).toBe('line');
    expect(series.connectNulls).toBe(false);
    // 空值原样保留：既不补 0，也不用前后点插值。
    expect(series.data).toEqual([1200, null, 800]);
    expectNoCssVariables(option);
  });

  it('三种 metric 的系列类型与堆叠语义正确', () => {
    const runsOption = buildTrendOption(points, 'runs', palette);
    expect(runsOption.series.map(series => series.type)).toEqual(['bar', 'bar', 'bar']);
    expect(new Set(runsOption.series.map(series => series.stack))).toEqual(new Set(['runs']));
    expect(runsOption.series[0].data).toEqual([2, 1, 0]);
    expect(runsOption.series[1].data).toEqual([1, 0, 2]);
    // 其他 = 运行总量 - 成功 - 失败，且不会出现负数。
    expect(runsOption.series[2].data).toEqual([1, 0, 0]);

    const tokensOption = buildTrendOption(points, 'tokens', palette);
    expect(tokensOption.series).toHaveLength(1);
    expect(tokensOption.series[0].type).toBe('line');
    expect(tokensOption.series[0].areaStyle).toBeTruthy();
    expect(tokensOption.series[0].data).toEqual([300, 80, 40]);
    expectNoCssVariables(tokensOption);
  });

  it('真实渲染趋势图容器，并用 richText 函数 Tooltip 转义动态标签', async () => {
    render(<TrendChart points={points} metric="runs" />);
    expect(await screen.findByTestId('trend-chart')).toBeInTheDocument();
    expect(screen.getByLabelText('运行趋势')).toBeInTheDocument();

    const option = buildTrendOption(
      [{ bucketLabel: '{evil|injected}', runCount: 1, successCount: 1, failedCount: 0 }],
      'runs',
      palette
    );
    expect(option.xAxis.data[0]).toBe('｛evil|injected｝');
    expect(option.tooltip.renderMode).toBe('richText');
    expect(typeof option.tooltip.formatter).toBe('function');
    const tooltipText = option.tooltip.formatter([{ dataIndex: 0 }]);
    expect(tooltipText).toContain('｛evil|injected｝');
    // 富文本控制符必须已被转义，绝不能让 `{style|...}` 进入 Canvas。
    expect(tooltipText).not.toMatch(/[{}]/);
  });
});

describe('DonutChart 环形分布', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
  });

  const slices = [
    { key: 'COMPLETED', label: '已完成', value: 3 },
    { key: 'FAILED', label: '失败', value: 1 }
  ];

  it('空分布沿用既有 i18n 空态', () => {
    render(<DonutChart slices={[]} />);
    expect(screen.getByTestId('donut-chart-empty')).toHaveTextContent('暂无分布数据。');

    render(<DonutChart slices={[{ key: 'zero', label: '零值', value: 0 }]} />);
    expect(screen.getAllByText('暂无分布数据。')).toHaveLength(2);
  });

  it('DOM 图例展示名称 / 数值 / 百分比，hover 与 focus 联动 Canvas 高亮', async () => {
    render(<DonutChart slices={slices} totalLabel="运行" />);
    await screen.findByTestId('donut-chart');
    expect(screen.getByLabelText('分布圆盘图')).toBeInTheDocument();

    const rows = screen.getAllByTestId(/^donut-legend-row-/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('已完成');
    expect(rows[0]).toHaveTextContent('3');
    expect(rows[0]).toHaveTextContent('75.0%');
    expect(rows[1]).toHaveTextContent('25.0%');
    // 图例行可键盘聚焦，并挂在带无障碍名称的列表里。
    expect(rows[0]).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('list', { name: '分布明细' })).toBeInTheDocument();

    const root = screen.getByTestId('donut-chart-root');
    expect(root).toHaveAttribute('data-highlight-index', '');
    expect(screen.getByTestId('donut-chart-center-value')).toHaveTextContent('4');

    fireEvent.mouseEnter(rows[0]);
    expect(rows[0]).toHaveAttribute('data-active', 'true');
    // 外部高亮联动指令已指向第 0 个扇区，中心摘要同步切换为该扇区。
    expect(root).toHaveAttribute('data-highlight-index', '0');
    expect(screen.getByTestId('donut-chart-center-value')).toHaveTextContent('3');

    fireEvent.focus(rows[1]);
    expect(rows[1]).toHaveAttribute('data-active', 'true');
    expect(root).toHaveAttribute('data-highlight-index', '1');
    expect(screen.getByTestId('donut-chart-center-value')).toHaveTextContent('1');

    fireEvent.mouseLeave(rows[1]);
    expect(root).toHaveAttribute('data-highlight-index', '');
    expect(screen.getByTestId('donut-chart-center-value')).toHaveTextContent('4');
  });

  it('环形 option 使用主题真实色值并转义扇区名称', () => {
    const option = buildDonutOption(
      [...slices, { key: 'EVIL', label: '{img|x}', value: 1 }],
      palette
    );
    expect(option.series[0].type).toBe('pie');
    expect(option.series[0].radius).toEqual(['56%', '80%']);
    expect(option.series[0].data).toHaveLength(3);
    expect(option.series[0].data[0].itemStyle.color).toBe(palette.series[0]);
    expect(option.series[0].data[1].itemStyle.color).toBe(palette.series[1]);
    expect(option.series[0].data[2].name).toBe('｛img|x｝');
    expect(option.tooltip.renderMode).toBe('richText');
    expect(option.tooltip.formatter({ name: '{img|x}', value: 1 })).not.toMatch(/[{}]/);
    expectNoCssVariables(option);
  });
});

describe('CHART_COLORS 存量契约', () => {
  it('键集合完整且全部是 Canvas 可用的 #RRGGBB 真实色值', () => {
    const requiredKeys = [
      'primary',
      'primarySoft',
      'success',
      'successSoft',
      'warning',
      'warningSoft',
      'error',
      'errorSoft',
      'neutral',
      'neutralSoft',
      'purple',
      'teal',
      'orange'
    ];
    expect(Object.keys(CHART_COLORS).sort()).toEqual([...requiredKeys].sort());

    for (const key of requiredKeys) {
      expect(CHART_COLORS[key], key).toMatch(/^#[0-9A-Fa-f]{6}$/);
      // 键名与 3A 图表色板同名同义：Light 下取值完全一致。
      expect(CHART_COLORS[key], key).toBe(palette[key]);
    }

    expect(DONUT_PALETTE.length).toBeGreaterThanOrEqual(8);
    DONUT_PALETTE.forEach((color, index) => {
      expect(color, `DONUT_PALETTE[${index}]`).toMatch(/^#[0-9A-Fa-f]{6}$/);
    });
    expect(JSON.stringify({ CHART_COLORS, DONUT_PALETTE })).not.toContain('var(');
  });
});
