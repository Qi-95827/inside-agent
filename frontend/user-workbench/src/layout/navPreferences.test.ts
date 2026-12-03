import { describe, expect, it, vi } from 'vitest';
import {
  NAV_LAB_OPEN_KEY,
  SIDEBAR_COLLAPSED_KEY,
  readNavLabOpen,
  readSidebarCollapsed,
  writeNavLabOpen,
  writeSidebarCollapsed,
  type PreferenceStorage
} from './navPreferences';

/** 内存版 localStorage：用于验证读写口径与异常回退，不触碰真实 jsdom 存储。 */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    }
  } satisfies PreferenceStorage & { data: Map<string, string> };
}

describe('navPreferences 本地偏好', () => {
  it('默认展开侧栏、收起内核分组', () => {
    const storage = memoryStorage();
    expect(readSidebarCollapsed(storage)).toBe(false);
    expect(readNavLabOpen(storage)).toBe(false);
  });

  it('只接受 "1"/"0" 两个合法值', () => {
    expect(readSidebarCollapsed(memoryStorage({ [SIDEBAR_COLLAPSED_KEY]: '1' }))).toBe(true);
    expect(readSidebarCollapsed(memoryStorage({ [SIDEBAR_COLLAPSED_KEY]: '0' }))).toBe(false);
    expect(readNavLabOpen(memoryStorage({ [NAV_LAB_OPEN_KEY]: '1' }))).toBe(true);
    expect(readNavLabOpen(memoryStorage({ [NAV_LAB_OPEN_KEY]: '0' }))).toBe(false);
  });

  it('历史脏值回退默认值，不把 "true"/空串当成展开', () => {
    expect(readSidebarCollapsed(memoryStorage({ [SIDEBAR_COLLAPSED_KEY]: 'true' }))).toBe(false);
    expect(readSidebarCollapsed(memoryStorage({ [SIDEBAR_COLLAPSED_KEY]: '' }))).toBe(false);
    expect(readNavLabOpen(memoryStorage({ [NAV_LAB_OPEN_KEY]: 'yes' }))).toBe(false);
  });

  it('读取抛异常（隐私模式/被禁用）时安全回退，不阻断导航', () => {
    const throwing: PreferenceStorage = {
      getItem: vi.fn(() => {
        throw new Error('SecurityError');
      }),
      setItem: vi.fn()
    };
    expect(readSidebarCollapsed(throwing)).toBe(false);
    expect(readNavLabOpen(throwing)).toBe(false);
  });

  it('写入使用 "1"/"0" 编码；写入失败不抛出', () => {
    const storage = memoryStorage();
    writeSidebarCollapsed(true, storage);
    writeNavLabOpen(true, storage);
    expect(storage.data.get(SIDEBAR_COLLAPSED_KEY)).toBe('1');
    expect(storage.data.get(NAV_LAB_OPEN_KEY)).toBe('1');

    const throwing: PreferenceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      }
    };
    expect(() => writeSidebarCollapsed(true, throwing)).not.toThrow();
    expect(() => writeNavLabOpen(false, throwing)).not.toThrow();
  });

  it('无 window 环境（未注入 storage）回退默认值', () => {
    // 直接传 null 覆盖“取不到 localStorage”的分支，避免依赖全局环境差异。
    expect(readSidebarCollapsed(null)).toBe(false);
    expect(readNavLabOpen(null)).toBe(false);
  });
});
