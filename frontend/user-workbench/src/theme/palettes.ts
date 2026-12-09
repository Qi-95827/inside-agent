/**
 * 双主题色彩唯一真理源（V9 Phase 3A）。
 *
 * <p>本文件是 `src/theme/**` 之外**唯一允许出现具体色值**的位置：所有业务组件只能消费
 * `var(--wb-*)` 语义变量或 `googleTokens.*` 令牌，不得再写十六进制色值。
 *
 * <p>三层职责严格分离：
 * - `WorkbenchTokens`：界面语义变量（表面 / 边框 / 文字 / 状态 / 画布 / 代码），由
 *   `workbenchTheme.ts` 注入为 `--wb-*` CSS 变量，供 Light / Dark 双主题自动翻转；
 * - `getChartPalette(mode)` / `getTimelinePalette(mode)`：Canvas 2D **无法解析** `var(...)`，
 *   ECharts 与自定义图元必须拿到真实解析色值，因此单独提供按模式解析的色板；
 * - `getDiagramPalette(mode)`：V8 架构图谱 SVG 的语义色调组，只替换颜色，不改目录数据。
 *
 * <p>对比度：正文与标签目标 `>= 4.5:1`，边框 / 状态图标 / 图表主色目标 `>= 3:1`，
 * 由 `src/theme/palettes.contrast.test.ts` 逐对校验，禁止靠肉眼估计。
 */

/** 外观模式：用户可选三态，解析后只可能是 Light 或 Dark。 */
export type ThemeMode = 'light' | 'dark';

/** 界面语义令牌。Light / Dark 必须键集合完全一致，缺键由类型系统阻断。 */
export interface WorkbenchTokens {
  // 表面与层级
  canvas: string;
  sidebar: string;
  surface: string;
  surfaceSubtle: string;
  surfaceElevated: string;
  overlayBg: string;
  hover: string;
  selectedSoft: string;
  // 边框与阴影
  outline: string;
  outlineStrong: string;
  outlineSoft: string;
  outlineSubtle: string;
  shadowSm: string;
  shadowMd: string;
  shadowFocus: string;
  scrim: string;
  // 文字
  text: string;
  textStrong: string;
  textSecondary: string;
  textDisabled: string;
  /** 强调底色上的文字：亮色实心蓝配白字，暗色实心蓝配深墨字。 */
  textOnAccent: string;
  /** 深色浮层（如 Tooltip）上的常白文字：不随主题翻转。 */
  textOnDark: string;
  link: string;
  // 主色族
  primary: string;
  primarySolid: string;
  primaryHover: string;
  primarySoft: string;
  primarySofter: string;
  primaryTint: string;
  primaryBorder: string;
  primaryBorderSoft: string;
  primaryDeep: string;
  primaryText: string;
  // 语义状态
  infoFg: string;
  successBg: string;
  successFg: string;
  successBorder: string;
  successAccent: string;
  successDeep: string;
  successTint: string;
  successSurface: string;
  warningBg: string;
  warningFg: string;
  warningBorder: string;
  warningBorderSoft: string;
  warningAccent: string;
  warningSoft: string;
  warningSurface: string;
  warningDeep: string;
  warningDeepest: string;
  errorBg: string;
  errorFg: string;
  errorBorder: string;
  errorBorderSoft: string;
  errorAccent: string;
  errorAccentSoft: string;
  errorSurface: string;
  errorTint: string;
  errorDeep: string;
  errorDeeper: string;
  purpleBg: string;
  purpleFg: string;
  purpleBorder: string;
  purpleBorderSoft: string;
  purpleAccent: string;
  purpleDeep: string;
  purpleSurface: string;
  purpleTint: string;
  neutralBg: string;
  neutralFg: string;
  neutralBorder: string;
  tealFg: string;
  // 画布与图谱
  gridDot: string;
  edgeDefault: string;
  edgeMuted: string;
  edgeActive: string;
  edgeRevision: string;
  nodeSurface: string;
  nodeBorder: string;
  // 代码补丁
  diffAddBg: string;
  diffDelBg: string;
  diffHunkBg: string;
  // 浮层与图表刻度
  tooltipBg: string;
  tooltipFg: string;
  chartAxis: string;
  chartSplit: string;
  // InsideAgent 液态玻璃（M1）：双主题语义字段，同时输出 --wb-* 与 --ia-*
  /** 半透明玻璃表面（Porcelain Light / Obsidian Dark）。 */
  surfaceGlass: string;
  /** reduced-transparency 降级后的不透明表面。 */
  surfaceGlassSolid: string;
  /** 玻璃描边（向内收的 1px 高光边界）。 */
  glassBorder: string;
  /** 顶部高光（1px 内阴影）。 */
  glassHighlight: string;
  /** 轻浮层模糊半径。 */
  glassBlurSm: string;
  /** 悬浮 Dock / 灵动岛模糊半径。 */
  glassBlurLg: string;
  /** 唯一主行动（CTA）底色与前景。 */
  ctaBg: string;
  ctaFg: string;
  /** InsideAgent 强调色（正文/图标）与其柔底。 */
  accentMain: string;
  accentSoft: string;
  /** 半透明阴影基色（RGB 三元组，供 `rgba(var(--wb-shadow-rgb), α)` 使用）。 */
  shadowRgb: string;
  /** 主色基色（RGB 三元组，供半透明渐变与聚焦光晕使用）。 */
  primaryRgb: string;
  /** 错误色基色（RGB 三元组，供危险操作光晕使用）。 */
  errorRgb: string;
  // 品牌色：Logo 四色不随主题变化，保证品牌识别稳定
  brandBlue: string;
  brandGreen: string;
  brandYellow: string;
  brandRed: string;
}

/**
 * Light 语义令牌。
 *
 * <p>取值沿用 Phase 0~2 既有 Material 色阶，保证既有页面视觉零突变；
 * 仅把「实心强调底」从 `#1A73E8` 收深到 `#1765CC`，使白字对比度达到 AA。
 */
export const lightTokens: WorkbenchTokens = {
  canvas: '#F8F9FA',
  sidebar: '#F0F4F9',
  surface: '#FFFFFF',
  surfaceSubtle: '#FAFAFA',
  surfaceElevated: '#FFFFFF',
  overlayBg: 'rgba(255, 255, 255, 0.92)',
  hover: '#F1F3F4',
  selectedSoft: '#E8F0FE',

  outline: '#E0E3E7',
  outlineStrong: '#DADCE0',
  outlineSoft: '#EDEFF2',
  outlineSubtle: '#F1F3F4',
  shadowSm: '0 1px 3px rgba(60, 64, 67, 0.16)',
  shadowMd: '0 6px 22px rgba(60, 64, 67, 0.16)',
  shadowFocus: '0 0 0 3px rgba(26, 115, 232, 0.18)',
  scrim: 'rgba(32, 33, 36, 0.32)',

  text: '#1F1F1F',
  textStrong: '#202124',
  textSecondary: '#5F6368',
  textDisabled: '#9AA0A6',
  textOnAccent: '#FFFFFF',
  textOnDark: '#FFFFFF',
  link: '#1967D2',

  primary: '#1967D2',
  primarySolid: '#1765CC',
  primaryHover: '#174EA6',
  primarySoft: '#D3E3FD',
  primarySofter: '#E8F0FE',
  primaryTint: '#F6F9FF',
  primaryBorder: '#AECBFA',
  primaryBorderSoft: '#D2E3FC',
  primaryDeep: '#174EA6',
  primaryText: '#041E49',

  infoFg: '#1967D2',

  successBg: '#E6F4EA',
  successFg: '#137333',
  successBorder: '#CEEAD6',
  successAccent: '#34A853',
  successDeep: '#0B8043',
  successTint: '#F3FAF5',
  successSurface: '#F6FBF7',

  warningBg: '#FEF7E0',
  warningFg: '#A15700',
  warningBorder: '#FDE293',
  warningBorderSoft: '#FEEFC3',
  warningAccent: '#C26400',
  warningSoft: '#F9AB00',
  warningSurface: '#FFFBF0',
  warningDeep: '#E37400',
  warningDeepest: '#8A5A00',

  errorBg: '#FCE8E6',
  errorFg: '#C5221F',
  errorBorder: '#F2B8B5',
  errorBorderSoft: '#F6C7C4',
  errorAccent: '#D93025',
  errorAccentSoft: '#EA4335',
  errorSurface: '#FEF6F5',
  errorTint: '#FEF7F7',
  errorDeep: '#A50E0E',
  errorDeeper: '#8C1D18',

  purpleBg: '#F3E8FD',
  purpleFg: '#681DA8',
  purpleBorder: '#D7AEFB',
  purpleBorderSoft: '#E4C7FB',
  purpleAccent: '#8430CE',
  purpleDeep: '#7627BB',
  purpleSurface: '#FAF5FF',
  purpleTint: '#E9D5FB',

  neutralBg: '#F1F3F4',
  neutralFg: '#5F6368',
  neutralBorder: '#E0E3E7',
  tealFg: '#12A4A4',

  gridDot: '#D5DBE3',
  edgeDefault: '#B6C2D2',
  edgeMuted: '#9DB3C8',
  edgeActive: '#1967D2',
  edgeRevision: '#B06000',
  nodeSurface: '#FFFFFF',
  nodeBorder: '#B6C2D2',

  diffAddBg: 'rgba(52, 168, 83, 0.12)',
  diffDelBg: 'rgba(197, 34, 31, 0.12)',
  diffHunkBg: 'rgba(25, 103, 210, 0.10)',

  tooltipBg: '#3C4043',
  tooltipFg: '#FFFFFF',
  chartAxis: '#5F6368',
  chartSplit: '#E0E3E7',
  // Porcelain Light 液态玻璃：白瓷半透明表面 + 内收高光，不使用霓虹与重投影。
  surfaceGlass: 'rgba(255, 255, 255, 0.72)',
  surfaceGlassSolid: '#F4F5F8',
  glassBorder: 'rgba(255, 255, 255, 0.78)',
  glassHighlight: 'rgba(255, 255, 255, 0.92)',
  glassBlurSm: '10px',
  glassBlurLg: '22px',
  ctaBg: '#1765CC',
  ctaFg: '#FFFFFF',
  accentMain: '#1967D2',
  accentSoft: '#E8F0FE',
  shadowRgb: '60, 64, 67',
  primaryRgb: '25, 103, 210',
  errorRgb: '197, 34, 31',

  brandBlue: '#1A73E8',
  brandGreen: '#34A853',
  brandYellow: '#FBBC04',
  brandRed: '#EA4335'
};

/**
 * Dark 语义令牌：低饱和深炭灰工作台色阶。
 *
 * <p>不使用纯黑与霓虹发光：画布 `#14171A`、纸面 `#1D2126`、浮层 `#23272D` 三档低对比分层，
 * 正文 `#E8EAED` 保证在最小表面色上仍 `>= 12:1`；强调色改用 Material 深色模式蓝 `#8AB4F8`，
 * 实心强调底 `#4C8DF6` 配深墨字 `#0B1B33`，避免白字在亮蓝上糊成一片。
 */
export const darkTokens: WorkbenchTokens = {
  canvas: '#14171A',
  sidebar: '#181C20',
  surface: '#1D2126',
  surfaceSubtle: '#23272D',
  surfaceElevated: '#282D33',
  overlayBg: 'rgba(20, 23, 26, 0.92)',
  hover: '#262C33',
  selectedSoft: '#1E2C3F',

  outline: '#333A42',
  outlineStrong: '#454E58',
  outlineSoft: '#262C33',
  outlineSubtle: '#232930',
  shadowSm: '0 1px 3px rgba(0, 0, 0, 0.5)',
  shadowMd: '0 6px 22px rgba(0, 0, 0, 0.55)',
  shadowFocus: '0 0 0 3px rgba(138, 180, 248, 0.28)',
  scrim: 'rgba(0, 0, 0, 0.56)',

  text: '#E8EAED',
  textStrong: '#F1F3F4',
  textSecondary: '#A8B0B9',
  textDisabled: '#7C848D',
  textOnAccent: '#0B1B33',
  textOnDark: '#FFFFFF',
  link: '#8AB4F8',

  primary: '#8AB4F8',
  primarySolid: '#4C8DF6',
  primaryHover: '#A8C7FA',
  primarySoft: '#2C3E55',
  primarySofter: '#1F2B3A',
  primaryTint: '#1B2330',
  primaryBorder: '#3E5A7E',
  primaryBorderSoft: '#34496A',
  primaryDeep: '#A8C7FA',
  primaryText: '#D3E3FD',

  infoFg: '#8AB4F8',

  successBg: '#16301F',
  successFg: '#7BD88F',
  successBorder: '#2B5138',
  successAccent: '#81C995',
  successDeep: '#6DD58C',
  successTint: '#16211A',
  successSurface: '#16241C',

  warningBg: '#332A12',
  warningFg: '#FDD663',
  warningBorder: '#5A4A1E',
  warningBorderSoft: '#4A3D18',
  warningAccent: '#FDD663',
  warningSoft: '#F9AB00',
  warningSurface: '#241E10',
  warningDeep: '#F2B95C',
  warningDeepest: '#FDE293',

  errorBg: '#3A1D1B',
  errorFg: '#F28B82',
  errorBorder: '#5E2B27',
  errorBorderSoft: '#4C2421',
  errorAccent: '#F28B82',
  errorAccentSoft: '#F6AEA9',
  errorSurface: '#241614',
  errorTint: '#2A1715',
  errorDeep: '#F6AEA9',
  errorDeeper: '#F9C6C2',

  purpleBg: '#2C2140',
  purpleFg: '#D7AEFB',
  purpleBorder: '#4A3568',
  purpleBorderSoft: '#3D2C55',
  purpleAccent: '#D7AEFB',
  purpleDeep: '#E3C8FB',
  purpleSurface: '#221B2E',
  purpleTint: '#3A2A52',

  neutralBg: '#262B31',
  neutralFg: '#A8B0B9',
  neutralBorder: '#333A42',
  tealFg: '#5FD4D4',

  gridDot: '#3A414A',
  edgeDefault: '#4A535E',
  edgeMuted: '#5B6672',
  edgeActive: '#8AB4F8',
  edgeRevision: '#FDD663',
  nodeSurface: '#1D2126',
  nodeBorder: '#454E58',

  diffAddBg: 'rgba(129, 201, 149, 0.16)',
  diffDelBg: 'rgba(242, 139, 130, 0.16)',
  diffHunkBg: 'rgba(138, 180, 248, 0.14)',

  tooltipBg: '#2D3238',
  tooltipFg: '#E8EAED',
  chartAxis: '#A8B0B9',
  chartSplit: '#333A42',
  // Obsidian Dark 液态玻璃：深墨半透明表面，靠 1px 高光描边分层，不靠发光。
  surfaceGlass: 'rgba(18, 22, 31, 0.72)',
  surfaceGlassSolid: '#131722',
  glassBorder: 'rgba(255, 255, 255, 0.10)',
  glassHighlight: 'rgba(255, 255, 255, 0.14)',
  glassBlurSm: '10px',
  glassBlurLg: '22px',
  ctaBg: '#4C8DF6',
  ctaFg: '#0B1B33',
  accentMain: '#8AB4F8',
  accentSoft: '#1F2B3A',
  shadowRgb: '0, 0, 0',
  primaryRgb: '138, 180, 248',
  errorRgb: '242, 139, 130',

  brandBlue: '#1A73E8',
  brandGreen: '#34A853',
  brandYellow: '#FBBC04',
  brandRed: '#EA4335'
};

/** 语法高亮令牌（供 Markdown 与 CodeMirror 共用）。 */
export interface SyntaxTokens {
  keyword: string;
  string: string;
  number: string;
  comment: string;
  function: string;
  class: string;
  property: string;
  tag: string;
  punctuation: string;
  regex: string;
  builtin: string;
  namespace: string;
  deleted: string;
  inserted: string;
  plain: string;
}

/** Light 语法高亮：与 Phase 2B 既有取值完全一致，保证 Markdown 高亮零回归。 */
export const lightSyntax: SyntaxTokens = {
  keyword: lightTokens.primary,
  string: lightTokens.successFg,
  number: lightTokens.warningFg,
  comment: '#6B7075',
  function: lightTokens.infoFg,
  class: lightTokens.primaryText,
  property: lightTokens.textSecondary,
  tag: lightTokens.errorFg,
  punctuation: lightTokens.textSecondary,
  regex: lightTokens.warningFg,
  builtin: lightTokens.infoFg,
  namespace: lightTokens.textSecondary,
  deleted: lightTokens.errorFg,
  inserted: lightTokens.successFg,
  plain: lightTokens.text
};

/** Dark 语法高亮：在深炭灰底上提升亮度，避免灰底灰字的低对比。 */
export const darkSyntax: SyntaxTokens = {
  keyword: '#8AB4F8',
  string: '#7BD88F',
  number: '#FDD663',
  comment: '#8A929B',
  function: '#8AB4F8',
  class: '#D3E3FD',
  property: '#A8B0B9',
  tag: '#F28B82',
  punctuation: '#A8B0B9',
  regex: '#FDD663',
  builtin: '#8AB4F8',
  namespace: '#A8B0B9',
  deleted: '#F28B82',
  inserted: '#7BD88F',
  plain: '#E8EAED'
};

/** 按解析后的模式取界面令牌。 */
export function getResolvedTokens(mode: ThemeMode): WorkbenchTokens {
  return mode === 'dark' ? darkTokens : lightTokens;
}

/** 按解析后的模式取语法高亮令牌。 */
export function getSyntaxTokens(mode: ThemeMode): SyntaxTokens {
  return mode === 'dark' ? darkSyntax : lightSyntax;
}

/**
 * 图表色板：Canvas 2D 只接受真实色值，禁止传入 `var(...)`。
 *
 * <p>键集合与 Phase 2 既有 `CHART_COLORS` 保持同名同义，`MonitoringPanel.jsx` 的 5 处引用零改动。
 */
export interface ChartPalette {
  primary: string;
  primarySoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  error: string;
  errorSoft: string;
  neutral: string;
  neutralSoft: string;
  purple: string;
  teal: string;
  orange: string;
  /** 坐标轴线与刻度文字。 */
  axis: string;
  /** 网格分隔线。 */
  splitLine: string;
  /** 富文本 Tooltip 底色与文字。 */
  tooltipBg: string;
  tooltipFg: string;
  /** 多系列默认轮转色（雷达 A/B、环形分布）。 */
  series: string[];
}

const lightChartPalette: ChartPalette = {
  primary: '#1A73E8',
  primarySoft: '#D3E3FD',
  success: '#137333',
  successSoft: '#CEEAD6',
  warning: '#B06000',
  warningSoft: '#FEEFC3',
  error: '#C5221F',
  errorSoft: '#F6C7C4',
  neutral: '#9AA0A6',
  neutralSoft: '#E8EAED',
  purple: '#7627BB',
  teal: '#0B8043',
  orange: '#E37400',
  axis: '#5F6368',
  splitLine: '#E0E3E7',
  tooltipBg: '#3C4043',
  tooltipFg: '#FFFFFF',
  series: ['#1A73E8', '#B3261E', '#34A853', '#F9AB00', '#8430CE', '#12A4A4']
};

const darkChartPalette: ChartPalette = {
  primary: '#8AB4F8',
  primarySoft: '#2C3E55',
  success: '#7BD88F',
  successSoft: '#2B5138',
  warning: '#FDD663',
  warningSoft: '#4A3D18',
  error: '#F28B82',
  errorSoft: '#4C2421',
  neutral: '#A8B0B9',
  neutralSoft: '#333A42',
  purple: '#D7AEFB',
  teal: '#5FD4D4',
  orange: '#F2B95C',
  axis: '#A8B0B9',
  splitLine: '#333A42',
  tooltipBg: '#2D3238',
  tooltipFg: '#E8EAED',
  series: ['#8AB4F8', '#F28B82', '#81C995', '#FDD663', '#D7AEFB', '#5FD4D4']
};

/** 按解析后的模式取图表色板（真实色值，可直接交给 Canvas 2D）。 */
export function getChartPalette(mode: ThemeMode): ChartPalette {
  return mode === 'dark' ? darkChartPalette : lightChartPalette;
}

/** 甘特时间轴泳道种类：与后端 Span kind 一一对应。 */
export type TimelineLane =
  'NODE' | 'ATTEMPT' | 'MODEL' | 'TOOL' | 'APPROVAL' | 'COMPACTION' | 'CHECKPOINT';

/** 甘特时间轴色板：每条泳道一个主色，选中态共享高亮色。 */
export interface TimelinePalette {
  lanes: Record<TimelineLane, string>;
  laneSoft: Record<TimelineLane, string>;
  axis: string;
  grid: string;
  instant: string;
  focus: string;
  label: string;
}

const lightTimelinePalette: TimelinePalette = {
  lanes: {
    NODE: '#1A73E8',
    ATTEMPT: '#8430CE',
    MODEL: '#12A4A4',
    TOOL: '#E8710A',
    APPROVAL: '#F9AB00',
    COMPACTION: '#7627BB',
    CHECKPOINT: '#5F6368'
  },
  laneSoft: {
    NODE: '#E8F0FE',
    ATTEMPT: '#F3E8FD',
    MODEL: '#E3F6F6',
    TOOL: '#FEF7E0',
    APPROVAL: '#FEF7E0',
    COMPACTION: '#F3E8FD',
    CHECKPOINT: '#F1F3F4'
  },
  axis: '#5F6368',
  grid: '#E0E3E7',
  instant: '#B06000',
  focus: '#041E49',
  label: '#1F1F1F'
};

const darkTimelinePalette: TimelinePalette = {
  lanes: {
    NODE: '#8AB4F8',
    ATTEMPT: '#D7AEFB',
    MODEL: '#5FD4D4',
    TOOL: '#F2B95C',
    APPROVAL: '#FDD663',
    COMPACTION: '#D7AEFB',
    CHECKPOINT: '#A8B0B9'
  },
  laneSoft: {
    NODE: '#2C3E55',
    ATTEMPT: '#3D2C55',
    MODEL: '#173C3C',
    TOOL: '#4A3D18',
    APPROVAL: '#4A3D18',
    COMPACTION: '#3D2C55',
    CHECKPOINT: '#333A42'
  },
  axis: '#A8B0B9',
  grid: '#333A42',
  instant: '#FDD663',
  focus: '#D3E3FD',
  label: '#E8EAED'
};

/** 按解析后的模式取甘特色板。 */
export function getTimelinePalette(mode: ThemeMode): TimelinePalette {
  return mode === 'dark' ? darkTimelinePalette : lightTimelinePalette;
}

/** 图谱语义色调（V8 架构图谱 / 工作流画布共用）。 */
export interface DiagramTone {
  accent: string;
  soft: string;
  border: string;
  text: string;
  surface: string;
}

/** 图谱色调组：六种语义色，仅替换颜色，不触碰目录数据与锚点。 */
export interface DiagramPalette {
  blue: DiagramTone;
  green: DiagramTone;
  amber: DiagramTone;
  purple: DiagramTone;
  red: DiagramTone;
  gray: DiagramTone;
  grid: string;
  label: string;
  arrow: string;
  shadow: string;
}

const lightDiagramPalette: DiagramPalette = {
  blue: {
    accent: '#1A73E8',
    soft: '#E8F0FE',
    border: '#AECBFA',
    text: '#174EA6',
    surface: '#F5F9FF'
  },
  green: {
    accent: '#1E8E3E',
    soft: '#E6F4EA',
    border: '#A8DAB5',
    text: '#137333',
    surface: '#F3FAF5'
  },
  amber: {
    accent: '#E37400',
    soft: '#FEF7E0',
    border: '#FDE293',
    text: '#A85700',
    surface: '#FFFBF0'
  },
  purple: {
    accent: '#8430CE',
    soft: '#F3E8FD',
    border: '#D7AEFB',
    text: '#681DA8',
    surface: '#FAF5FF'
  },
  red: {
    accent: '#D93025',
    soft: '#FCE8E6',
    border: '#F6AEA9',
    text: '#A50E0E',
    surface: '#FEF6F5'
  },
  gray: {
    accent: '#5F6368',
    soft: '#F1F3F4',
    border: '#DADCE0',
    text: '#3C4043',
    surface: '#FAFAFA'
  },
  grid: '#DCE3EC',
  label: '#5F6368',
  arrow: '#7B8794',
  shadow: '#1F2937'
};

const darkDiagramPalette: DiagramPalette = {
  blue: {
    accent: '#8AB4F8',
    soft: '#1F2B3A',
    border: '#3E5A7E',
    text: '#D3E3FD',
    surface: '#1A2230'
  },
  green: {
    accent: '#81C995',
    soft: '#16301F',
    border: '#2B5138',
    text: '#CEEAD6',
    surface: '#16241C'
  },
  amber: {
    accent: '#F2B95C',
    soft: '#332A12',
    border: '#5A4A1E',
    text: '#FDE293',
    surface: '#241E10'
  },
  purple: {
    accent: '#D7AEFB',
    soft: '#2C2140',
    border: '#4A3568',
    text: '#E3C8FB',
    surface: '#221B2E'
  },
  red: {
    accent: '#F28B82',
    soft: '#3A1D1B',
    border: '#5E2B27',
    text: '#F6AEA9',
    surface: '#241614'
  },
  gray: {
    accent: '#A8B0B9',
    soft: '#262B31',
    border: '#454E58',
    text: '#C4CAD1',
    surface: '#1D2126'
  },
  grid: '#3A414A',
  label: '#A8B0B9',
  arrow: '#5B6672',
  shadow: '#000000'
};

/** 按解析后的模式取图谱色板。 */
export function getDiagramPalette(mode: ThemeMode): DiagramPalette {
  return mode === 'dark' ? darkDiagramPalette : lightDiagramPalette;
}

/** 令牌键 → CSS 自定义属性名（`surfaceSubtle` → `--wb-surface-subtle`）。 */
export function cssVarName(key: string): string {
  return `--wb-${key.replace(/[A-Z]/g, match => `-${match.toLowerCase()}`)}`;
}

/** InsideAgent 令牌前缀：同一份语义值双轨输出，旧页面消费 `--wb-*`，新组件消费 `--ia-*`。 */
export function iaVarName(key: string): string {
  return `--ia-${key.replace(/[A-Z]/g, match => `-${match.toLowerCase()}`)}`;
}

/**
 * 令牌对象 → `--wb-*` + `--ia-*` 双轨声明表，供主题注入 `:root` 与 `[data-wb-theme="dark"]`。
 *
 * <p>双轨同源保证 Light / Dark 切换时两套变量永不漂移；新组件只消费 `var(--ia-*)`，无需感知旧命名。
 */
export function tokenDeclarations(mode: ThemeMode): Record<string, string> {
  const tokens = getResolvedTokens(mode) as unknown as Record<string, string>;
  const declarations: Record<string, string> = {};
  for (const [key, value] of Object.entries(tokens)) {
    declarations[cssVarName(key)] = value;
    declarations[iaVarName(key)] = value;
  }
  return declarations;
}

/** 解析 `#rgb` / `#rrggbb` 为 0~255 三元组；非法输入返回 null（测试与对比度校核专用）。 */
export function parseHexColor(value: string): [number, number, number] | null {
  const match = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.exec(value.trim());
  if (!match) return null;
  const raw = match[1];
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map(char => char + char)
          .join('')
      : raw;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16)
  ];
}

/** 相对亮度（WCAG 2.1 定义）；非十六进制输入直接抛错，避免静默放过。 */
export function relativeLuminance(color: string): number {
  const rgb = parseHexColor(color);
  if (!rgb) throw new Error(`需要十六进制色值才能计算对比度：${color}`);
  const [r, g, b] = rgb.map(channel => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 两色对比度（1 ~ 21）；用于把「AA 校核」变成可执行断言而不是口头承诺。 */
export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}
