import { useEffect, useMemo, useRef, useState } from 'react';
import { Box } from '@mui/material';
import type { WorkbenchChartProps } from '../WorkbenchChart';
import { echarts, type EChartsType } from './echartsRegistry';
import { sanitizeChartOption } from './chartSafety';
import { useThemeMode } from '../../theme/ThemeModeProvider';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import { useI18n } from '../../i18n/I18nProvider';

/**
 * 图表真实实现（懒加载，位于独立 `charts` chunk）。
 *
 * <p>生命周期不变量：
 * - 容器 `clientWidth === 0 || clientHeight === 0`（隐藏 Tab / 折叠面板）时**暂缓** `echarts.init`，
 *   等 `ResizeObserver` 观测到非零尺寸后再初始化并 `setOption` + `resize()`，切回 Tab 不会缩成 0 像素；
 * - 高频 resize 经 `requestAnimationFrame` 合并，卸载时同步 `cancelAnimationFrame`、
 *   `observer.disconnect()` 与 `chart.dispose()`，不泄漏 Canvas 句柄；
 * - `prefers-reduced-motion: reduce` 时强制 `animation: false`，关闭入场/更新/缩放过渡。
 *
 * <p>主题：Canvas 2D 无法解析 `var(--wb-*)`，色板由上层用 `getChartPalette(resolvedMode)` 解析后传入；
 * 本组件在 `resolvedMode` 变化时重新 `setOption`，保证坐标轴、网格、文字与 Tooltip 底色同步换肤。
 */
export default function WorkbenchChartImpl({
  option,
  height,
  minHeight,
  ariaLabel,
  testId = 'workbench-chart',
  onChartClick,
  onMouseOver,
  onMouseOut,
  highlightAction,
  onDataZoom
}: WorkbenchChartProps) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const frameRef = useRef<number | null>(null);
  const [failed, setFailed] = useState(false);
  const { resolvedMode } = useThemeMode();
  const reducedMotion = usePrefersReducedMotion();

  const safeOption = useMemo(() => sanitizeChartOption(option), [option]);
  const latestRef = useRef({ option: safeOption, reducedMotion });
  const handlersRef = useRef({ onChartClick, onMouseOver, onMouseOut, onDataZoom });
  handlersRef.current = { onChartClick, onMouseOver, onMouseOut, onDataZoom };

  // 初始化（只执行一次）：容器必须已有非零尺寸；未挂载成功则等 ResizeObserver 再试。
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let disposed = false;

    const applyLatest = (chart: EChartsType) => {
      const { option: latestOption, reducedMotion: reduce } = latestRef.current;
      chart.setOption(
        { ...latestOption, animation: reduce ? false : latestOption.animation },
        {
          notMerge: true,
          lazyUpdate: true
        }
      );
      chart.resize();
    };

    const ensureChart = (): EChartsType | null => {
      if (disposed) return null;
      if (chartRef.current) return chartRef.current;
      if (!host.clientWidth || !host.clientHeight) return null;
      try {
        const chart = echarts.init(host, undefined, { renderer: 'canvas' });
        chart.on('click', (params: unknown) => handlersRef.current.onChartClick?.(params));
        chart.on('mouseover', (params: unknown) => handlersRef.current.onMouseOver?.(params));
        chart.on('mouseout', (params: unknown) => handlersRef.current.onMouseOut?.(params));
        chart.on('datazoom', () => {
          const cb = handlersRef.current.onDataZoom;
          if (!cb) return;
          const current = chart.getOption() as {
            dataZoom?: Array<{ startValue?: unknown; endValue?: unknown }>;
          };
          const dz = Array.isArray(current?.dataZoom) ? current.dataZoom[0] : null;
          const startValue = Number(dz?.startValue);
          const endValue = Number(dz?.endValue);
          if (Number.isFinite(startValue) && Number.isFinite(endValue) && startValue < endValue) {
            cb({ startValue, endValue });
          }
        });
        chartRef.current = chart;
        applyLatest(chart);
        return chart;
      } catch {
        // Canvas 不可用（如无 GPU 的受限环境）：降级为文本提示，不抛给页面。
        setFailed(true);
        return null;
      }
    };

    const scheduleResize = () => {
      if (frameRef.current != null) return;
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        if (disposed) return;
        const chart = chartRef.current ?? ensureChart();
        chart?.resize();
      });
    };

    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            const chart = chartRef.current ?? ensureChart();
            if (chart) scheduleResize();
          });
    observer?.observe(host);
    ensureChart();

    return () => {
      disposed = true;
      observer?.disconnect();
      if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      chartRef.current?.dispose();
      chartRef.current = null;
    };
  }, []);

  // 配置 / 主题 / 动效偏好变化：只更新选项，不重建实例。
  useEffect(() => {
    latestRef.current = { option: safeOption, reducedMotion };
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(
      { ...safeOption, animation: reducedMotion ? false : safeOption.animation },
      { notMerge: true, lazyUpdate: true }
    );
  }, [safeOption, reducedMotion, resolvedMode]);

  // 外部高亮联动（键盘聚焦 / 图例悬停）：只派发动作，不重绘整图。
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.dispatchAction({ type: 'downplay', seriesIndex: 'all' });
    if (!highlightAction) return;
    chart.dispatchAction({
      type: 'highlight',
      seriesIndex: highlightAction.seriesIndex ?? 0,
      dataIndex: highlightAction.dataIndex ?? 0
    });
  }, [highlightAction]);

  if (failed) {
    return (
      <Box
        role="status"
        data-testid={`${testId}-fallback`}
        data-chart-state="fallback"
        sx={{
          width: '100%',
          height,
          minHeight,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          px: 1.5,
          border: '1px dashed var(--wb-outline-strong)',
          borderRadius: 1.5,
          color: 'var(--wb-text-secondary)',
          fontSize: 12.5,
          textAlign: 'center'
        }}
      >
        {t('chart.unavailable')}
      </Box>
    );
  }

  return (
    <Box
      ref={hostRef}
      role="img"
      aria-label={ariaLabel}
      data-testid={testId}
      data-chart-state="ready"
      sx={{ width: '100%', height, minHeight, position: 'relative', overflow: 'hidden' }}
    />
  );
}
