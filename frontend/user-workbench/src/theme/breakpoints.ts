/** M3 全站统一断点：所有 <760px 的响应式判断都必须引用这里，禁止再写魔法数。 */
export const MOBILE_BREAKPOINT_PX = 760;

export const MOBILE_MEDIA_QUERY = `(max-width:${MOBILE_BREAKPOINT_PX - 1}px)`;
export const DESKTOP_MEDIA_QUERY = `(min-width:${MOBILE_BREAKPOINT_PX}px)`;

/** 供非 React 环境（测试、事件回调）复用同一断点。 */
export function isMobileViewport(width = typeof window === 'undefined' ? 1024 : window.innerWidth) {
  return width < MOBILE_BREAKPOINT_PX;
}
