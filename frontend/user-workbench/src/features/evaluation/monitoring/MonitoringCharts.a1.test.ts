import { describe, expect, it } from 'vitest';
import { buildTrendOption } from './MonitoringCharts';

describe('A1 趋势大盘缺失日不补 0', () => {
  it('duration 折线保留 null 并强制 connectNulls:false', () => {
    const option = buildTrendOption(
      [
        { bucketLabel: '12-01', avgDurationMs: 12 },
        { bucketLabel: '12-02', avgDurationMs: null },
        { bucketLabel: '12-03', avgDurationMs: 18 }
      ],
      'duration',
      undefined
    );
    const series = option.series[0] as { connectNulls?: boolean; data?: unknown[] };
    expect(series.connectNulls).toBe(false);
    expect(series.data).toEqual([12, null, 18]);
  });

  it('tokens 面积折线区分已观测 0 与无观测 null，并显示孤立零点', () => {
    const option = buildTrendOption(
      [
        {
          bucketLabel: '12-01',
          bucketStart: '2026-12-01T00:00:00Z',
          runCount: 1,
          successCount: 1,
          failedCount: 0,
          avgDurationMs: 1000,
          totalTokens: 0
        },
        {
          bucketLabel: '12-02',
          bucketStart: '2026-12-02T00:00:00Z',
          runCount: 0,
          successCount: 0,
          failedCount: 0,
          avgDurationMs: null,
          totalTokens: null
        },
        {
          bucketLabel: '12-03',
          bucketStart: '2026-12-03T00:00:00Z',
          runCount: 1,
          successCount: 1,
          failedCount: 0,
          avgDurationMs: 1500,
          totalTokens: 300
        }
      ],
      'tokens',
      undefined
    );
    const series = option.series[0] as {
      connectNulls?: boolean;
      showSymbol?: boolean;
      data?: unknown[];
    };
    expect(series.connectNulls).toBe(false);
    expect(series.showSymbol).toBe(true);
    expect(series.data).toEqual([0, null, 300]);
  });
});
