/**
 * 「减少动态效果」偏好 Hook（V9 Phase 3B / 3C 共用）。
 *
 * <p>直接订阅 `(prefers-reduced-motion: reduce)`，而不是从 `motion` 再导出一层：
 * ECharts、SVG 光点与 React Flow 的 `setCenter` 都属于非 `motion` 通道，
 * 需要读取同一个真实系统偏好，才能与 `MotionConfig reducedMotion="user"` 保持一致。
 */

import { useEffect, useState } from 'react';

/** 系统「减少动态效果」媒体查询。 */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches === true;
}

/**
 * 返回当前是否要求减少动态效果；系统设置变化时自动更新。
 *
 * <p>首帧同步读取真实值，避免先播一段动画再降级。
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readPreference);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    setReduced(query.matches === true);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches === true);
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    }
    // 旧版 Safari 只提供已废弃的 addListener。
    query.addListener(onChange);
    return () => query.removeListener(onChange);
  }, []);

  return reduced;
}

export default usePrefersReducedMotion;
