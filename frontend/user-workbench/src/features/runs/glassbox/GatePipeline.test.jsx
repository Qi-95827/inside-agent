import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import GatePipeline, { defaultGateIndex } from './GatePipeline';
import { setModuleLocale } from '../../../i18n';

const checks = [
  { gate: 'OWNERSHIP_AND_SCOPE', label: '身份与归属鉴权', status: 'PASS', detail: '归属校验通过' },
  {
    gate: 'TOOL_REGISTRY_GRANT',
    label: '工具注册与节点权限',
    status: 'PASS',
    detail: '命中授权工具集'
  },
  {
    gate: 'PATH_WHITELIST',
    label: '路径白名单与读写隔离',
    status: 'DENY',
    detail: '../etc/passwd 越界'
  },
  { gate: 'CANCEL_STATE', label: '取消与暂停检查', status: 'SKIP', detail: '前置校验未通过' }
];

describe('GatePipeline', () => {
  it('按服务端记录顺序渲染关卡并保留原始状态', () => {
    setModuleLocale('zh-CN');
    render(<GatePipeline checks={checks} selected={-1} />);
    const stages = screen.getAllByTestId(/^gate-stage-/);
    expect(stages.map(node => node.getAttribute('data-status'))).toEqual([
      'PASS',
      'PASS',
      'DENY',
      'SKIP'
    ]);
    expect(stages[0]).toHaveAttribute('data-testid', 'gate-stage-OWNERSHIP_AND_SCOPE');
  });

  it('默认选中的是被拦截的那道门，而不是最后一道', () => {
    // 用户最关心「为什么停在这里」，所以缺省焦点必须落在 DENY 上。
    expect(defaultGateIndex(checks)).toBe(2);
    expect(defaultGateIndex([{ status: 'PASS' }, { status: 'PASS' }])).toBe(1);
    expect(defaultGateIndex([])).toBe(-1);
  });

  it('点击关卡展开该关的判定详情与检查目的', () => {
    setModuleLocale('zh-CN');
    const onSelect = vi.fn();
    render(<GatePipeline checks={checks} selected={2} onSelect={onSelect} />);

    const detail = screen.getByTestId('gate-detail');
    expect(detail).toHaveTextContent('DENY');
    expect(detail).toHaveTextContent('../etc/passwd 越界');

    // 点另一道门：父组件据回传下标切换展开项。
    fireEvent.click(screen.getByTestId('gate-stage-OWNERSHIP_AND_SCOPE'));
    expect(onSelect).toHaveBeenCalledWith(0);
  });

  it('再次点击已展开的关卡时收起（回传 -1）', () => {
    setModuleLocale('zh-CN');
    const onSelect = vi.fn();
    render(<GatePipeline checks={checks} selected={2} onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId('gate-stage-PATH_WHITELIST'));
    expect(onSelect).toHaveBeenCalledWith(-1);
  });

  it('没有落库判定时明确说明未采集，而不是渲染空流水线', () => {
    setModuleLocale('zh-CN');
    render(<GatePipeline checks={[]} />);
    expect(screen.queryByTestId('gate-pipeline')).toBeNull();
    expect(screen.getByText('历史运行未采集网关逐项检查明细。')).toBeInTheDocument();
  });

  it('H1 DENY 展开后展示规则、短路阶段与前后快照一致性证据', () => {
    setModuleLocale('zh-CN');
    const h1Checks = [
      { gate: 'OWNERSHIP_AND_SCOPE', label: '身份', status: 'PASS', detail: '' },
      { gate: 'TOOL_REGISTRY_GRANT', label: '注册', status: 'PASS', detail: '' },
      { gate: 'PATH_WHITELIST', label: '路径', status: 'PASS', detail: '' },
      {
        gate: 'DECLARATIVE_SECURITY_HOOK',
        label: '声明式安全 Hook',
        status: 'DENY',
        detail: '命中敏感文件规则',
        evidence: {
          shortCircuitStage: 'pre_tool_call',
          ruleId: 'block-sensitive-env',
          ruleSetSha256: 'a'.repeat(64),
          beforeWorkspaceSha256: 'same-sha',
          afterWorkspaceSha256: 'same-sha',
          workspaceUnchanged: true
        }
      }
    ];
    render(
      <GatePipeline
        checks={h1Checks}
        selected={-1}
        context={{ toolKind: 'WORKSPACE_WRITE', effect: 'WRITE', resultStatus: 'REJECTED' }}
      />
    );
    const evidence = screen.getByTestId('gate-hook-evidence');
    expect(evidence).toHaveTextContent('block-sensitive-env');
    expect(evidence).toHaveTextContent('pre_tool_call');
    expect(evidence).toHaveTextContent('same-sha');
    expect(evidence).toHaveTextContent('一致（未发生写入）');
  });

  it('H1 snapshots differ -> shows mismatched, never claims matched', () => {
    setModuleLocale('en-US');
    const h1Checks = [
      { gate: 'PATH_WHITELIST', label: 'path', status: 'PASS', detail: '' },
      {
        gate: 'DECLARATIVE_SECURITY_HOOK',
        label: 'hook',
        status: 'DENY',
        detail: 'blocked',
        evidence: {
          shortCircuitStage: 'pre_tool_call',
          ruleId: 'block-sensitive-env',
          beforeWorkspaceSha256: 'before-sha',
          afterWorkspaceSha256: 'after-sha',
          workspaceUnchanged: false
        }
      }
    ];
    render(
      <GatePipeline
        checks={h1Checks}
        selected={-1}
        context={{ toolKind: 'WORKSPACE_WRITE', effect: 'WRITE', resultStatus: 'REJECTED' }}
      />
    );
    const evidence = screen.getByTestId('gate-hook-evidence');
    expect(evidence).toHaveTextContent('before-sha');
    expect(evidence).toHaveTextContent('after-sha');
    expect(evidence).toHaveTextContent('Mismatched (difference observed)');
    expect(evidence).not.toHaveTextContent('Matched (no write occurred)');
  });

  it('H1 disabled -> expanded evidence only says not recorded', () => {
    setModuleLocale('en-US');
    const h1Checks = [
      { gate: 'PATH_WHITELIST', label: 'path', status: 'PASS', detail: '' },
      {
        gate: 'DECLARATIVE_SECURITY_HOOK',
        label: 'hook',
        status: 'NOT_ENABLED',
        detail: 'hooks disabled',
        evidence: { stage: 'pre_tool_call', enabled: false }
      }
    ];
    render(
      <GatePipeline
        checks={h1Checks}
        selected={-1}
        context={{ toolKind: 'WORKSPACE_WRITE', effect: 'WRITE', resultStatus: 'SUCCEEDED' }}
      />
    );
    expect(screen.getByTestId('gate-group-H1')).toHaveAttribute('data-status', 'NOT_ENABLED');
    fireEvent.click(screen.getByTestId('gate-group-H1'));
    const evidence = screen.getByTestId('gate-hook-evidence');
    expect(evidence).toHaveTextContent('Not recorded');
    expect(evidence).not.toHaveTextContent('Matched (no write occurred)');
    expect(evidence).not.toHaveTextContent('block-sensitive-env');
  });

  it('H1 require approval -> warning status with honest missing short-circuit stage', () => {
    setModuleLocale('en-US');
    const h1Checks = [
      { gate: 'PATH_WHITELIST', label: 'path', status: 'PASS', detail: '' },
      {
        gate: 'DECLARATIVE_SECURITY_HOOK',
        label: 'hook',
        status: 'REQUIRE_APPROVAL',
        detail: 'needs human approval',
        evidence: {
          stage: 'pre_tool_call',
          ruleId: 'approve-sensitive-write',
          ruleSetSha256: 'd'.repeat(64),
          matched: true
        }
      }
    ];
    render(
      <GatePipeline
        checks={h1Checks}
        selected={-1}
        context={{ toolKind: 'WORKSPACE_WRITE', effect: 'WRITE', resultStatus: 'SUCCEEDED' }}
      />
    );
    expect(screen.getByTestId('gate-group-H1')).toHaveAttribute('data-status', 'REQUIRE_APPROVAL');
    fireEvent.click(screen.getByTestId('gate-group-H1'));
    const evidence = screen.getByTestId('gate-hook-evidence');
    expect(evidence).toHaveTextContent('approve-sensitive-write');
    expect(evidence).toHaveTextContent('Not recorded');
  });
});
