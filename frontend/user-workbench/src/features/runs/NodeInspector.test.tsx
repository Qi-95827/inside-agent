import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NodeInspector from './NodeInspector';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

vi.mock('./NodeGlassboxDialog', () => ({
  default: (props: {
    open?: boolean;
    activeSection?: string;
    breakpointPolicy?: { visible?: boolean };
  }) =>
    props.open ? (
      <div data-testid="glassbox-section">
        {props.activeSection}·{String(props.breakpointPolicy?.visible)}
      </div>
    ) : null
}));

const NodeInspectorAny = NodeInspector as unknown as (
  props: Record<string, unknown>
) => ReactElement;

const node = {
  id: 'write',
  label: '按授权修改',
  role: 'CODER',
  status: 'COMPLETED',
  kind: 'AGENT'
};

function detailWithModels(models: unknown[] = []) {
  return {
    result: '修改完成',
    attempts: [{ number: 1, models, tools: [] }],
    checks: [],
    inboundHandoffs: [],
    outboundHandoffs: [],
    checkReceipts: [],
    dependencies: []
  };
}

function renderInspector(overrides = {}) {
  const props = {
    runId: 'r1',
    taskId: 't1',
    node,
    detail: detailWithModels(),
    loading: false,
    error: null,
    hasBreakpoint: false,
    onToggleBreakpoint: vi.fn(),
    ...overrides
  };
  render(
    <I18nProvider initialLocale="zh-CN">
      <NodeInspectorAny {...props} />
    </I18nProvider>
  );
  return props;
}

describe('NodeInspector 双入口断点策略与省 Token 徽标', () => {
  beforeEach(() => setModuleLocale('zh-CN'));

  it('L1/L2 未设断点时隐藏断点入口，禁止新增', () => {
    renderInspector({
      breakpointPolicy: { visible: false, canAdd: false, canRemove: false }
    });
    expect(screen.queryByText('设断点')).not.toBeInTheDocument();
    expect(screen.queryByText('已设断点')).not.toBeInTheDocument();
  });

  it('L1/L2 已有断点时只展示「已设断点」并允许取消', async () => {
    const user = userEvent.setup();
    const props = renderInspector({
      hasBreakpoint: true,
      breakpointPolicy: { visible: true, canAdd: false, canRemove: true }
    });

    await user.click(screen.getByText('已设断点'));
    expect(props.onToggleBreakpoint).toHaveBeenCalledTimes(1);
  });

  it('L3 对未设断点节点展示可新增入口', () => {
    renderInspector({
      hasBreakpoint: false,
      breakpointPolicy: { visible: true, canAdd: true, canRemove: true }
    });
    expect(screen.getByText('设断点')).toBeInTheDocument();
  });

  it('累计省 Token 徽标按各次调用求和、取单次最高比例', () => {
    renderInspector({
      breakpointPolicy: { visible: true, canAdd: true, canRemove: true },
      detail: detailWithModels([
        { name: 'deepseek', payload: { context: { savedTokens: 120, savedPercent: 40 } } },
        { name: 'deepseek', payload: { context: { savedTokens: 80, savedPercent: 25 } } }
      ])
    });

    expect(
      screen.getByText('长文瘦身 · 各次调用累计节省 200 Token（单次最高 40%）')
    ).toBeInTheDocument();
  });

  it('没有压缩记录时不显示徽标', () => {
    renderInspector({
      breakpointPolicy: { visible: true, canAdd: true, canRemove: true },
      detail: detailWithModels([{ name: 'deepseek', payload: { context: { savedTokens: 0 } } }])
    });
    expect(screen.queryByText(/长文瘦身/)).not.toBeInTheDocument();
  });

  it('?glassbox=react 深链能正确打开 react 分区（修复历史遗漏）', () => {
    renderInspector({
      breakpointPolicy: { visible: true, canAdd: true, canRemove: true },
      glassboxRequest: { nodeId: 'write', section: 'react', nonce: 1 }
    });
    expect(screen.getByTestId('glassbox-section')).toHaveTextContent('react');
  });

  it('L1/L2 未设断点时，玻璃盒弹窗同样拿不到断点入口', () => {
    renderInspector({
      breakpointPolicy: { visible: false, canAdd: false, canRemove: false },
      glassboxRequest: { nodeId: 'write', section: 'result', nonce: 1 }
    });
    expect(screen.getByTestId('glassbox-section')).toHaveTextContent('result·false');
  });
});
