/**
 * 兼容层：保留 Phase 0 以来的既有导入路径与导出形状（V9 Phase 3A）。
 *
 * <p>全仓 84 个文件通过 `import { googleTokens } from '.../theme/googleTheme'` 取色，
 * 这里不改变任何导入语句，只把令牌值从「固定十六进制」切换为「`--wb-*` 语义变量」：
 * 组件无需改动即可随 `[data-wb-theme]` 在 Light / Dark 之间自动翻转。
 *
 * <p>真正定义色值的唯一位置是 `src/theme/palettes.ts`（由本目录内的主题模块引用），
 * 本文件不得再出现具体色值。
 */

import workbenchTheme from './workbenchTheme';
import { lightSyntax } from './palettes';

/**
 * Google Material Design 3 语义令牌（全部指向 `--wb-*` CSS 变量）。
 *
 * <p>字体族保持原样：字体与色彩是两件事，切换主题不应改变排版字体。
 */
export const googleTokens = {
  canvas: 'var(--wb-canvas)',
  sidebar: 'var(--wb-sidebar)',
  surface: 'var(--wb-surface)',
  hover: 'var(--wb-hover)',
  outline: 'var(--wb-outline)',
  outlineStrong: 'var(--wb-outline-strong)',
  primary: 'var(--wb-primary)',
  primaryHover: 'var(--wb-primary-hover)',
  primarySoft: 'var(--wb-primary-soft)',
  primarySofter: 'var(--wb-primary-softer)',
  primaryText: 'var(--wb-primary-text)',
  text: 'var(--wb-text)',
  textSecondary: 'var(--wb-text-secondary)',
  textDisabled: 'var(--wb-text-disabled)',
  successBg: 'var(--wb-success-bg)',
  successFg: 'var(--wb-success-fg)',
  warningBg: 'var(--wb-warning-bg)',
  warningFg: 'var(--wb-warning-fg)',
  errorBg: 'var(--wb-error-bg)',
  errorFg: 'var(--wb-error-fg)',
  neutralBg: 'var(--wb-neutral-bg)',
  neutralFg: 'var(--wb-neutral-fg)',
  infoBg: 'var(--wb-primary-softer)',
  infoFg: 'var(--wb-info-fg)',
  font: "'Google Sans Text', 'Inter', 'Roboto', 'Noto Sans SC', -apple-system, BlinkMacSystemFont, sans-serif",
  mono: "'JetBrains Mono', 'Roboto Mono', 'Cascadia Code', monospace"
};

/**
 * 语法高亮语义令牌（Step 2B 契约，Phase 3A 扩展深色）。
 *
 * <p>值即浅色模式下 `:root` 注入的真实色值，深色模式由
 * `[data-wb-theme="dark"]` 覆盖同名 `--wb-syn-*` 变量；`.wb-tok-*` 类只消费变量。
 */
export const syntaxTokens = lightSyntax;

/** 工作台主题单例：`<ThemeModeProvider>` 内部使用同一对象。 */
export default workbenchTheme;
