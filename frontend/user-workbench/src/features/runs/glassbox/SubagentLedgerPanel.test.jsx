import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import SubagentLedgerPanel from './SubagentLedgerPanel';
import { setModuleLocale } from '../../../i18n';

const row = {
  id: 'row-1',
  subagentCallId: '11111111-1111-1111-1111-111111111111',
  purpose: '定位重试策略',
  depth: 1,
  toolCalls: 3,
  parentSavedTokensEst: 250,
  subagentInputTokens: 1200,
  subagentOutputTokens: 180,
  subagentCostMicros: 4200,
  status: 'SUCCEEDED',
  createdAt: '2026-12-11T13:00:00Z'
};

describe('SubagentLedgerPanel（P5 只读子分队双账本）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
  });

  it('有真实派发时并列展示主窗估算减负与子分队真实用量', () => {
    render(<SubagentLedgerPanel ledger={[row]} />);

    expect(screen.getByTestId('subagent-ledger')).toBeInTheDocument();
    const line = screen.getByTestId('subagent-ledger-row');
    expect(line).toHaveTextContent('定位重试策略');
    expect(line).toHaveTextContent('成功');
    expect(line).toHaveTextContent('工具 3 次');
    expect(line).toHaveTextContent('深度 1');
    expect(line).toHaveTextContent('主窗减负 ≈250 tok（估算）');
    expect(line).toHaveTextContent('子分队输入 1200 / 输出 180 tok');
    expect(line).toHaveTextContent('费用 4200 微单位');
  });

  it('未上报的 Token 与费用显示「未上报」，绝不补 0', () => {
    render(
      <SubagentLedgerPanel
        ledger={[
          {
            ...row,
            status: 'BUDGET_EXCEEDED',
            parentSavedTokensEst: null,
            subagentInputTokens: null,
            subagentOutputTokens: null,
            subagentCostMicros: null
          }
        ]}
      />
    );

    const line = screen.getByTestId('subagent-ledger-row');
    expect(line).toHaveTextContent('预算超支');
    expect(line).toHaveTextContent('未上报');
    expect(line).not.toHaveTextContent('0 微单位');
  });

  it('空数组是「未派出」，与「未记录」严格区分', () => {
    render(<SubagentLedgerPanel ledger={[]} />);

    expect(screen.getByTestId('subagent-ledger-none')).toHaveTextContent(
      '未派出：本节点没有派发过只读子分队。'
    );
    expect(screen.queryByTestId('subagent-ledger')).not.toBeInTheDocument();
  });

  it('缺少账本投影时展示未记录，而不是未派出', () => {
    render(<SubagentLedgerPanel />);

    expect(screen.getByTestId('subagent-ledger-unknown')).toHaveTextContent('未记录');
    expect(screen.queryByTestId('subagent-ledger-none')).not.toBeInTheDocument();
  });

  it('未知状态原样展示，不猜成成功', () => {
    render(<SubagentLedgerPanel ledger={[{ ...row, status: 'SOMETHING_NEW' }]} />);

    expect(screen.getByTestId('subagent-ledger-row')).toHaveTextContent('SOMETHING_NEW');
  });

  it('英文环境使用英文账目文案', () => {
    setModuleLocale('en-US');
    render(<SubagentLedgerPanel ledger={[row]} />);

    expect(screen.getByTestId('subagent-ledger-row')).toHaveTextContent(
      'parent saved ≈250 tok (estimate)'
    );
    expect(screen.getByTestId('subagent-ledger-row')).toHaveTextContent('Succeeded');
  });
});
