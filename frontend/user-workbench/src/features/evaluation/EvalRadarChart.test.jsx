import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import EvalRadarChart, { buildRadarOption, buildRadarSummary } from './EvalRadarChart';
import { getChartPalette } from '../../theme/palettes';

const categories = [
  { code: 'CODING_REFLECTION', label: 'Coding' },
  { code: 'TOOL_MCP', label: 'Tools' },
  { code: 'CONTEXT_COMPACTION', label: 'Compaction' },
  { code: 'LONG_TERM_MEMORY', label: 'Memory' },
  { code: 'PLANNING_MULTI_AGENT', label: 'Planning' },
  { code: 'SAFETY_INJECTION', label: 'Safety' }
];

const palette = getChartPalette('light');

/** 单批次固定分值：便于同时校验轴顺序、绘图值与摘要文本。 */
const singleValues = {
  CODING_REFLECTION: 80,
  TOOL_MCP: 60,
  CONTEXT_COMPACTION: 40,
  LONG_TERM_MEMORY: 20,
  PLANNING_MULTI_AGENT: 10,
  SAFETY_INJECTION: 100
};

function allValues(score) {
  return Object.fromEntries(categories.map(category => [category.code, score]));
}

function allCounts(count) {
  return Object.fromEntries(categories.map(category => [category.code, count]));
}

describe('评测六维能力雷达（ECharts 迁移）', () => {
  it('单批次：轴维度数量、分数映射与可访问摘要逐项一致', async () => {
    const series = [
      {
        key: 'run-1',
        label: 'Run #1',
        values: singleValues,
        sampleCounts: allCounts(4)
      }
    ];

    render(<EvalRadarChart categories={categories} series={series} ariaLabel="能力雷达" />);

    const chart = await screen.findByRole('img', { name: '能力雷达' });
    expect(chart).toHaveAttribute('data-testid', 'eval-radar-chart');

    const option = buildRadarOption(categories, series, palette);
    expect(option.radar.indicator).toHaveLength(6);
    expect(option.radar.indicator.map(item => item.name)).toEqual(
      categories.map(category => category.label)
    );
    expect(option.radar.indicator.every(item => item.max === 100)).toBe(true);
    expect(option.series[0].type).toBe('radar');
    expect(option.series[0].data[0].value).toEqual([80, 60, 40, 20, 10, 100]);
    expect(option.series[0].lineStyle.type).toBe('solid');
    expect(option.series[0].areaStyle.opacity).toBeLessThan(0.25);

    const summary = screen.getByRole('list', { name: '各维度得分与样本数' });
    categories.forEach(category => expect(summary).toHaveTextContent(category.label));
    expect(summary).toHaveTextContent('80.0%');
    expect(summary).toHaveTextContent('n=4');
    expect(summary).toHaveTextContent('100.0%');
    expect(screen.getByText('Run #1')).toBeInTheDocument();

    const summaryData = buildRadarSummary(categories, series);
    expect(summaryData.dimensions).toHaveLength(6);
    expect(summaryData.dimensions.map(row => row.cells[0].value)).toEqual([
      80, 60, 40, 20, 10, 100
    ]);
    expect(summaryData.dimensions.map(row => row.cells[0].sampleCount)).toEqual([4, 4, 4, 4, 4, 4]);
    expect(summaryData.series[0].hasUntested).toBe(false);
  });

  it('A/B 双系列：两个系列名称与 palette.series 轮转色，低透明度半透明叠加', async () => {
    const series = [
      {
        key: 'baseline',
        label: 'Baseline',
        values: allValues(50),
        sampleCounts: allCounts(4)
      },
      {
        key: 'candidate',
        label: 'Candidate',
        values: allValues(75),
        sampleCounts: allCounts(6)
      }
    ];

    render(<EvalRadarChart categories={categories} series={series} ariaLabel="能力雷达对比" />);
    await screen.findByRole('img', { name: '能力雷达对比' });

    const option = buildRadarOption(categories, series, palette);
    expect(option.series.map(item => item.name)).toEqual(['Baseline', 'Candidate']);
    expect(option.series[0].itemStyle.color).toBe(palette.series[0]);
    expect(option.series[1].itemStyle.color).toBe(palette.series[1]);
    expect(option.series[0].lineStyle.color).toBe(palette.series[0]);
    expect(option.series[1].lineStyle.color).toBe(palette.series[1]);
    expect(option.series[0].areaStyle.opacity).toBeLessThan(0.25);
    expect(option.series[1].areaStyle.opacity).toBeLessThan(0.25);
    expect(option.series[0].data[0].value).toEqual([50, 50, 50, 50, 50, 50]);
    expect(option.series[1].data[0].value).toEqual([75, 75, 75, 75, 75, 75]);

    const legend = screen.getAllByTestId('eval-radar-series');
    expect(legend).toHaveLength(2);
    expect(legend[0]).toHaveTextContent('Baseline');
    expect(legend[1]).toHaveTextContent('Candidate');
    expect(legend[0]).toHaveAttribute('data-color', palette.series[0]);
    expect(legend[1]).toHaveAttribute('data-color', palette.series[1]);

    const summary = screen.getByRole('list', { name: '各维度得分与样本数' });
    expect(summary).toHaveTextContent('Baseline 50.0% · n=4');
    expect(summary).toHaveTextContent('Candidate 75.0% · n=6');
  });

  it('缺失维度按 0 绘制并虚线标注「未测」，绝不插值或补分', async () => {
    const series = [
      {
        key: 'run-missing',
        label: 'Run #2',
        // 故意缺少 SAFETY_INJECTION：该维度必须固定为 0，而非用相邻维度（10 / —）插值。
        values: {
          CODING_REFLECTION: 80,
          TOOL_MCP: 60,
          CONTEXT_COMPACTION: 40,
          LONG_TERM_MEMORY: 20,
          PLANNING_MULTI_AGENT: 10
        },
        sampleCounts: {
          CODING_REFLECTION: 4,
          TOOL_MCP: 4,
          CONTEXT_COMPACTION: 4,
          LONG_TERM_MEMORY: 4,
          PLANNING_MULTI_AGENT: 4,
          SAFETY_INJECTION: 0
        }
      }
    ];

    const option = buildRadarOption(categories, series, palette);
    expect(option.series[0].data[0].value).toEqual([80, 60, 40, 20, 10, 0]);
    // 相邻维度不得因缺失被平均：Planning 保持 10，Safety 固定 0。
    expect(option.series[0].data[0].value[4]).toBe(10);
    expect(option.series[0].data[0].value[5]).toBe(0);
    expect(option.series[0].lineStyle.type).toBe('dashed');
    expect(option.series[0].name).toContain('未测');
    expect(option.series[0].data[0].tested).toEqual([true, true, true, true, true, false]);

    const tooltip = option.tooltip.formatter({
      seriesName: option.series[0].name,
      name: option.series[0].name,
      data: option.series[0].data[0]
    });
    expect(tooltip).toContain('未测');
    expect(tooltip).toContain('Memory: 20.0%');
    expect(tooltip).toContain('Safety: 未测');

    render(<EvalRadarChart categories={categories} series={series} ariaLabel="缺失维度雷达" />);
    await screen.findByRole('img', { name: '缺失维度雷达' });

    const summary = screen.getByRole('list', { name: '各维度得分与样本数' });
    expect(summary).toHaveTextContent('未测');
    expect(screen.getByTestId('eval-radar-series')).toHaveTextContent('未测');

    const safetyRow = screen.getByText('Safety').closest('li');
    expect(safetyRow).toHaveTextContent('未测');
    expect(safetyRow).not.toHaveTextContent('5.0');
    expect(safetyRow).not.toHaveTextContent('15.0');

    const memoryRow = screen.getByText('Memory').closest('li');
    expect(memoryRow).toHaveTextContent('20.0%');

    expect(screen.queryByText(/NaN|Infinity/)).toBeNull();
  });

  it('越界与非法值收敛到 [0, 100]，非法输入回退 0 且不产生 NaN/Infinity', async () => {
    const series = [
      {
        key: 'run-edge',
        label: 'Edge',
        values: {
          CODING_REFLECTION: 150,
          TOOL_MCP: -20,
          CONTEXT_COMPACTION: Number.NaN,
          LONG_TERM_MEMORY: Number.POSITIVE_INFINITY,
          PLANNING_MULTI_AGENT: 'not-a-number',
          SAFETY_INJECTION: 100
        },
        sampleCounts: allCounts(1)
      }
    ];

    const option = buildRadarOption(categories, series, palette);
    expect(option.series[0].data[0].value).toEqual([100, 0, 0, 0, 0, 100]);
    expect(option.series[0].lineStyle.type).toBe('solid');

    render(<EvalRadarChart categories={categories} series={series} ariaLabel="边界雷达" />);
    await screen.findByRole('img', { name: '边界雷达' });

    const summary = screen.getByRole('list', { name: '各维度得分与样本数' });
    expect(summary).toHaveTextContent('100.0%');
    expect(summary).toHaveTextContent('0.0%');
    expect(screen.queryByText(/NaN|Infinity/)).toBeNull();
  });

  it('ariaLabel 透传到图表容器，并保留 data-testid 供无角色查询', async () => {
    render(
      <EvalRadarChart
        categories={categories}
        series={[
          {
            key: 'run-1',
            label: 'Run #1',
            values: allValues(60)
          }
        ]}
        ariaLabel="能力雷达对比"
      />
    );

    const chart = await screen.findByRole('img', { name: '能力雷达对比' });
    expect(chart).toHaveAttribute('data-testid', 'eval-radar-chart');
    expect(screen.getByTestId('eval-radar-chart')).toBe(chart);
  });

  it('维度轴名、系列名与 Tooltip 文本均经 escapeEchartsRichText 转义', () => {
    const evilCategories = [{ code: 'EVIL', label: '{evil|injected}' }, ...categories.slice(1)];
    const evilSeries = [
      {
        key: 'evil',
        label: '{bad|series}',
        values: { EVIL: 50 },
        sampleCounts: { EVIL: 2 }
      }
    ];

    const option = buildRadarOption(evilCategories, evilSeries, palette);
    expect(option.radar.indicator[0].name).toBe('｛evil|injected｝');
    expect(option.radar.indicator[0].name).not.toMatch(/[{}]/);
    expect(option.series[0].name).not.toMatch(/[{}]/);

    const tooltip = option.tooltip.formatter({
      seriesName: option.series[0].name,
      name: option.series[0].name,
      data: option.series[0].data[0]
    });
    expect(tooltip).not.toMatch(/[{}]/);
    expect(tooltip).toContain('未测');
  });
});
