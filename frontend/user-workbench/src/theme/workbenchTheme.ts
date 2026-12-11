/**
 * InsideAgent 工作台主题（V9 Phase 3A）。
 *
 * <p>基于 `@mui/material@9.5.0` 原生 CSS Variables 能力构建 Light / Dark 双色方案：
 * `createTheme({ cssVariables, colorSchemes })` 让 MUI 自身组件随 `[data-wb-theme]` 自动换肤，
 * 同时把业务语义令牌 `--wb-*` 注入 `:root`（浅色默认）与 `[data-wb-theme="dark"]`（深色覆盖），
 * 使 84 个消费 `googleTokens.*` 的组件零改动获得双主题能力。
 *
 * <p>几何气质按 `frontend/DESIGN.md §2.1` 收口：主/次按钮、图标按钮、分段开关与列表项按钮
 * 从 `9999` 大胶囊收紧到 `8px`；卡片 `12px`、输入框与菜单 `8~10px`、弹窗 `14px`；
 * 徽章标签 `7px`。全站数字统一 `tabular-nums`，避免实时跳数导致横向抖动。
 */

import { createTheme } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import {
  darkTokens,
  getSyntaxTokens,
  lightTokens,
  tokenDeclarations,
  type WorkbenchTokens
} from './palettes';

/** 单一主题模式存储键：MUI 与业务共用同一个键，避免 `mui-mode` 与业务键双份漂移。 */
export const THEME_MODE_STORAGE_KEY = 'wb.ui.themeMode';
/** 主题色元信息：供移动端地址栏与桌面窗口标题栏取色。 */
export const THEME_COLOR_META_NAME = 'theme-color';

/** 把语义令牌映射为 MUI 调色板（MUI 自身组件依赖它自动换肤）。 */
function paletteFromTokens(tokens: WorkbenchTokens) {
  return {
    primary: {
      main: tokens.primary,
      dark: tokens.primaryHover,
      light: tokens.primarySoft,
      contrastText: tokens.textOnAccent
    },
    secondary: { main: tokens.textSecondary },
    background: { default: tokens.canvas, paper: tokens.surface },
    text: {
      primary: tokens.text,
      secondary: tokens.textSecondary,
      disabled: tokens.textDisabled
    },
    divider: tokens.outline,
    success: { main: tokens.successFg, light: tokens.successBg, dark: tokens.successDeep },
    warning: { main: tokens.warningFg, light: tokens.warningBg, dark: tokens.warningDeepest },
    error: { main: tokens.errorFg, light: tokens.errorBg, dark: tokens.errorDeep },
    info: { main: tokens.infoFg, light: tokens.primarySofter, dark: tokens.primaryText },
    action: {
      hover: tokens.hover,
      selected: tokens.primarySofter,
      active: tokens.primary
    }
  };
}

/** 语法高亮变量声明：`:root` 与深色覆盖各自一套，`.wb-tok-*` 只消费变量。 */
function syntaxDeclarations(mode: 'light' | 'dark'): Record<string, string> {
  const syntax = getSyntaxTokens(mode) as unknown as Record<string, string>;
  return Object.fromEntries(
    Object.entries(syntax).map(([name, color]) => [`--wb-syn-${name}`, color])
  );
}

const lightVarDeclarations = tokenDeclarations('light');
const darkVarDeclarations = tokenDeclarations('dark');

/** 语义令牌注入声明：浅色写入 `:root`，深色通过 `[data-wb-theme="dark"]` 覆盖。 */
const themeVariableOverrides: Record<string, Record<string, string>> = {
  ':root': { ...lightVarDeclarations, ...syntaxDeclarations('light') },
  '[data-wb-theme="light"]': { ...lightVarDeclarations, ...syntaxDeclarations('light') },
  '[data-wb-theme="dark"]': { ...darkVarDeclarations, ...syntaxDeclarations('dark') }
};

/** 语法高亮类：只消费 `var(--wb-syn-*)`，业务代码禁止直接写色值。 */
const syntaxClassOverrides = Object.fromEntries(
  Object.keys(syntaxDeclarations('light')).map(variable => [
    `.wb-tok-${variable.replace('--wb-syn-', '')}`,
    { color: `var(${variable})` }
  ])
);

/** 代码字体栈：等宽系统字体，不引入外链字体。 */
const MONO_FONT =
  "'JetBrains Mono', 'Roboto Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, monospace";

/**
 * 工作台主题单例。
 *
 * <p>`defaultMode` 与持久化键由 `ThemeModeProvider` 在 `<ThemeProvider>` 上注入，
 * 这里只负责色方案、几何与组件默认值，保证主题对象本身可被单测直接断言。
 */
export const workbenchTheme: Theme = createTheme({
  cssVariables: {
    colorSchemeSelector: 'data-wb-theme',
    cssVarPrefix: 'wb-mui'
  },
  colorSchemes: {
    light: { palette: paletteFromTokens(lightTokens) },
    dark: { palette: paletteFromTokens(darkTokens) }
  },
  shape: { borderRadius: 12 },
  typography: {
    fontFamily:
      "'Google Sans Text', 'Inter', 'Roboto', 'Noto Sans SC', -apple-system, BlinkMacSystemFont, sans-serif",
    h4: { fontSize: 26, fontWeight: 500, lineHeight: 1.35, letterSpacing: '-0.01em' },
    h5: { fontSize: 22, fontWeight: 500, lineHeight: 1.4 },
    h6: { fontSize: 16, fontWeight: 500, lineHeight: 1.5 },
    subtitle1: { fontSize: 14, fontWeight: 600, lineHeight: 1.5 },
    subtitle2: { fontSize: 13, fontWeight: 600, lineHeight: 1.5 },
    body1: { fontSize: 14, fontWeight: 400, lineHeight: 1.55 },
    body2: { fontSize: 13, fontWeight: 400, lineHeight: 1.6 },
    caption: { fontSize: 12, fontWeight: 400, lineHeight: 1.5 },
    button: { textTransform: 'none', fontWeight: 500, fontSize: 14, letterSpacing: 0 },
    overline: { fontSize: 11, fontWeight: 500, letterSpacing: '0.06em' }
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        ...themeVariableOverrides,
        ...syntaxClassOverrides,
        // 液态玻璃唯一消费入口：业务组件只加类名，绝不内联 rgba / blur 数值。
        '.ia-glass': {
          backgroundColor: 'var(--ia-surface-glass)',
          border: '1px solid var(--ia-glass-border)',
          boxShadow:
            'inset 0 1px 0 var(--ia-glass-highlight), 0 0 0 1px rgba(var(--wb-shadow-rgb), 0.08), 0 8px 24px rgba(var(--wb-shadow-rgb), 0.10)',
          backdropFilter: 'blur(var(--ia-glass-blur-lg))',
          WebkitBackdropFilter: 'blur(var(--ia-glass-blur-lg))',
          backgroundImage: 'none'
        },
        '.ia-glass-subtle': {
          backgroundColor: 'var(--ia-surface-glass)',
          border: '1px solid var(--ia-glass-border)',
          boxShadow:
            'inset 0 1px 0 var(--ia-glass-highlight), 0 0 0 1px rgba(var(--wb-shadow-rgb), 0.07), 0 4px 14px rgba(var(--wb-shadow-rgb), 0.08)',
          backdropFilter: 'blur(var(--ia-glass-blur-sm))',
          WebkitBackdropFilter: 'blur(var(--ia-glass-blur-sm))',
          backgroundImage: 'none'
        },
        // 系统级「降低透明度」偏好：自动降级为不透明底并彻底关闭模糊，避免可读性受损。
        '@media (prefers-reduced-transparency: reduce)': {
          '.ia-glass, .ia-glass-subtle, [data-ia-glass]': {
            backgroundColor: 'var(--ia-surface-glass-solid)',
            backdropFilter: 'none',
            WebkitBackdropFilter: 'none'
          }
        },
        body: {
          backgroundColor: 'var(--wb-canvas)',
          color: 'var(--wb-text)',
          WebkitFontSmoothing: 'antialiased',
          // 全站数字等宽：计时器、耗时、Token、费用与百分比跳数不再横向抖动。
          fontVariantNumeric: 'tabular-nums'
        },
        'code, kbd, pre, samp': { fontFamily: MONO_FONT }
      }
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          borderRadius: 8,
          minHeight: 36,
          paddingInline: 18,
          textTransform: 'none',
          fontWeight: 500,
          boxShadow: 'none',
          '&.MuiButton-containedPrimary:hover': {
            backgroundColor: 'var(--wb-primary-hover)',
            boxShadow: 'none'
          }
        },
        sizeSmall: { minHeight: 30, paddingInline: 12, fontSize: 12.5 },
        outlined: { borderColor: 'var(--wb-outline-strong)' }
      }
    },
    MuiIconButton: {
      styleOverrides: {
        root: { borderRadius: 8, color: 'var(--wb-text-secondary)' },
        sizeSmall: { padding: 6 }
      }
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { backgroundImage: 'none' },
        rounded: { borderRadius: 12 }
      }
    },
    MuiCard: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: {
          border: '1px solid var(--wb-outline)',
          borderRadius: 12,
          backgroundImage: 'none'
        }
      }
    },
    MuiDialog: {
      styleOverrides: {
        paper: { borderRadius: 14, backgroundImage: 'none' }
      }
    },
    MuiDialogTitle: {
      styleOverrides: { root: { fontSize: 20, fontWeight: 500, padding: '22px 24px 10px' } }
    },
    MuiDialogContent: {
      styleOverrides: { root: { padding: '16px 24px' } }
    },
    MuiDialogActions: {
      styleOverrides: { root: { padding: '14px 20px 18px' } }
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          backgroundColor: 'var(--wb-surface)',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--wb-outline-strong)' },
          '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--wb-text-disabled)' },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
            borderColor: 'var(--wb-primary)',
            borderWidth: 2
          }
        }
      }
    },
    MuiInputLabel: {
      styleOverrides: { root: { fontSize: 14, color: 'var(--wb-text-secondary)' } }
    },
    MuiFormHelperText: {
      styleOverrides: { root: { marginLeft: 4, fontSize: 11.5 } }
    },
    MuiSelect: { styleOverrides: { select: { fontSize: 14 } } },
    MuiMenu: {
      styleOverrides: {
        paper: {
          backgroundColor: 'var(--wb-surface)',
          backgroundImage: 'none',
          borderRadius: 10,
          border: '1px solid var(--wb-outline)',
          boxShadow: 'var(--wb-shadow-md)',
          marginTop: 6
        }
      }
    },
    MuiMenuItem: {
      styleOverrides: { root: { fontSize: 13.5, marginInline: 6, borderRadius: 8 } }
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: 7, fontWeight: 500 },
        sizeSmall: { height: 24, fontSize: 11.5 },
        label: { paddingInline: 9 }
      }
    },
    MuiTabs: {
      styleOverrides: {
        indicator: { height: 3, borderRadius: '3px 3px 0 0' }
      }
    },
    MuiTab: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          fontSize: 13.5,
          fontWeight: 500,
          minHeight: 48,
          minWidth: 0,
          paddingInline: 14,
          color: 'var(--wb-text-secondary)',
          '&.Mui-selected': { color: 'var(--wb-info-fg)' }
        }
      }
    },
    MuiAccordion: {
      defaultProps: { disableGutters: true, elevation: 0 },
      styleOverrides: {
        root: {
          border: '1px solid var(--wb-outline)',
          borderRadius: 12,
          '&:before': { display: 'none' },
          '&.Mui-expanded': { margin: 0 }
        }
      }
    },
    MuiAccordionSummary: {
      styleOverrides: { root: { minHeight: 52, paddingInline: 18 } }
    },
    MuiAccordionDetails: {
      styleOverrides: { root: { padding: '0 18px 18px' } }
    },
    MuiAlert: {
      styleOverrides: {
        root: {
          borderRadius: 10,
          fontSize: 13,
          alignItems: 'flex-start',
          // MUI 在暗色下用 color-mix 推导标准态底色会偏近纯黑；这里用
          // 「标准 + 语义色」双类选择器（特异性 0,3,0）直接锁定主题令牌。
          '&.MuiAlert-standard.MuiAlert-colorInfo': {
            backgroundColor: 'var(--wb-primary-softer)',
            color: 'var(--wb-text)'
          },
          '&.MuiAlert-standard.MuiAlert-colorSuccess': {
            backgroundColor: 'var(--wb-success-bg)',
            color: 'var(--wb-text)'
          },
          '&.MuiAlert-standard.MuiAlert-colorWarning': {
            backgroundColor: 'var(--wb-warning-bg)',
            color: 'var(--wb-text)'
          },
          '&.MuiAlert-standard.MuiAlert-colorError': {
            backgroundColor: 'var(--wb-error-bg)',
            color: 'var(--wb-text)'
          }
        },
        message: { paddingTop: 1 }
      }
    },
    MuiAppBar: { defaultProps: { elevation: 0, color: 'inherit' } },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          backgroundColor: 'var(--wb-tooltip-bg)',
          color: 'var(--wb-tooltip-fg)',
          fontSize: 12,
          borderRadius: 8,
          padding: '6px 10px'
        }
      }
    },
    MuiTableCell: {
      styleOverrides: {
        root: {
          borderColor: 'var(--wb-outline)',
          fontSize: 13,
          paddingBlock: 12,
          fontVariantNumeric: 'tabular-nums'
        },
        head: {
          backgroundColor: 'var(--wb-canvas)',
          color: 'var(--wb-text-secondary)',
          fontSize: 12,
          fontWeight: 500
        }
      }
    },
    MuiToggleButtonGroup: {
      styleOverrides: {
        root: {
          backgroundColor: 'var(--wb-neutral-bg)',
          borderRadius: 8,
          padding: 3,
          gap: 2,
          '& .MuiToggleButtonGroup-grouped': {
            border: 0,
            borderRadius: '6px !important',
            margin: 0,
            paddingInline: 14,
            fontSize: 12.5,
            color: 'var(--wb-text-secondary)',
            '&.Mui-selected': {
              backgroundColor: 'var(--wb-surface)',
              color: 'var(--wb-primary-text)',
              boxShadow: 'var(--wb-shadow-sm)'
            },
            '&.Mui-selected:hover': { backgroundColor: 'var(--wb-surface)' }
          }
        }
      }
    },
    MuiToggleButton: { styleOverrides: { root: { textTransform: 'none' } } },
    MuiListItemButton: {
      styleOverrides: { root: { borderRadius: 8 } }
    },
    MuiSwitch: {
      styleOverrides: { root: { padding: 8 } }
    },
    MuiSkeleton: { defaultProps: { animation: 'wave' } },
    MuiLinearProgress: {
      styleOverrides: { root: { borderRadius: 9999, height: 6 } }
    },
    MuiDivider: { styleOverrides: { root: { borderColor: 'var(--wb-outline)' } } },
    MuiBadge: {
      styleOverrides: { dot: { minWidth: 8, height: 8, borderRadius: 4 } }
    }
  }
});

export default workbenchTheme;
