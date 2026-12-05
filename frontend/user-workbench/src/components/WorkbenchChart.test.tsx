/**
 * 统一图表封装生命周期与交互回传回归（V9 Phase 3B）。
 *
 * <p>不 mock `WorkbenchChart` 或 `WorkbenchChartImpl`；仅在真实 `echartsRegistry` 上对
 * `echarts.init` 做最小双替身（jsdom 无 Canvas 2D 实现），验证：
 * 1. 容器 0×0 时暂缓 `echarts.init`，等 `ResizeObserver` 报告非零尺寸后再初始化与 `setOption` + `resize`，
 *    卸载时 `dispose()` + `disconnect()`；
 * 2. `echarts.init` 抛错时展示无障碍降级提示（`role="status"` + `chart.unavailable`），绝不留下空白盒；
 * 3. `datazoom` 自由缩放事件经 `onDataZoom` 回传给真实 `ExecutionTimelinePanel`，随后点选 Span
 *    重绘焦点环时仍完整保持缩放视口，不重置回整窗。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WorkbenchChartImpl from './charts/WorkbenchChartImpl';
import type { EChartsType } from './charts/echartsRegistry';
import ExecutionTimelinePanel from '../features/checkpoints/ExecutionTimelinePanel';
import { runsApi } from '../api/runs';
import { I18nProvider } from '../i18n/I18nProvider';
import { setModuleLocale } from '../i18n';

const initMock = vi.hoisted(() => vi.fn());

vi.mock('./charts/echartsRegistry', () => ({
  echarts: {
    init: (...args: unknown[]) => initMock(...args)
  }
}));

interface FakeChart {
  on: ReturnType<typeof vi.fn>;
  setOption: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  dispatchAction: ReturnType<typeof vi.fn>;
  getOption: ReturnType<typeof vi.fn>;
  emit: (event: string, params?: unknown) => void;
}

function createFakeChart(zoomRange?: { startValue: number; endValue: number }): FakeChart {
  const listeners = new Map<string, Array<(params?: unknown) => void>>();
  let currentZoom = zoomRange ?? { startValue: 0, endValue: 100 };
  return {
    on: vi.fn((event: string, handler: (params?: unknown) => void) => {
      const bucket = listeners.get(event) ?? [];
      bucket.push(handler);
      listeners.set(event, bucket);
    }),
    setOption: vi.fn(),
    resize: vi.fn(),
    dispose: vi.fn(),
    dispatchAction: vi.fn(),
    getOption: vi.fn(() => ({ dataZoom: [currentZoom] })),
    emit(event: string, params?: unknown) {
      if (params && typeof params === 'object' && 'startValue' in params && 'endValue' in params) {
        const next = params as { startValue: number; endValue: number };
        currentZoom = { startValue: next.startValue, endValue: next.endValue };
      }
      for (const handler of listeners.get(event) ?? []) handler(params);
    }
  };
}

const BASE = 1764147600000;

describe('WorkbenchChartImpl 生命周期、降级与自由缩放回传', () => {
  let width = 0;
  let height = 0;
  let observers: Array<{ callback: ResizeObserverCallback; disconnect: ReturnType<typeof vi.fn> }> =
    [];
  let originalClientWidth: PropertyDescriptor | undefined;
  let originalClientHeight: PropertyDescriptor | undefined;

  beforeEach(() => {
    setModuleLocale('zh-CN');
    initMock.mockReset();
    width = 0;
    height = 0;
    observers = [];
    originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => width
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => height
    });

    class FakeResizeObserver {
      private record: { callback: ResizeObserverCallback; disconnect: ReturnType<typeof vi.fn> };

      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, disconnect: vi.fn() };
        observers.push(this.record);
      }

      observe() {}
      unobserve() {}
      disconnect() {
        this.record.disconnect();
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  });

  afterEach(() => {
    if (originalClientWidth) {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
    }
    if (originalClientHeight) {
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('0×0 容器暂缓初始化，ResizeObserver 报非零尺寸后再 init + setOption，卸载时 dispose + disconnect', () => {
    const fake = createFakeChart();
    initMock.mockReturnValue(fake as unknown as EChartsType);

    const { unmount } = render(
      <I18nProvider initialLocale="zh-CN">
        <WorkbenchChartImpl
          option={{ series: [{ type: 'line', data: [1, 2] }] }}
          height={220}
          ariaLabel="测试图"
          testId="deferred-chart"
        />
      </I18nProvider>
    );

    // 隐藏 Tab（0×0）：绝不提前 init。
    expect(initMock).not.toHaveBeenCalled();

    // 切回可见后 ResizeObserver 触发：完成初始化并下发首帧配置。
    width = 480;
    height = 220;
    act(() => {
      observers.forEach(entry => entry.callback([], {} as ResizeObserver));
    });
    expect(initMock).toHaveBeenCalledTimes(1);
    expect(fake.setOption).toHaveBeenCalledTimes(1);
    expect(fake.resize).toHaveBeenCalled();

    unmount();
    expect(fake.dispose).toHaveBeenCalledTimes(1);
    expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
  });

  it('echarts.init 抛错时展示可读的无障碍降级提示，绝不留下空白容器', () => {
    width = 480;
    height = 220;
    initMock.mockImplementation(() => {
      throw new Error('canvas unavailable');
    });

    render(
      <I18nProvider initialLocale="zh-CN">
        <WorkbenchChartImpl
          option={{ series: [] }}
          height={220}
          ariaLabel="降级图"
          testId="broken-chart"
        />
      </I18nProvider>
    );

    const fallback = screen.getByTestId('broken-chart-fallback');
    expect(fallback).toHaveAttribute('role', 'status');
    expect(fallback).toHaveAttribute('data-chart-state', 'fallback');
    expect(fallback.textContent?.trim().length).toBeGreaterThan(0);
    expect(screen.queryByTestId('broken-chart')).toBeNull();
  });

  it('甘特图自由 datazoom 后点击 Span 保持用户缩放视口，不重置回 0%–100%', async () => {
    width = 640;
    height = 260;
    const fake = createFakeChart({ startValue: BASE, endValue: BASE + 5000 });
    initMock.mockReturnValue(fake as unknown as EChartsType);
    vi.spyOn(runsApi, 'timeline').mockResolvedValue({
      schemaVersion: 1,
      runId: 'run-zoom',
      summary: {
        status: 'COMPLETED',
        elapsedMs: 5000,
        rounds: 1,
        tools: 1,
        totalNodes: 1,
        completedNodes: 1,
        modelCalls: 1,
        toolCalls: 1,
        inputTokens: 10,
        outputTokens: 20
      },
      spans: [
        {
          id: 'node:n1',
          kind: 'NODE',
          nodeId: 'n1',
          nodeKey: 'analyze',
          label: '分析',
          status: 'COMPLETED',
          startedAt: new Date(BASE).toISOString(),
          finishedAt: new Date(BASE + 2500).toISOString(),
          startMs: BASE,
          endMs: BASE + 2500,
          metrics: {}
        },
        {
          id: 'tool:t1',
          kind: 'TOOL',
          nodeId: 'n1',
          nodeKey: 'analyze',
          label: 'workspace_read',
          status: 'SUCCEEDED',
          startedAt: new Date(BASE + 2600).toISOString(),
          finishedAt: new Date(BASE + 5000).toISOString(),
          startMs: BASE + 2600,
          endMs: BASE + 5000,
          metrics: {}
        }
      ],
      limitations: []
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <ExecutionTimelinePanel runId="run-zoom" onOpenNode={() => {}} />
        </I18nProvider>
      </QueryClientProvider>
    );

    await screen.findByTestId('timeline-gantt');
    await waitFor(() => expect(fake.setOption).toHaveBeenCalled());

    // 模拟用户在 Canvas 内滚轮/拖拽底部滑块自由缩放到 [BASE + 1000, BASE + 3000]。
    act(() => {
      fake.emit('datazoom', { startValue: BASE + 1000, endValue: BASE + 3000 });
    });

    const frame = screen.getByTestId('timeline-chart-frame');
    expect(frame).toHaveAttribute('data-zoom-start', String(BASE + 1000));
    expect(frame).toHaveAttribute('data-zoom-end', String(BASE + 3000));

    // 点击 Span 触发选中焦点环重绘：最新 setOption 仍须保持缩放区间，绝不重置回整窗。
    fireEvent.click(screen.getByTestId('timeline-span-NODE'));
    expect(screen.getByTestId('timeline-span-NODE')).toHaveAttribute('data-selected', 'true');
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute(
      'data-zoom-start',
      String(BASE + 1000)
    );
    expect(screen.getByTestId('timeline-chart-frame')).toHaveAttribute(
      'data-zoom-end',
      String(BASE + 3000)
    );

    const lastOption = fake.setOption.mock.calls.at(-1)?.[0] as {
      dataZoom?: Array<{ startValue?: number; endValue?: number }>;
    };
    expect(lastOption?.dataZoom?.[0]?.startValue).toBe(BASE + 1000);
    expect(lastOption?.dataZoom?.[0]?.endValue).toBe(BASE + 3000);
  });
});
