import { describe, expect, it } from 'vitest';
import {
  parseSemanticPreview,
  SEMANTIC_MAX_FIELD_BYTES,
  SEMANTIC_MAX_TOTAL_NODES,
  sliceTablePage,
  validateOpenAs
} from './semanticPreview';

describe('semanticPreview 有界保真解析器', () => {
  it('解析标量对象数组并严格区分 false、空串、null 与缺字段', () => {
    const raw = JSON.stringify([
      { name: '晨读', active: true, note: 'ok', extra: 'v1' },
      { name: '夜跑', active: false, note: '', extra: null },
      { name: '观星', active: true }
    ]);
    const res = parseSemanticPreview(raw);
    expect(res.kind).toBe('table');
    if (res.kind !== 'table') return;
    expect(res.table.columns).toEqual(['name', 'active', 'note', 'extra']);
    expect(res.table.totalRows).toBe(3);

    expect(res.table.rows[1].active).toEqual({ kind: 'boolean', raw: 'false', display: 'false' });
    expect(res.table.rows[1].note).toEqual({ kind: 'string', raw: '""', display: '""' });
    expect(res.table.rows[1].extra).toEqual({ kind: 'null', raw: 'null', display: 'null' });

    expect(res.table.rows[2].note).toEqual({ kind: 'missing', raw: '', display: 'MISSING' });
    expect(res.table.rows[2].extra).toEqual({ kind: 'missing', raw: '', display: 'MISSING' });
  });

  it('保留字符串内 CRLF 与原始文本格式', () => {
    const raw = '[{"text":"line1\\r\\nline2"}]';
    const res = parseSemanticPreview(raw);
    expect(res.kind).toBe('table');
    if (res.kind !== 'table') return;
    expect(res.table.rows[0].text.display).toBe('line1\r\nline2');
  });

  it('支持白名单键 data.content / entries 解包（最多 2 层）并拒绝非白名单包装键', () => {
    const inner = JSON.stringify([{ item: 'a', ok: true }]);
    const wrapped = JSON.stringify({ data: { content: inner } });
    const res = parseSemanticPreview(wrapped);
    expect(res.kind).toBe('table');
    if (res.kind === 'table') {
      expect(res.table.unwrappedPath).toEqual(['data', 'content']);
      expect(res.table.totalRows).toBe(1);
    }

    const unknownWrap = JSON.stringify({ customPayload: inner });
    const resUnknown = parseSemanticPreview(unknownWrap);
    expect(resUnknown.kind).toBe('object_summary');
    if (resUnknown.kind === 'object_summary') {
      expect(resUnknown.summary.entries[0].key).toBe('customPayload');
    }
  });

  it('超过 2 层嵌套解包时严格 fail-closed 退回原文', () => {
    const leaf = JSON.stringify([{ a: 1 }]);
    const level1 = JSON.stringify({ content: leaf });
    const level2 = JSON.stringify({ content: level1 });
    const level3 = JSON.stringify({ content: level2 });
    const res = parseSemanticPreview(level3);
    expect(res).toEqual({
      kind: 'fallback',
      rawText: level3,
      failReason: 'DEPTH_LIMIT'
    });
  });

  it('检测到重复键时严格 fail-closed 退回原文', () => {
    const raw = '[{"a":1,"a":2}]';
    const res = parseSemanticPreview(raw);
    expect(res).toEqual({
      kind: 'fallback',
      rawText: raw,
      failReason: 'DUPLICATE_KEYS'
    });
  });

  it('检测到超精度大整数时严格 fail-closed 退回原文', () => {
    const raw = '[{"id":9007199254740993123}]';
    const res = parseSemanticPreview(raw);
    expect(res).toEqual({
      kind: 'fallback',
      rawText: raw,
      failReason: 'BIG_INT'
    });
  });

  it('超过 256 KiB UTF-8 字节上限时退回原文', () => {
    const oversized = JSON.stringify([{ payload: 'x'.repeat(SEMANTIC_MAX_FIELD_BYTES + 16) }]);
    const res = parseSemanticPreview(oversized);
    expect(res).toEqual({
      kind: 'fallback',
      rawText: oversized,
      failReason: 'SIZE_LIMIT'
    });
  });

  it('超过 10,000 结构节点上限时退回原文', () => {
    const many =
      '[' + Array.from({ length: SEMANTIC_MAX_TOTAL_NODES + 5 }, () => '1').join(',') + ']';
    const res = parseSemanticPreview(many);
    expect(res).toEqual({
      kind: 'fallback',
      rawText: many,
      failReason: 'NODE_LIMIT'
    });
  });

  it('非法 JSON 或尾随字符退回保真原文', () => {
    const bad = '[{"a":1}] trailing';
    expect(parseSemanticPreview(bad)).toEqual({
      kind: 'fallback',
      rawText: bad,
      failReason: 'TRAILING_DATA'
    });
    const plain = 'plain text\r\nline 2';
    expect(parseSemanticPreview(plain)).toEqual({
      kind: 'fallback',
      rawText: plain,
      failReason: 'NOT_JSON'
    });
  });

  it('对象摘要折叠噪声技术元字段并保留业务字段', () => {
    const raw = JSON.stringify({
      requestId: 'req-1',
      startedAt: '2026-01-01T00:00:00Z',
      durationMs: 12,
      tool: 'read_file',
      ok: false
    });
    const res = parseSemanticPreview(raw);
    expect(res.kind).toBe('object_summary');
    if (res.kind !== 'object_summary') return;
    expect(res.summary.hiddenMetaCount).toBe(3);
    expect(res.summary.entries.map(e => e.key)).toEqual(['tool', 'ok']);
  });

  it('表格分页按 50 行切片并安全夹紧越界页码', () => {
    const raw = JSON.stringify(Array.from({ length: 120 }, (_, i) => ({ idx: i })));
    const res = parseSemanticPreview(raw);
    expect(res.kind).toBe('table');
    if (res.kind !== 'table') return;
    const p0 = sliceTablePage(res.table, 0);
    expect(p0.rows).toHaveLength(50);
    expect(p0.pageCount).toBe(3);
    expect(p0.startIndex).toBe(0);
    expect(p0.endIndex).toBe(50);

    const p2 = sliceTablePage(res.table, 99);
    expect(p2.pageIndex).toBe(2);
    expect(p2.rows).toHaveLength(20);
    expect(p2.startIndex).toBe(100);
    expect(p2.endIndex).toBe(120);
  });

  it('validateOpenAs 严格使用显式白名单', () => {
    expect(validateOpenAs('TABLE')).toBe('TABLE');
    expect(validateOpenAs('CODE')).toBe('CODE');
    expect(validateOpenAs('UNKNOWN_KIND')).toBe('TEXT');
    expect(validateOpenAs(undefined)).toBe('TEXT');
  });
});
