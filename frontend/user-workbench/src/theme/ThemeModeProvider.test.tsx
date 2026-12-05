/**
 * 三态主题提供者真实渲染测试（V9 Phase 3A）。
 *
 * <p>覆盖：默认跟随系统、显式 Light / Dark、循环切换、`wb.ui.themeMode` 持久化、
 * 非法存储值安全回退、系统偏好动态变更、`<html data-wb-theme>` 与 `<meta theme-color>`
 * 同步，以及 `--wb-*` 语义变量确实注入到文档样式表（双主题各一套）。
 *
 * <p>这里不做任何 MUI 内部 Mock：真实挂载 `<ThemeModeProvider>`，真实读写 `localStorage`，
 * 真实经由 `src/test/setup.js` 的可控 `matchMedia` 派发偏好变更。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { Button, CssBaseline } from '@mui/material';
import { ThemeModeProvider, useThemeMode } from './ThemeModeProvider';
import { THEME_MODE_STORAGE_KEY } from './workbenchTheme';
import { darkTokens, lightTokens } from './palettes';

/** 探针：把上下文暴露为可断言 DOM，并保留四个交互按钮。 */
function Probe() {
  const { mode, resolvedMode, setMode, cycleMode } = useThemeMode();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="resolved">{resolvedMode}</span>
      <button type="button" onClick={() => setMode('light')}>
        light
      </button>
      <button type="button" onClick={() => setMode('dark')}>
        dark
      </button>
      <button type="button" onClick={() => setMode('system')}>
        system
      </button>
      <button type="button" onClick={cycleMode}>
        cycle
      </button>
    </div>
  );
}

function renderProvider() {
  return render(
    <ThemeModeProvider>
      <CssBaseline />
      <Probe />
    </ThemeModeProvider>
  );
}

/** 读取 `<html>` 上的解析模式。 */
function themeAttribute(): string | null {
  return document.documentElement.getAttribute('data-wb-theme');
}

/** 读取 `<meta name="theme-color">` 的当前取值。 */
function themeColorMeta(): string | null {
  return document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null;
}

/** 断言文档样式表确实包含某个 `--wb-*` 声明（证明令牌真的落到了 CSS）。 */
function styleSheetText(): string {
  // emotion 会压缩声明前后的空白，先归一化再断言，避免受格式化细节影响。
  return Array.from(document.head.querySelectorAll('style'))
    .map(node => node.textContent ?? '')
    .join('\n')
    .replace(/\s+/g, '');
}

let meta: HTMLMetaElement;

beforeEach(() => {
  window.localStorage.clear();
  meta = document.createElement('meta');
  meta.setAttribute('name', 'theme-color');
  document.head.appendChild(meta);
});

afterEach(() => {
  meta.remove();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-wb-theme');
  document.documentElement.style.colorScheme = '';
});

describe('ThemeModeProvider · 三态切换与文档同步', () => {
  it('默认跟随系统：系统浅色时解析为 light，并同步属性与 theme-color', () => {
    renderProvider();

    expect(screen.getByTestId('mode')).toHaveTextContent('system');
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(themeAttribute()).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(themeColorMeta()).toBe(lightTokens.canvas);
  });

  it('系统偏好为暗色时，跟随系统解析为 dark 并写入暗色画布色', () => {
    globalThis.__wbMedia.set('(prefers-color-scheme: dark)', true);
    renderProvider();

    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(themeAttribute()).toBe('dark');
    expect(themeColorMeta()).toBe(darkTokens.canvas);
  });

  it('系统偏好运行期变更时实时响应（无需重新挂载）', () => {
    renderProvider();
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');

    act(() => {
      globalThis.__wbMedia.set('(prefers-color-scheme: dark)', true);
    });

    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(themeAttribute()).toBe('dark');
    expect(themeColorMeta()).toBe(darkTokens.canvas);
  });

  it('显式切换 Light / Dark 立即生效并写入单一持久化键', () => {
    renderProvider();

    act(() => {
      screen.getByText('dark').click();
    });

    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(themeAttribute()).toBe('dark');
    expect(window.localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('dark');

    act(() => {
      screen.getByText('light').click();
    });

    expect(themeAttribute()).toBe('light');
    expect(window.localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe('light');
  });

  it('cycleMode 按 light → dark → system 循环', () => {
    renderProvider();
    // 初始 system
    act(() => {
      screen.getByText('cycle').click();
    });
    expect(screen.getByTestId('mode')).toHaveTextContent('light');

    act(() => {
      screen.getByText('cycle').click();
    });
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');

    act(() => {
      screen.getByText('cycle').click();
    });
    expect(screen.getByTestId('mode')).toHaveTextContent('system');
  });

  it('已持久化的 dark 在首次挂载即生效（刷新不闪回浅色）', () => {
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'dark');
    renderProvider();

    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(themeAttribute()).toBe('dark');
  });

  it('存储中的非法值安全回退 system，而不是把脏值当模式', () => {
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'ultra-dark');
    renderProvider();

    expect(screen.getByTestId('mode')).toHaveTextContent('system');
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(themeAttribute()).toBe('light');
  });

  it('localStorage 抛错时仍能渲染（隐私模式降级）', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: localStorage disabled');
      }
    });

    try {
      renderProvider();
      expect(screen.getByTestId('resolved')).toHaveTextContent('light');
      expect(themeAttribute()).toBe('light');
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });
});

describe('ThemeModeProvider · 语义变量注入', () => {
  it('浅色与深色令牌都写进样式表，且互不覆盖', () => {
    renderProvider();
    const css = styleSheetText();

    expect(css).toContain(`--wb-canvas:${lightTokens.canvas}`);
    expect(css).toContain(`--wb-surface:${lightTokens.surface}`);
    expect(css).toContain('[data-wb-theme="dark"]');
    expect(css).toContain(`--wb-canvas:${darkTokens.canvas}`);
    expect(css).toContain(`--wb-text:${darkTokens.text}`);
    // 语法高亮变量两套都在，Markdown 高亮随主题自动翻转。
    expect(css).toContain('.wb-tok-keyword');
    expect(css).toContain('var(--wb-syn-keyword)');
    // 全站数字等宽与画布底色都由主题基座统一接管。
    expect(css).toContain('font-variant-numeric:tabular-nums');
    expect(css).toContain('background-color:var(--wb-canvas)');
  });

  it('几何收口：按钮渲染后圆角为 8px，不再是大胶囊 9999px', () => {
    render(
      <ThemeModeProvider>
        <CssBaseline />
        <button type="button">触发样式生成</button>
        <Button variant="contained" data-testid="primary-button">
          确认
        </Button>
      </ThemeModeProvider>
    );

    const css = styleSheetText();
    expect(css).toContain('border-radius:8px');
    expect(css).not.toContain('border-radius:9999px');
    // 按钮默认高度与内边距也来自主题，而不是各页面各自发明。
    expect(css).toContain('min-height:36px');
  });
});
