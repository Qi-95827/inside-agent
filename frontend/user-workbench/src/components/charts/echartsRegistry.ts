/**
 * ECharts 按需注册入口（V9 Phase 3B）。
 *
 * <p>全仓**唯一**允许 `import` `echarts/*` 的位置：只从 `echarts/core` 与各子入口引入
 * 实际用到的图表/组件/渲染器，再由 `echarts.use([...])` 注册，杜绝 `import * as echarts from 'echarts'`
 * 把整包（含地图、GL、额外图表）拖进构建产物。
 *
 * <p>静态守卫 `chartUsageGuard.test.ts` 会拦截其它生产源码对 `echarts` 的直接引用。
 */

import * as echarts from 'echarts/core';
import { BarChart, CustomChart, GaugeChart, LineChart, PieChart, RadarChart } from 'echarts/charts';
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

/** 最小注册集合：监控三图 + 评测雷达 + 甘特自定义图元。 */
echarts.use([
  BarChart,
  CustomChart,
  GaugeChart,
  LineChart,
  PieChart,
  RadarChart,
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
  CanvasRenderer
]);

export { echarts };
export type { EChartsCoreOption, EChartsType } from 'echarts/core';
