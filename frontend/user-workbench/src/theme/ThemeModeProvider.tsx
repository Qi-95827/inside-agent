/**
 * 三态主题提供者（V9 Phase 3A）。
 *
 * <p>唯一状态源是 MUI v9 `<ThemeProvider>` 的色方案上下文：`defaultMode="system"`、
 * 单一持久化键 `wb.ui.themeMode`、`disableTransitionOnChange` 消除切主题瞬间的全站过渡闪烁，
 * `noSsr` 让首帧就按真实偏好渲染。本组件在其上补三件事：
 * 1. 把 `mode / resolvedMode / setMode / cycleMode` 暴露成稳定的业务 Hook `useThemeMode()`；
 * 2. 同步 `<html data-wb-theme>`、`style.colorScheme` 与 `<meta name="theme-color">`；
 * 3. 提供 `localStorage` 读写容错（隐私模式、配额耗尽、手动写入非法值都回退 `'system'`）。
 */

import { createContext, useCallback, useContext, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { ThemeProvider, useColorScheme } from '@mui/material/styles';
import type { StorageManager } from '@mui/system/cssVars';
import workbenchTheme, { THEME_COLOR_META_NAME, THEME_MODE_STORAGE_KEY } from './workbenchTheme';
import { getResolvedTokens } from './palettes';

/** 用户可选外观模式：显式浅色、显式深色、跟随系统。 */
export type ThemeModeOption = 'light' | 'dark' | 'system';
/** 解析后的实际模式：只可能是浅色或深色。 */
export type ResolvedThemeMode = 'light' | 'dark';

export interface ThemeModeContextValue {
  mode: ThemeModeOption;
  resolvedMode: ResolvedThemeMode;
  setMode: (mode: ThemeModeOption) => void;
  /** 依次循环 light → dark → system，供顶栏单键切换。 */
  cycleMode: () => void;
}

const VALID_MODES: readonly ThemeModeOption[] = ['light', 'dark', 'system'];

/** 归一化任意输入：非法值一律回退 `'system'`，绝不把脏值传给 MUI。 */
export function normalizeThemeMode(value: unknown): ThemeModeOption {
  return VALID_MODES.includes(value as ThemeModeOption) ? (value as ThemeModeOption) : 'system';
}

/**
 * 安全存储管理器：`localStorage` 抛错时静默降级为纯内存态。
 *
 * <p>MUI v9 的 `StorageManager` 是「按键创建访问器」的工厂：每个键有独立的
 * `get(defaultValue) / set(value) / subscribe(handler)`。读取时额外校验业务键：
 * 被手动改成 `'ultra-dark'` 之类的非法值时返回默认值，让 MUI 回落到 `defaultMode`，
 * 而不是把非法值当作有效模式继续渲染。
 */
export const safeStorageManager: StorageManager = ({ key, storageWindow }) => {
  const getStorage = (): Storage | null => {
    try {
      return storageWindow?.localStorage ?? null;
    } catch {
      // 某些浏览器在禁用第三方存储时连属性访问都会抛错。
      return null;
    }
  };

  const read = (): string | null => {
    try {
      const value = getStorage()?.getItem(key) ?? null;
      if (value == null) return null;
      if (key === THEME_MODE_STORAGE_KEY && !VALID_MODES.includes(value as ThemeModeOption)) {
        return null;
      }
      return value;
    } catch {
      return null;
    }
  };

  return {
    get(defaultValue: unknown) {
      return read() ?? defaultValue;
    },
    set(value: unknown) {
      try {
        getStorage()?.setItem(key, String(value));
      } catch {
        // 隐私模式或配额耗尽：内存态继续工作，不弹窗、不阻塞渲染。
      }
    },
    subscribe(handler: (value: unknown) => void) {
      const target = storageWindow;
      if (!target?.addEventListener) return () => {};
      const listener = (event: StorageEvent) => {
        if (event.key !== null && event.key !== key) return;
        handler(read());
      };
      target.addEventListener('storage', listener);
      return () => target.removeEventListener('storage', listener);
    }
  };
};

const ThemeModeContext = createContext<ThemeModeContextValue | null>(null);

/** 主题色元信息元素：首屏由 `public/theme-init.js` 预置，运行时由本 Provider 持续同步。 */
function syncDocumentChrome(resolvedMode: ResolvedThemeMode) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-wb-theme', resolvedMode);
  root.style.colorScheme = resolvedMode;
  const meta = document.querySelector(`meta[name="${THEME_COLOR_META_NAME}"]`);
  if (meta) meta.setAttribute('content', getResolvedTokens(resolvedMode).canvas);
}

interface ThemeModeBridgeProps {
  children: ReactNode;
}

/**
 * 上下文桥接层：必须位于 `<ThemeProvider>` 内部才能读取 MUI 的色方案状态。
 */
function ThemeModeBridge({ children }: ThemeModeBridgeProps) {
  const { mode, colorScheme, setMode: setMuiMode } = useColorScheme();
  const normalizedMode = normalizeThemeMode(mode);
  const resolvedMode: ResolvedThemeMode = colorScheme === 'dark' ? 'dark' : 'light';

  // 同步文档级外观：属性、原生控件配色与浏览器主题色。MUI 自身也会设置属性，这里保证
  // 即使色方案来自 `system` 分支，`data-wb-theme` 也始终是解析后的真实模式。
  useEffect(() => {
    syncDocumentChrome(resolvedMode);
  }, [resolvedMode]);

  const setMode = useCallback(
    (next: ThemeModeOption) => {
      setMuiMode(normalizeThemeMode(next));
    },
    [setMuiMode]
  );

  const cycleMode = useCallback(() => {
    const next: ThemeModeOption =
      normalizedMode === 'light' ? 'dark' : normalizedMode === 'dark' ? 'system' : 'light';
    setMuiMode(next);
  }, [normalizedMode, setMuiMode]);

  const value = useMemo<ThemeModeContextValue>(
    () => ({ mode: normalizedMode, resolvedMode, setMode, cycleMode }),
    [normalizedMode, resolvedMode, setMode, cycleMode]
  );

  return <ThemeModeContext.Provider value={value}>{children}</ThemeModeContext.Provider>;
}

export interface ThemeModeProviderProps {
  children: ReactNode;
}

/**
 * 工作台主题根：负责 MUI 主题装配与三态模式持久化。
 *
 * <p>只在应用入口挂载一次；测试可以单独挂载它来验证 `data-wb-theme`、
 * 持久化与系统偏好联动，不需要模拟任何内部实现。
 */
export function ThemeModeProvider({ children }: ThemeModeProviderProps) {
  return (
    <ThemeProvider
      theme={workbenchTheme}
      defaultMode="system"
      modeStorageKey={THEME_MODE_STORAGE_KEY}
      noSsr
      disableTransitionOnChange
      storageManager={safeStorageManager}
    >
      <ThemeModeBridge>{children}</ThemeModeBridge>
    </ThemeProvider>
  );
}

/** Provider 外调用时的确定性回退：默认浅色、切换为空操作，避免组件在隔离单测里抛错。 */
const FALLBACK_THEME_MODE: ThemeModeContextValue = {
  mode: 'system',
  resolvedMode: 'light',
  setMode: () => {},
  cycleMode: () => {}
};

/**
 * 读取当前外观模式。
 *
 * <p>返回稳定引用（值变化时才换新对象），可直接作为 `useEffect` 依赖。
 */
export function useThemeMode(): ThemeModeContextValue {
  return useContext(ThemeModeContext) ?? FALLBACK_THEME_MODE;
}

export default ThemeModeProvider;
