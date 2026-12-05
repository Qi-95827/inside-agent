import { Component, Suspense, lazy } from 'react';
import type { ReactNode } from 'react';
import { Box, Skeleton } from '@mui/material';
import type { EChartsCoreOption } from './charts/echartsRegistry';
import { useI18n } from '../i18n/I18nProvider';

/**
 * 统一图表薄封装（V9 Phase 3B）。
 *
 * <p>业务页面**只能**通过本组件使用 ECharts：
 * - 真正实现（含 `echarts.init`、ResizeObserver、主题联动）位于 `charts/WorkbenchChartImpl`，
 *   由 `React.lazy` 动态加载，配合 `manualChunks.charts` 拆成独立 `charts` chunk；
 * - 因此入口 `index` 与 `HomePage` 的静态依赖图里不会出现 `charts`，首屏 `/` 也不会下载它；
 * - 异步 chunk 失败或 Canvas 环境异常时，由错误边界就地降级为一行清晰文本，不影响页面其它区域。
 */
export interface WorkbenchChartProps {
  /** ECharts 配置项；严禁传入 HTML 字符串 `tooltip.formatter` 或外部图片 URL。 */
  option: EChartsCoreOption;
  height: number | string;
  minHeight?: number;
  ariaLabel: string;
  testId?: string;
  /** 点击/悬停图元回调（用于甘特点选 Span、环形图图例联动等）。 */
  onChartClick?: (params: unknown) => void;
  onMouseOver?: (params: unknown) => void;
  onMouseOut?: (params: unknown) => void;
  /** 外部高亮联动指令（如键盘聚焦或图例悬停驱动 Canvas 高亮）。 */
  highlightAction?: { seriesIndex?: number; dataIndex?: number } | null;
  /** 自由滚轮/滑块缩放区间变化回调：用于在后续更新选中态时保持用户当前缩放视口。 */
  onDataZoom?: (range: { startValue: number; endValue: number }) => void;
}

const WorkbenchChartImpl = lazy(() => import('./charts/WorkbenchChartImpl'));

interface ChartBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

/** 局部错误边界：图表崩溃只影响自己，不拖垮整页。 */
class ChartErrorBoundary extends Component<ChartBoundaryProps, { failed: boolean }> {
  constructor(props: ChartBoundaryProps) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function WorkbenchChart({
  height,
  minHeight,
  ariaLabel,
  testId = 'workbench-chart',
  option,
  onChartClick,
  onMouseOver,
  onMouseOut,
  highlightAction,
  onDataZoom
}: WorkbenchChartProps) {
  const { t } = useI18n();

  const fallback = (
    <Box
      role="status"
      data-testid={`${testId}-fallback`}
      sx={{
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

  return (
    <ChartErrorBoundary fallback={fallback}>
      <Suspense
        fallback={
          <Skeleton
            variant="rounded"
            animation={false}
            data-testid={`${testId}-loading`}
            aria-label={t('chart.loading')}
            sx={{ height, minHeight, borderRadius: 1.5 }}
          />
        }
      >
        <WorkbenchChartImpl
          option={option}
          height={height}
          minHeight={minHeight}
          ariaLabel={ariaLabel}
          testId={testId}
          onChartClick={onChartClick}
          onMouseOver={onMouseOver}
          onMouseOut={onMouseOut}
          highlightAction={highlightAction}
          onDataZoom={onDataZoom}
        />
      </Suspense>
    </ChartErrorBoundary>
  );
}
