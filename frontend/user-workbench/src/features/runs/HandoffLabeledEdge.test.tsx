import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { EdgeProps } from '@xyflow/react';
import HandoffLabeledEdge from './HandoffLabeledEdge';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

// 只保留边组件自身依赖的渲染原语：不启动 React Flow 的布局与测量。
vi.mock('@xyflow/react', () => ({
  BaseEdge: () => <div data-testid="base-edge" />,
  EdgeLabelRenderer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  getBezierPath: () => ['M0,0 L1,1', 12, 34]
}));

const edge = { fromNodeId: 'analyze', toNodeId: 'write' };

function renderEdge(data: Record<string, unknown>) {
  const props = {
    id: 'edge-1',
    source: 'analyze',
    target: 'write',
    sourceX: 0,
    sourceY: 0,
    targetX: 120,
    targetY: 40,
    sourcePosition: 'right',
    targetPosition: 'left',
    data
  } as unknown as EdgeProps;
  return render(
    <I18nProvider initialLocale="zh-CN">
      <HandoffLabeledEdge {...props} />
    </I18nProvider>
  );
}

describe('HandoffLabeledEdge 显性交接胶囊', () => {
  it('showHandoffCapsule 为真时渲染可访问胶囊，无障碍名称区分起止节点，视觉保持简短', () => {
    setModuleLocale('zh-CN');
    renderEdge({
      edge,
      fromLabel: '分析',
      toLabel: '实现',
      showHandoffCapsule: true,
      onOpenHandoff: vi.fn()
    });

    expect(screen.getByTestId('base-edge')).toBeInTheDocument();
    const capsule = screen.getByTestId('edge-handoff-capsule-analyze:write');
    expect(capsule).toHaveAttribute('aria-label', '查看 分析 到 实现 的交接');
    expect(capsule).toHaveTextContent('交接');
  });

  it('未传节点名称时回退用节点 ID 区分多条依赖边', () => {
    setModuleLocale('zh-CN');
    renderEdge({ edge, showHandoffCapsule: true, onOpenHandoff: vi.fn() });

    const capsule = screen.getByTestId('edge-handoff-capsule-analyze:write');
    expect(capsule).toHaveAttribute('aria-label', '查看 analyze 到 write 的交接');
    expect(capsule).toHaveTextContent('交接');
  });

  it('showHandoffCapsule 为假时只画边线，不渲染胶囊', () => {
    setModuleLocale('zh-CN');
    renderEdge({ edge, showHandoffCapsule: false, onOpenHandoff: vi.fn() });

    expect(screen.getByTestId('base-edge')).toBeInTheDocument();
    expect(screen.queryByTestId('edge-handoff-capsule-analyze:write')).not.toBeInTheDocument();
  });

  it('鼠标点击只回调一次交接，并阻止冒泡到外层选边', async () => {
    setModuleLocale('zh-CN');
    const user = userEvent.setup();
    const onOpenHandoff = vi.fn();
    const onWrapperClick = vi.fn();
    render(
      <div onClick={onWrapperClick}>
        <I18nProvider initialLocale="zh-CN">
          <HandoffLabeledEdge
            {...({
              id: 'edge-1',
              source: 'analyze',
              target: 'write',
              sourceX: 0,
              sourceY: 0,
              targetX: 120,
              targetY: 40,
              sourcePosition: 'right',
              targetPosition: 'left',
              data: { edge, showHandoffCapsule: true, onOpenHandoff }
            } as unknown as EdgeProps)}
          />
        </I18nProvider>
      </div>
    );

    await user.click(screen.getByTestId('edge-handoff-capsule-analyze:write'));
    expect(onOpenHandoff).toHaveBeenCalledTimes(1);
    expect(onOpenHandoff.mock.calls[0][0]).toEqual(edge);
    expect(onOpenHandoff.mock.calls[0][1]).toBeInstanceOf(HTMLElement);
    expect(onWrapperClick).not.toHaveBeenCalled();
  });

  it('键盘 Enter / Space 同样只触发一次交接', async () => {
    setModuleLocale('zh-CN');
    const user = userEvent.setup();
    const onOpenHandoff = vi.fn();
    renderEdge({ edge, showHandoffCapsule: true, onOpenHandoff });
    const capsule = screen.getByTestId('edge-handoff-capsule-analyze:write');

    capsule.focus();
    await user.keyboard('{Enter}');
    expect(onOpenHandoff).toHaveBeenCalledTimes(1);

    await user.keyboard(' ');
    expect(onOpenHandoff).toHaveBeenCalledTimes(2);
  });
});
