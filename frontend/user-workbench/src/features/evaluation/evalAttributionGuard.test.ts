import { describe, expect, it } from 'vitest';
import { parseEvalAttribution } from './evalAttributionGuard';

describe('L3 旧响应归因守卫', () => {
  it('旧响应只有一条 configDiff 时保守降级为 UNKNOWN_UNRECORDED，绝不签发单因或零变化', () => {
    const result = parseEvalAttribution({
      configDiff: [{ field: 'modelMode', baseline: 'mock', candidate: 'user' }]
    });
    expect(result.changedDimensions).toEqual(['model']);
    expect(result.verdict).toBe('UNKNOWN_UNRECORDED');
    expect(result.confounded).toBe(false);
  });

  it('旧响应没有 configDiff 或零差异时保持未知，不伪造 NO_CONFIG_CHANGE', () => {
    expect(parseEvalAttribution({}).verdict).toBe('UNKNOWN_UNRECORDED');
    expect(parseEvalAttribution({ configDiff: [] }).verdict).toBe('UNKNOWN_UNRECORDED');
  });

  it('旧响应已有两条不同维度变化时仍可如实判为多因混杂', () => {
    const result = parseEvalAttribution({
      configDiff: [
        { field: 'modelMode', baseline: 'mock', candidate: 'user' },
        { field: 'enableCompaction', baseline: false, candidate: true }
      ]
    });
    expect(result.changedDimensions).toEqual(['model', 'contextAndMemory']);
    expect(result.verdict).toBe('CONFOUNDED_MULTI_FACTOR');
    expect(result.confounded).toBe(true);
  });

  it('服务端显式 verdict 原样优先，不因缺失字段被旧响应降级覆盖', () => {
    const result = parseEvalAttribution({
      attributionVerdict: 'SINGLE_FACTOR_ATTRIBUTABLE',
      changedDimensions: ['contextAndMemory'],
      missingSnapshotDimensions: [],
      configDiff: []
    });
    expect(result.verdict).toBe('SINGLE_FACTOR_ATTRIBUTABLE');
  });

  it('即使服务端误报单因/零变化，只要列出缺失维度也强制降级为未知', () => {
    for (const verdict of ['SINGLE_FACTOR_ATTRIBUTABLE', 'NO_CONFIG_CHANGE']) {
      const result = parseEvalAttribution({
        attributionVerdict: verdict,
        changedDimensions: ['model'],
        missingSnapshotDimensions: ['toolAndHookPolicy'],
        configDiff: []
      });
      expect(result.verdict).toBe('UNKNOWN_UNRECORDED');
      expect(result.missingSnapshotDimensions).toEqual(['toolAndHookPolicy']);
    }
  });
});
