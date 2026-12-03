import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RUN_VIEW_MODE,
  RUN_VIEW_MODE_STORAGE_KEY,
  RUN_VIEW_MODES,
  ensureValidTab,
  highestRunViewMode,
  isTabVisible,
  minimumModeForTab,
  normalizeRunViewMode,
  readRunViewMode,
  resolveBreakpointPolicy,
  resolveDeepLinkMode,
  visibleTabsForMode,
  writeRunViewMode,
  type RunViewMode,
  type RunViewModeStorage
} from './runViewMode';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    }
  } satisfies RunViewModeStorage & { data: Map<string, string> };
}

describe('runViewMode 可见 Tab', () => {
  it('L1 仅流程与交付，L2 增开对照，L3 全开 6 项', () => {
    expect(visibleTabsForMode('simple')).toEqual(['flow', 'output']);
    expect(visibleTabsForMode('inspect')).toEqual(['flow', 'output', 'compare']);
    expect(visibleTabsForMode('debug')).toEqual([
      'flow',
      'replay',
      'timeline',
      'compare',
      'output',
      'list'
    ]);
  });

  it('isTabVisible 与 ensureValidTab 口径一致', () => {
    expect(isTabVisible('simple', 'compare')).toBe(false);
    expect(isTabVisible('inspect', 'compare')).toBe(true);
    expect(isTabVisible('debug', 'timeline')).toBe(true);

    // 合法则保留，越界立即回退 flow。
    expect(ensureValidTab('output', 'simple')).toBe('output');
    expect(ensureValidTab('timeline', 'simple')).toBe('flow');
    expect(ensureValidTab('compare', 'simple')).toBe('flow');
    expect(ensureValidTab('compare', 'inspect')).toBe('compare');
    expect(ensureValidTab('list', 'inspect')).toBe('flow');
  });

  it('页内快捷跳转给出能容纳目标 Tab 的最低档位', () => {
    expect(minimumModeForTab('flow')).toBe('simple');
    expect(minimumModeForTab('output')).toBe('simple');
    expect(minimumModeForTab('compare')).toBe('inspect');
    expect(minimumModeForTab('timeline')).toBe('debug');
    expect(minimumModeForTab('replay')).toBe('debug');
    expect(minimumModeForTab('list')).toBe('debug');
  });

  it('highestRunViewMode 只升不降', () => {
    expect(highestRunViewMode('simple', 'inspect')).toBe('inspect');
    expect(highestRunViewMode('debug', 'simple')).toBe('debug');
    expect(highestRunViewMode('inspect', 'inspect')).toBe('inspect');
  });
});

describe('runViewMode 深链升档', () => {
  it('仅 nodeId 或轻量分区升到 L2', () => {
    expect(resolveDeepLinkMode('node-1', null)).toBe('inspect');
    expect(resolveDeepLinkMode('node-1', 'result')).toBe('inspect');
    expect(resolveDeepLinkMode('node-1', 'react')).toBe('inspect');
    expect(resolveDeepLinkMode('node-1', 'handoff')).toBe('inspect');
  });

  it('工程证据分区升到 L3', () => {
    expect(resolveDeepLinkMode('node-1', 'llm')).toBe('debug');
    expect(resolveDeepLinkMode('node-1', 'gateway')).toBe('debug');
    expect(resolveDeepLinkMode('node-1', 'assembly')).toBe('debug');
  });

  it('未知 glassbox 按 result 回退到 L2，没有目标节点则不升档', () => {
    expect(resolveDeepLinkMode('node-1', 'unknown-section')).toBe('inspect');
    expect(resolveDeepLinkMode(null, 'llm')).toBeNull();
    expect(resolveDeepLinkMode(undefined, null)).toBeNull();
  });
});

describe('runViewMode 双入口断点策略', () => {
  it('L3 完全放开新增与取消', () => {
    expect(resolveBreakpointPolicy('debug', false)).toEqual({
      visible: true,
      canAdd: true,
      canRemove: true
    });
    expect(resolveBreakpointPolicy('debug', true).canAdd).toBe(true);
  });

  it('L1/L2 已有断点仅可见且只能取消', () => {
    for (const mode of ['simple', 'inspect'] as const) {
      expect(resolveBreakpointPolicy(mode, true)).toEqual({
        visible: true,
        canAdd: false,
        canRemove: true
      });
    }
  });

  it('L1/L2 未设断点时两处入口都隐藏且不可新增', () => {
    for (const mode of ['simple', 'inspect'] as const) {
      expect(resolveBreakpointPolicy(mode, false)).toEqual({
        visible: false,
        canAdd: false,
        canRemove: false
      });
    }
  });
});

describe('runViewMode 本地偏好', () => {
  it('默认 simple，非法值回退 simple', () => {
    expect(DEFAULT_RUN_VIEW_MODE).toBe('simple');
    expect(normalizeRunViewMode('inspect')).toBe('inspect');
    expect(normalizeRunViewMode('DEBUG')).toBe('simple');
    expect(normalizeRunViewMode(null)).toBe('simple');
    expect(readRunViewMode(memoryStorage())).toBe('simple');
  });

  it('读写往返且只接受三个合法值', () => {
    const storage = memoryStorage();
    for (const mode of RUN_VIEW_MODES) {
      writeRunViewMode(mode, storage);
      expect(storage.data.get(RUN_VIEW_MODE_STORAGE_KEY)).toBe(mode);
      expect(readRunViewMode(storage)).toBe(mode);
    }
    expect(readRunViewMode(memoryStorage({ [RUN_VIEW_MODE_STORAGE_KEY]: 'timeline' }))).toBe(
      'simple'
    );
  });

  it('存储异常时安全回退且写入不抛出', () => {
    const throwing: RunViewModeStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      }
    };
    expect(readRunViewMode(throwing)).toBe('simple');
    expect(() => writeRunViewMode('debug', throwing)).not.toThrow();
    expect(readRunViewMode(null)).toBe('simple');
  });
});

describe('runViewMode 类型守卫', () => {
  it('模式与 Tab 的联合类型覆盖完整集合', () => {
    const modes: RunViewMode[] = ['simple', 'inspect', 'debug'];
    expect(RUN_VIEW_MODES).toEqual(modes);
  });
});
