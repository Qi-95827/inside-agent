import type { Transition } from 'motion/react';

/**
 * 克制动效预设（Step 2C）。
 *
 * <p>桌面工作台的过渡只服务于「层级变化可被感知」，不做表演：
 * - 时长锁在 `0.14s ~ 0.22s`，与 MUI 既有 150ms 过渡同一量级；
 * - 位移只有 `4px / 8px` 两档，平稳 ease-out，**没有弹跳、没有缩放**；
 * - 严禁把这些预设挂到高频 SSE 正文的逐字节点上，只用于容器级显隐与指示条。
 */
export const DURATION_FAST = 0.14;
export const DURATION_BASE = 0.18;
export const DURATION_SLOW = 0.22;

/** 轻微位移：用于卡片/条目的进入与离开。 */
export const OFFSET_SM = 4;
/** 稍大位移：仅用于整块面板级过渡。 */
export const OFFSET_MD = 8;

/** 快速过渡：指示条滑动、轻量显隐。 */
export const fastTransition: Transition = { duration: DURATION_FAST, ease: 'easeOut' };
/** 标准过渡：折叠面板、卡片列表增删。 */
export const baseTransition: Transition = { duration: DURATION_BASE, ease: 'easeOut' };
/** 稍慢过渡：整块区域展开。 */
export const slowTransition: Transition = { duration: DURATION_SLOW, ease: 'easeOut' };

/** 淡入 + 轻微上移：列表项/swimlane 卡片显隐。 */
export const fadeSlideMotion = {
  initial: { opacity: 0, y: OFFSET_SM },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: OFFSET_SM }
} as const;

/** 高度 + 透明度：折叠区展开/收起（内容高度由库自动测量）。 */
export const collapseMotion = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1 },
  exit: { height: 0, opacity: 0 }
} as const;

/** 滑动指示条：只改位置与尺寸，不动颜色以免主题切换时闪色。 */
export const indicatorTransition: Transition = { duration: DURATION_BASE, ease: 'easeOut' };

/** 折叠容器通用样式：裁剪溢出的高度动画，避免动画期间内容外溢。 */
export const collapseWrapperStyle = { overflow: 'hidden' } as const;
