import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeachingCard, TeachingKeyed } from '../../../api/reader';
import { I18nProvider } from '../../../i18n/I18nProvider';
import { ShortHashValue } from './KeyedText';
import {
  S01ScheduleView,
  S03HandoffBanner,
  S06ContextCacheView,
  S07MemoryView,
  S08BudgetSnapshot,
  S09SubagentView,
  s01ScheduleView,
  s06ContextCacheView,
  s07MemoryView,
  s08BudgetSnapshot,
  s09SubagentView
} from './MechanismViews';

function fact(key: string, slots: TeachingKeyed['slots'] = []): TeachingKeyed {
  return { key, slots };
}

function makeCard(
  ruleKey: string,
  facts: TeachingKeyed[],
  extra?: Partial<TeachingCard>
): TeachingCard {
  return {
    cardId: `card-${ruleKey}`,
    ruleKey,
    ruleVersion: '1',
    anchorActionId: 'act-1',
    title: { key: 'teaching.ui.heading', slots: [] },
    materials: [],
    bases: [],
    relation: 'NOT_APPLICABLE',
    facts,
    limits: [],
    mechanismKeys: [],
    occurrenceIds: [],
    ...extra
  };
}

afterEach(cleanup);

describe('MechanismViews 专项机制视图与碰撞安全短哈希', () => {
  it('ShortHashValue 在无前缀碰撞时折叠长十六进制摘要并保留完整值展开，存在碰撞时直接全长展示', () => {
    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    const hashACollide = 'a'.repeat(12) + 'c'.repeat(52);

    const { rerender } = render(
      <I18nProvider initialLocale="zh-CN">
        <ShortHashValue value={hashA} peers={[hashA, hashB]} testId="hash-a" />
      </I18nProvider>
    );
    const folded = screen.getByTestId('hash-a');
    expect(folded.tagName).toBe('DETAILS');
    expect(folded.textContent).toContain('a'.repeat(12) + '…');
    expect(folded.textContent).toContain(hashA);

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <ShortHashValue value={hashA} peers={[hashA, hashACollide]} testId="hash-a" />
      </I18nProvider>
    );
    const full = screen.getByTestId('hash-a');
    expect(full.tagName).toBe('CODE');
    expect(full.textContent).toBe(hashA);
  });

  it('S08BudgetSnapshot 按服务端 fact key 分组为独立卡片区块，绝不丢失未知 S08 fact', () => {
    const c = makeCard('S08', [
      fact('teaching.s08.fact.runStatus', [
        { name: 'status', kind: 'ENUM', value: 'LIMITED', basisIds: [] }
      ]),
      fact('teaching.s08.fact.roleBudgets', [
        { name: 'budgets', kind: 'TEXT', value: 'IMPL:4', basisIds: [] }
      ]),
      fact('teaching.s08.fact.noCostLedgerEvidence'),
      fact('teaching.s08.fact.checkpointsSavedCount', [
        { name: 'count', kind: 'COUNT', value: '2', basisIds: [] }
      ]),
      fact('teaching.s08.fact.recoveryEventsBoundary'),
      fact('teaching.s08.fact.futureUnknownKey')
    ]);
    const snapshot = s08BudgetSnapshot(c)!;
    expect(snapshot.groups.map(g => g.id)).toEqual([
      'limits',
      'budgets',
      'cost',
      'checkpoint',
      'recovery',
      'other'
    ]);
    render(
      <I18nProvider initialLocale="zh-CN">
        <S08BudgetSnapshot snapshot={snapshot} />
      </I18nProvider>
    );
    expect(screen.getByTestId('s08-group-limits')).toBeInTheDocument();
    expect(screen.getByTestId('s08-group-budgets')).toBeInTheDocument();
    expect(screen.getByTestId('s08-group-cost')).toBeInTheDocument();
    expect(screen.getByTestId('s08-group-checkpoint')).toBeInTheDocument();
    expect(screen.getByTestId('s08-group-recovery')).toBeInTheDocument();
    expect(screen.getByTestId('s08-group-other')).toBeInTheDocument();
  });

  it('S03HandoffBanner 展示关系状态与派发阶段，不画伪因果箭头', () => {
    const c = makeCard('S03', [], {
      relation: 'UNBOUND',
      dispatch: 'ATTEMPTED',
      materials: [
        { id: 'm1', role: 'TOOL', caption: { key: 'x', slots: [] }, basisIds: [], openAs: 'TEXT' },
        { id: 'm2', role: 'USER', caption: { key: 'y', slots: [] }, basisIds: [], openAs: 'TEXT' }
      ]
    });
    render(
      <I18nProvider initialLocale="zh-CN">
        <S03HandoffBanner card={c} />
      </I18nProvider>
    );
    const banner = screen.getByTestId('s03-handoff-banner');
    expect(banner.textContent).toContain('未确认关联');
    expect(banner.textContent).toContain('已尝试派发');
    expect(banner.textContent).toContain('TOOL · USER');
    expect(banner.textContent).not.toContain('→');
  });

  it('S06ContextCacheView 分栏展示本地前缀诊断与供应商缓存上报，缺失保持未上报且支持打开轮次对比', () => {
    const onCompare = vi.fn();
    const c = makeCard('S06', [
      fact('teaching.s06.fact.localPrefixRatio', [
        { name: 'matched', kind: 'COUNT', value: '3', basisIds: [] },
        { name: 'ratio', kind: 'TEXT', value: '0.75', basisIds: [] }
      ]),
      fact('teaching.s06.fact.vendorCacheUnreported', [
        { name: 'source', kind: 'TEXT', value: 'NONE', basisIds: [] }
      ])
    ]);
    const model = s06ContextCacheView(c)!;
    render(
      <I18nProvider initialLocale="zh-CN">
        <S06ContextCacheView model={model} canCompareRound onOpenCompareRound={onCompare} />
      </I18nProvider>
    );
    const view = screen.getByTestId('s06-context-cache');
    expect(view.textContent).toContain('本地前缀诊断');
    expect(view.textContent).toContain('供应商缓存上报 · NONE');
    expect(view.textContent).toContain('未知保持未知，不写成 0');
    fireEvent.click(screen.getByTestId('s06-open-compare-round'));
    expect(onCompare).toHaveBeenCalledTimes(1);
  });

  it('S01 / S07 / S09 分组视图仅隐藏实际渲染的 fact，其余未归类 fact 保留在 visibleFacts', () => {
    const s01 = s01ScheduleView(
      makeCard('S01', [
        fact('teaching.s01.fact.nodeStatus', [
          { name: 'status', kind: 'ENUM', value: 'PENDING', basisIds: [] }
        ]),
        fact('teaching.s01.fact.noDependencies', [
          { name: 'node', kind: 'TEXT', value: 'n1', basisIds: [] }
        ]),
        fact('teaching.s01.fact.unclassified')
      ])
    )!;
    expect(s01.hideKeys).not.toContain('teaching.s01.fact.unclassified');

    const s07 = s07MemoryView(
      makeCard('S07', [
        fact('teaching.s07.fact.memoryId', [
          { name: 'memory', kind: 'TEXT', value: 'mem-1', basisIds: [] }
        ]),
        fact('teaching.s07.fact.memoryScore', [
          { name: 'score', kind: 'TEXT', value: '0.88', basisIds: [] }
        ]),
        fact('teaching.s07.fact.extra')
      ])
    )!;
    expect(s07.hideKeys).not.toContain('teaching.s07.fact.extra');

    const s09 = s09SubagentView(
      makeCard('S09', [
        fact('teaching.s09.fact.subagentCall', [
          { name: 'call', kind: 'TEXT', value: 'sc-1', basisIds: [] }
        ]),
        fact('teaching.s09.fact.parentSavedEstimate', [
          { name: 'tokens', kind: 'COUNT', value: '1200', basisIds: [] }
        ]),
        fact('teaching.s09.fact.extra')
      ])
    )!;
    expect(s09.hideKeys).not.toContain('teaching.s09.fact.extra');

    render(
      <I18nProvider initialLocale="zh-CN">
        <S01ScheduleView model={s01} />
        <S07MemoryView model={s07} />
        <S09SubagentView model={s09} />
      </I18nProvider>
    );
    expect(screen.getByTestId('s01-schedule-view')).toBeInTheDocument();
    expect(screen.getByTestId('s07-memory-view')).toBeInTheDocument();
    expect(screen.getByTestId('s09-subagent-view')).toBeInTheDocument();
  });
});
