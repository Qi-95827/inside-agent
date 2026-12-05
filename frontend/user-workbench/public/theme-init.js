/*
 * 首屏防闪白初始化（V9 Phase 3A）。
 *
 * 必须在 <head> 中以同源同步脚本执行、且早于任何样式与 React 挂载：只有这样才能在
 * 浏览器首次绘制前就确定 `data-wb-theme`，避免暗色用户刷新时先闪一帧白底。
 *
 * 约束：
 * - 零 inline script、零外网依赖，天然兼容将来严格的 `script-src 'self'`；
 * - 只读 `wb.ui.themeMode` 一个键，非法值一律回退 `system`；
 * - 这里的两个表面色必须与 `src/theme/palettes.ts` 的 `canvas` 一致，
 *   由 `src/theme/themeInit.test.ts` 做静态一致性校验，防止两处漂移。
 */
(function () {
  var STORAGE_KEY = 'wb.ui.themeMode';
  var CANVAS_LIGHT = '#F8F9FA';
  var CANVAS_DARK = '#14171A';
  var resolved = 'light';
  try {
    var stored = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch (storageError) {
      stored = null;
    }
    var preferDark = false;
    try {
      preferDark =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches === true;
    } catch (mediaError) {
      preferDark = false;
    }
    // 除显式 light/dark 外，任何缺失、system 或被篡改的非法值均按 system 跟随系统偏好，与 ThemeModeProvider 一致。
    var dark = stored === 'dark' || (stored !== 'light' && preferDark);
    resolved = dark ? 'dark' : 'light';
    var root = document.documentElement;
    root.setAttribute('data-wb-theme', resolved);
    root.style.colorScheme = resolved;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? CANVAS_DARK : CANVAS_LIGHT);
  } catch (error) {
    /* 任何异常都不得阻塞首屏：保持浏览器默认浅色即可，React 挂载后会再次校正。 */
  }
})();
