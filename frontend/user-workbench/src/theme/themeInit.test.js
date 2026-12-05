/**
 * 首屏防闪白初始化脚本的真实行为测试（V9 Phase 3A）。
 *
 * <p>`public/theme-init.js` 是浏览器首次绘制前执行的同源脚本，React 还没挂载，
 * 因此不能用组件测试覆盖。这里直接读取真实文件、在 jsdom 中执行同一份源码，
 * 断言 `data-wb-theme`、`color-scheme` 与 `theme-color` 的首帧取值，
 * 并校验脚本里的两个表面色与 `src/theme/palettes.ts` 完全一致（防止两处色值漂移）。
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { darkTokens, lightTokens } from './palettes';
import { THEME_MODE_STORAGE_KEY } from './workbenchTheme';

const root = process.cwd();
const initScriptSource = readFileSync(path.resolve(root, 'public/theme-init.js'), 'utf8');
const indexHtml = readFileSync(path.resolve(root, 'index.html'), 'utf8');

/** 执行真实初始化脚本（与浏览器中 `<script src>` 同源同步执行等价）。 */
function runInitScript() {
  new Function(initScriptSource)();
}

function themeAttribute() {
  return document.documentElement.getAttribute('data-wb-theme');
}

function themeColorMeta() {
  return document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? null;
}

let meta;

beforeEach(() => {
  window.localStorage.clear();
  meta = document.createElement('meta');
  meta.setAttribute('name', 'theme-color');
  document.head.appendChild(meta);
  document.documentElement.removeAttribute('data-wb-theme');
  document.documentElement.style.colorScheme = '';
});

afterEach(() => {
  meta.remove();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-wb-theme');
  document.documentElement.style.colorScheme = '';
});

describe('theme-init.js · 首帧外观确定', () => {
  it('index.html 以同源同步脚本引入，且不存在任何内联脚本', () => {
    expect(indexHtml).toContain('<script src="./theme-init.js"></script>');
    const inlineScripts = indexHtml.match(/<script(?![^>]*\bsrc=)[^>]*>/g) ?? [];
    expect(inlineScripts, `不允许内联脚本：${inlineScripts.join(', ')}`).toEqual([]);
    // 入口模块脚本仍然保留，防闪白脚本不替代应用加载。
    expect(indexHtml).toContain('src="/src/main.jsx"');
  });

  it('脚本内的表面色与主题色板严格一致（单一真理源）', () => {
    expect(initScriptSource).toContain(lightTokens.canvas);
    expect(initScriptSource).toContain(darkTokens.canvas);
  });

  it('存储为 dark 时首帧即深色，并写入深色 theme-color', () => {
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'dark');
    runInitScript();

    expect(themeAttribute()).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(themeColorMeta()).toBe(darkTokens.canvas);
  });

  it('存储为 light 时首帧为浅色（即使系统偏好深色）', () => {
    globalThis.__wbMedia.set('(prefers-color-scheme: dark)', true);
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'light');
    runInitScript();

    expect(themeAttribute()).toBe('light');
    expect(themeColorMeta()).toBe(lightTokens.canvas);
  });

  it('存储为 system 时跟随系统深色偏好', () => {
    globalThis.__wbMedia.set('(prefers-color-scheme: dark)', true);
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'system');
    runInitScript();

    expect(themeAttribute()).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('无存储且系统为浅色时默认浅色', () => {
    runInitScript();
    expect(themeAttribute()).toBe('light');
    expect(themeColorMeta()).toBe(lightTokens.canvas);
  });

  it('存储被改成非法值时回退 system，浅色偏好下不把脏值写进属性', () => {
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'ultra-dark');
    runInitScript();
    expect(themeAttribute()).toBe('light');
  });

  it('存储被改成非法值且系统偏好深色时首帧回退 dark，防止暗色闪白', () => {
    globalThis.__wbMedia.set('(prefers-color-scheme: dark)', true);
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'ultra-dark');
    runInitScript();
    expect(themeAttribute()).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(themeColorMeta()).toBe(darkTokens.canvas);
  });

  it('localStorage 与 matchMedia 同时抛错时静默降级，不阻塞首屏', () => {
    const originalStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      }
    });
    window.matchMedia = () => {
      throw new Error('matchMedia unavailable');
    };

    try {
      expect(() => runInitScript()).not.toThrow();
      expect(themeAttribute()).toBe('light');
    } finally {
      if (originalStorage) Object.defineProperty(window, 'localStorage', originalStorage);
      window.matchMedia = originalMatchMedia;
    }
  });
});
