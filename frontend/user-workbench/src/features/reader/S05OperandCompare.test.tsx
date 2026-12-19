import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { TeachingCard, TeachingKeyed } from '../../api/reader';
import { I18nProvider } from '../../i18n/I18nProvider';
import {
  S02AssemblyFlow,
  S05OperandCompare,
  S08BudgetSnapshot,
  s02AssemblyFlow,
  s05OperandCompare,
  s08BudgetSnapshot
} from './TeachingContrastPanel';

function fact(key: string, name: string, value: string): TeachingKeyed {
  return {
    key,
    slots: [{ name, kind: 'TEXT', value, basisIds: ['b-check'] }]
  };
}

function card(ruleKey: string, facts: TeachingKeyed[]): TeachingCard {
  return { ruleKey, facts } as unknown as TeachingCard;
}

afterEach(cleanup);

describe('S05 关键操作数对照', () => {
  it('把 CAS 的期望版本和实际版本从事实列表提成并列对照，并保留隐藏键', () => {
    const expected = 'a'.repeat(64);
    const actual = 'b'.repeat(64);
    const view = s05OperandCompare(
      card('S05', [
        fact('teaching.s05.fact.casExpected', 'version', expected),
        fact('teaching.s05.fact.casActual', 'version', actual),
        { key: 'teaching.s05.fact.casBlockedBecauseDifferent', slots: [] }
      ])
    );
    expect(view).toEqual({
      kind: 'CAS',
      leftValue: expected,
      rightValue: actual,
      hideKeys: ['teaching.s05.fact.casExpected', 'teaching.s05.fact.casActual']
    });
    render(
      <I18nProvider initialLocale="zh-CN">
        <S05OperandCompare compare={view!} />
      </I18nProvider>
    );
    const block = screen.getByTestId('s05-operand-compare');
    expect(block.textContent).toContain(expected);
    expect(block.textContent).toContain(actual);
    expect(block.textContent).toContain('期望版本（模型写入参数 expectedSha256）');
    expect(block.textContent).toContain('实际版本（写入前回执里的磁盘摘要）');
    expect(block.textContent).toContain('对照');
  });

  it('字节限制卡将实际字节数和上限并列，且不对非 S05 或缺少操作数的卡生效', () => {
    expect(
      s05OperandCompare(
        card('S05', [
          fact('teaching.s05.fact.byteActual', 'actualBytes', '1200'),
          fact('teaching.s05.fact.byteMax', 'maxBytes', '1024')
        ])
      )
    ).toEqual({
      kind: 'BYTES',
      leftValue: '1200',
      rightValue: '1024',
      hideKeys: ['teaching.s05.fact.byteActual', 'teaching.s05.fact.byteMax']
    });
    expect(
      s05OperandCompare(
        card('S05', [fact('teaching.s05.fact.toolRecordedStatus', 'status', 'COMPLETED')])
      )
    ).toBeNull();
    expect(
      s05OperandCompare(
        card('S02', [
          fact('teaching.s05.fact.casExpected', 'version', 'a'),
          fact('teaching.s05.fact.casActual', 'version', 'a')
        ])
      )
    ).toBeNull();
  });

  it('S02 将声明、角色授权、最终装入、实际执行按服务端事实重排为紧凑流程', () => {
    const view = s02AssemblyFlow(
      card('S02', [
        fact('teaching.s02.fact.roleProfile', 'role', 'IMPLEMENTER'),
        fact('teaching.s02.fact.declaredTools', 'tools', 'WORKSPACE_READ, WORKSPACE_WRITE'),
        fact('teaching.s02.fact.roleAuthorizedTools', 'tools', 'WORKSPACE_READ, WORKSPACE_WRITE'),
        fact('teaching.s02.fact.effectiveTools', 'tools', 'WORKSPACE_READ'),
        fact('teaching.s02.fact.executedTools', 'tools', 'WORKSPACE_READ')
      ])
    );
    expect(view?.role).toBe('IMPLEMENTER');
    expect(view?.stages.map(stage => stage.key)).toEqual([
      'declared',
      'authorized',
      'effective',
      'executed'
    ]);
    expect(view?.hideKeys).toContain('teaching.s02.fact.effectiveTools');
    render(
      <I18nProvider initialLocale="zh-CN">
        <S02AssemblyFlow flow={view!} />
      </I18nProvider>
    );
    const block = screen.getByTestId('s02-assembly-flow');
    expect(block.textContent).toContain('当前角色：IMPLEMENTER');
    expect(block.textContent).toContain('声明候选');
    expect(block.textContent).toContain('最终装入模型');
    expect(block.textContent).toContain('WORKSPACE_READ, WORKSPACE_WRITE');
    expect(block.textContent).toContain('不在客户端推断裁剪原因');
    expect(
      s02AssemblyFlow(card('S03', [fact('teaching.s02.fact.effectiveTools', 'tools', 'X')]))
    ).toBeNull();
    expect(
      s02AssemblyFlow(card('S02', [fact('teaching.s02.fact.roleProfile', 'role', 'ANALYST')]))
    ).toBeNull();
  });

  it('S08 将记录的上限/已用与停止原因放进快照面板，不计算剩余额度', () => {
    const snapshot = s08BudgetSnapshot(
      card('S08', [
        fact('teaching.s08.fact.runStatus', 'status', 'LIMITED'),
        {
          key: 'teaching.s08.fact.maxRounds',
          slots: [
            { name: 'max', kind: 'COUNT', value: '10', basisIds: ['b-check'] },
            { name: 'used', kind: 'COUNT', value: '4', basisIds: ['b-check'] }
          ]
        },
        {
          key: 'teaching.s08.fact.maxTools',
          slots: [
            { name: 'max', kind: 'COUNT', value: '20', basisIds: ['b-check'] },
            { name: 'used', kind: 'COUNT', value: '11', basisIds: ['b-check'] }
          ]
        },
        fact('teaching.s08.fact.stopCauseRecorded', 'cause', 'MODEL_ROUND_LIMIT'),
        { key: 'teaching.s08.fact.noCostOrCheckpointEvidence', slots: [] }
      ])
    );
    expect(snapshot?.facts).toHaveLength(5);
    expect(snapshot?.hideKeys).toContain('teaching.s08.fact.maxRounds');
    render(
      <I18nProvider initialLocale="zh-CN">
        <S08BudgetSnapshot snapshot={snapshot!} />
      </I18nProvider>
    );
    const block = screen.getByTestId('s08-budget-snapshot');
    expect(block.textContent).toContain('模型轮次上限 10；记录的已用轮次 4');
    expect(block.textContent).toContain('MODEL_ROUND_LIMIT');
    expect(block.textContent).toContain('不是逐次变化时间线');
    expect(block.textContent).toContain('未知费用、逐次预留/结算/剩余额度');
    expect(block.textContent).not.toContain('剩余额度：');
    expect(
      s08BudgetSnapshot(card('S02', [fact('teaching.s02.fact.effectiveTools', 'tools', 'X')]))
    ).toBeNull();
    expect(
      s08BudgetSnapshot(card('S08', [fact('teaching.s05.fact.casExpected', 'version', 'X')]))
    ).toBeNull();
  });
});
