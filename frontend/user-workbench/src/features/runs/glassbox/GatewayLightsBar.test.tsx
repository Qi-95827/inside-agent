/**
 * 6 道安检门概要灯条测试（V9 Phase 3C，闭环 M2）。
 *
 * <p>最关键的断言是「未记录 ≠ SKIP」：审批拒绝会提前返回，后端不会写入 `CANCEL_STATE`；
 * 概要槽位必须显示中性「未记录（未执行）」，逐调用面板则照原序展示真实记录。
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import GatewayLightsBar, { CORE_GATE_SLOTS, gateSlotState } from './GatewayLightsBar';
import { I18nProvider } from '../../../i18n/I18nProvider';
import { setModuleLocale } from '../../../i18n';

function renderBar(props = {}) {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <GatewayLightsBar {...props} />
    </I18nProvider>
  );
}

/** 审批拒绝：PATH_WHITELIST → RISK_ASSESSMENT(HIGH) → DYNAMIC_APPROVAL(DENY)，无 CANCEL_STATE。 */
const DENIED_BEFORE_CANCEL = [
  { gate: 'OWNERSHIP_AND_SCOPE', status: 'PASS' },
  { gate: 'TOOL_REGISTRY_GRANT', status: 'PASS' },
  { gate: 'BUDGET_AND_LOOP', status: 'PASS' },
  { gate: 'ARGUMENT_SCHEMA', status: 'PASS' },
  { gate: 'PATH_WHITELIST', status: 'PASS' },
  { gate: 'RISK_ASSESSMENT', status: 'HIGH' },
  { gate: 'DYNAMIC_APPROVAL', status: 'DENY' }
];

describe('gateSlotState', () => {
  it('PASS / DENY / SKIP / 风险分级 / 未记录严格区分', () => {
    expect(gateSlotState('PASS')).toBe('pass');
    expect(gateSlotState('DENY')).toBe('deny');
    expect(gateSlotState('SKIP')).toBe('skip');
    expect(gateSlotState('LOW')).toBe('risk-low');
    expect(gateSlotState('MEDIUM')).toBe('risk-medium');
    expect(gateSlotState('HIGH')).toBe('risk-high');
    expect(gateSlotState(undefined)).toBe('unrecorded');
    expect(gateSlotState('UNKNOWN')).toBe('unrecorded');
  });
});

describe('GatewayLightsBar', () => {
  it('始终渲染 6 个核心主关槽位', () => {
    setModuleLocale('zh-CN');
    renderBar({ checks: [] });

    for (const gate of CORE_GATE_SLOTS) {
      expect(screen.getByTestId(`gateway-light-${gate}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('gateway-lights-empty')).toBeInTheDocument();
  });

  it('审批拒绝提前返回：缺失的 CANCEL_STATE 显示「未记录」，绝不冒充 SKIP', () => {
    setModuleLocale('zh-CN');
    renderBar({ checks: DENIED_BEFORE_CANCEL });

    const cancel = screen.getByTestId('gateway-light-CANCEL_STATE');
    expect(cancel).toHaveAttribute('data-status', 'unrecorded');
    expect(cancel.textContent).toContain('未记录');
    expect(cancel.textContent).not.toContain('明确跳过');

    // 已记录的真实高风险与拦截如实显示。
    expect(screen.getByTestId('gateway-light-RISK_ASSESSMENT')).toHaveAttribute(
      'data-status',
      'risk-high'
    );
    expect(screen.getByTestId('gateway-light-DYNAMIC_APPROVAL')).toHaveAttribute(
      'data-status',
      'deny'
    );
  });

  it('后端显式 SKIP 与风险 LOW/MEDIUM 各自成态', () => {
    setModuleLocale('zh-CN');
    renderBar({
      checks: [
        { gate: 'PATH_WHITELIST', status: 'SKIP' },
        { gate: 'RISK_ASSESSMENT', status: 'LOW' },
        { gate: 'DYNAMIC_APPROVAL', status: 'MEDIUM' }
      ]
    });

    const path = screen.getByTestId('gateway-light-PATH_WHITELIST');
    expect(path).toHaveAttribute('data-status', 'skip');
    expect(path.textContent).toContain('明确跳过');
    expect(screen.getByTestId('gateway-light-RISK_ASSESSMENT')).toHaveAttribute(
      'data-status',
      'risk-low'
    );
    expect(screen.getByTestId('gateway-light-DYNAMIC_APPROVAL')).toHaveAttribute(
      'data-status',
      'risk-medium'
    );
  });

  it('附加关按后端数组原序追加，不重排', () => {
    setModuleLocale('zh-CN');
    renderBar({
      checks: [
        { gate: 'PATH_WHITELIST', status: 'PASS' },
        { gate: 'RISK_ASSESSMENT', status: 'LOW' },
        { gate: 'DYNAMIC_APPROVAL', status: 'PASS' },
        { gate: 'CANCEL_STATE', status: 'PASS' },
        { gate: 'EDITED_ARGS_REVALIDATION', status: 'PASS' }
      ]
    });

    const container = screen.getByTestId('gateway-lights');
    const slots = Array.from(container.querySelectorAll('[data-testid^="gateway-light-"]')).map(
      node => node.getAttribute('data-testid')
    );
    // 核心 6 槽在前（固定顺序），附加关按 checks 出现顺序追加。
    expect(slots.slice(0, 6)).toEqual([
      'gateway-light-OWNERSHIP_AND_SCOPE',
      'gateway-light-TOOL_REGISTRY_GRANT',
      'gateway-light-BUDGET_AND_LOOP',
      'gateway-light-ARGUMENT_SCHEMA',
      'gateway-light-PATH_WHITELIST',
      'gateway-light-CANCEL_STATE'
    ]);
    expect(slots.slice(6)).toEqual([
      'gateway-light-RISK_ASSESSMENT',
      'gateway-light-DYNAMIC_APPROVAL',
      'gateway-light-EDITED_ARGS_REVALIDATION'
    ]);
  });

  it('标注「#k / 共 n 次」与工具名，并提供全部逐次调用入口', () => {
    setModuleLocale('zh-CN');
    const onOpenAllCalls = vi.fn();
    renderBar({
      checks: [{ gate: 'OWNERSHIP_AND_SCOPE', status: 'PASS' }],
      callIndex: 2,
      callCount: 2,
      toolName: 'workspace_write',
      onOpenAllCalls
    });

    expect(screen.getByTestId('gateway-lights-call-seq').textContent).toContain('#2');
    expect(screen.getByTestId('gateway-lights-call-seq').textContent).toContain('2');
    expect(screen.getByTestId('gateway-lights-call-seq').textContent).toContain('workspace_write');

    const viewAll = screen.getByRole('button', { name: '查看全部逐次调用' });
    viewAll.click();
    expect(onOpenAllCalls).toHaveBeenCalledTimes(1);
  });

  it('英文界面使用英文状态文案', () => {
    setModuleLocale('en-US');
    render(
      <I18nProvider initialLocale="en-US">
        <GatewayLightsBar checks={[{ gate: 'PATH_WHITELIST', status: 'SKIP' }]} />
      </I18nProvider>
    );
    expect(
      within(screen.getByTestId('gateway-light-PATH_WHITELIST')).getByText('Skipped')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('gateway-light-CANCEL_STATE')).getByText(/Not recorded/)
    ).toBeInTheDocument();
  });
});
