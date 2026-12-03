import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RunFlowGraph, { edgeSelection } from './RunFlowGraph';
import { I18nProvider } from '../../i18n/I18nProvider';

// 保留真实 edgeTypes 与事件冒泡链路，仅替代 React Flow 的布局画布壳以便在 jsdom 内触发真实边与胶囊交互。
vi.mock('@xyflow/react', () => ({
  Background: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  ReactFlowProvider: ({ children }) => <>{children}</>,
  useReactFlow: () => ({ fitView: vi.fn() }),
  BaseEdge: ({ id }) => <div data-testid={`base-edge-${id}`} />,
  EdgeLabelRenderer: ({ children }) => <>{children}</>,
  getBezierPath: () => ['M0,0 L120,40', 60, 20],
  ReactFlow: ({ edges = [], edgeTypes = {}, onEdgeClick, onEdgeDoubleClick }) => (
    <div data-testid="mock-react-flow">
      {edges.map(edge => {
        const EdgeComponent = edgeTypes[edge.type];
        return (
          <div
            key={edge.id}
            data-testid={`rf-edge-${edge.id}`}
            onClick={event => onEdgeClick?.(event, edge)}
            onDoubleClick={event => onEdgeDoubleClick?.(event, edge)}
          >
            {EdgeComponent ? (
              <EdgeComponent
                id={edge.id}
                source={edge.source}
                target={edge.target}
                sourceX={0}
                sourceY={0}
                targetX={120}
                targetY={40}
                sourcePosition="right"
                targetPosition="left"
                data={edge.data}
                style={edge.style}
              />
            ) : (
              <span data-testid={`rf-default-edge-${edge.id}`}>{edge.label}</span>
            )}
          </div>
        );
      })}
    </div>
  )
}));

const dependency = { fromNodeId: 'analyze', toNodeId: 'write' };
const revisionEdge = {
  reviewerNodeId: 'review',
  targetNodeId: 'write',
  revisionCount: 1,
  maxRevisions: 2,
  lastVerdictJson: '{"decision":"REVISE_REQUIRED"}'
};

const nodes = [
  { id: 'analyze', label: '分析', role: 'ANALYST', status: 'COMPLETED', kind: 'AGENT' },
  { id: 'write', label: '实现', role: 'CODER', status: 'RUNNING', kind: 'AGENT' },
  { id: 'review', label: '审查', role: 'REVIEWER', status: 'PENDING', kind: 'AGENT' }
];

function renderGraph(props = {}) {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <RunFlowGraph
        runId="run-1"
        nodes={nodes}
        edges={[dependency]}
        revisionEdges={[]}
        {...props}
      />
    </I18nProvider>
  );
}

describe('RunFlowGraph 边点击载荷契约', () => {
  it('依赖边返回依赖投影，反思回边返回结构化回边且不带依赖字段', () => {
    expect(edgeSelection({ data: { edge: dependency } })).toEqual({
      revisionEdge: null,
      edge: dependency
    });

    const picked = edgeSelection({ data: { revisionEdge } });
    expect(picked.revisionEdge).toBe(revisionEdge);
    // 关键回归：反思回边没有 data.edge，绝不能返回 undefined 让页面去读 toNodeId 而抛 TypeError。
    expect(picked.edge).toBeNull();
  });

  it('空载荷不会伪造依赖或回边', () => {
    expect(edgeSelection(undefined)).toEqual({ revisionEdge: null, edge: null });
    expect(edgeSelection({ data: {} })).toEqual({ revisionEdge: null, edge: null });
  });

  it('图中展示双击依赖边的可见提示', async () => {
    renderGraph({ nodes: [], edges: [], revisionEdges: [] });
    const hint = await screen.findByRole('note');
    expect(hint.textContent).toMatch(/双击依赖边可打开交接透视|Double-click a dependency edge/);
  });

  it('依赖边交接胶囊、边单击/双击与反思回边点击在同一画布中共存互不串扰', async () => {
    const user = userEvent.setup();
    const onSelectEdge = vi.fn();
    const onSelectRevisionEdge = vi.fn();
    const onOpenHandoff = vi.fn();

    renderGraph({
      edges: [dependency],
      revisionEdges: [revisionEdge],
      showHandoffCapsule: true,
      onSelectEdge,
      onSelectRevisionEdge,
      onOpenHandoff
    });

    // 1. 点击交接胶囊：只打开交接抽屉一次，且阻止冒泡不触发 onSelectEdge；同时校验区分端点的 aria-label。
    const capsule = screen.getByTestId('edge-handoff-capsule-analyze:write');
    expect(capsule).toHaveAttribute('aria-label', '查看 分析 到 实现 的交接');
    expect(capsule).toHaveTextContent('交接');
    await user.click(capsule);
    expect(onOpenHandoff).toHaveBeenCalledTimes(1);
    expect(onOpenHandoff).toHaveBeenLastCalledWith(dependency, capsule);
    expect(onSelectEdge).not.toHaveBeenCalled();
    expect(onSelectRevisionEdge).not.toHaveBeenCalled();

    // 2. 键盘 Enter / Space 激活胶囊同样不触发选边。
    capsule.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onOpenHandoff).toHaveBeenCalledTimes(3);
    expect(onSelectEdge).not.toHaveBeenCalled();

    // 3. 单击依赖边本体只选边，不打开交接抽屉。
    await user.click(screen.getByTestId('base-edge-analyze:write'));
    expect(onSelectEdge).toHaveBeenCalledTimes(1);
    expect(onSelectEdge).toHaveBeenCalledWith(dependency);
    expect(onOpenHandoff).toHaveBeenCalledTimes(3);

    // 4. 双击依赖边打开交接透视。
    fireEvent.doubleClick(screen.getByTestId('rf-edge-analyze:write'));
    expect(onOpenHandoff).toHaveBeenCalledTimes(4);
    expect(onOpenHandoff).toHaveBeenLastCalledWith(dependency, null);

    // 5. 点击反思回边只触发 onSelectRevisionEdge，不串到依赖边。
    await user.click(screen.getByTestId('rf-edge-revision:review:write'));
    expect(onSelectRevisionEdge).toHaveBeenCalledTimes(1);
    expect(onSelectRevisionEdge).toHaveBeenCalledWith(revisionEdge);
    expect(onSelectEdge).toHaveBeenCalledTimes(1);
    expect(onOpenHandoff).toHaveBeenCalledTimes(4);
  });

  it('L1 关闭交接胶囊时仍保留依赖边与反思回边交互', async () => {
    const user = userEvent.setup();
    const onSelectEdge = vi.fn();
    const onSelectRevisionEdge = vi.fn();
    const onOpenHandoff = vi.fn();

    renderGraph({
      edges: [dependency],
      revisionEdges: [revisionEdge],
      showHandoffCapsule: false,
      onSelectEdge,
      onSelectRevisionEdge,
      onOpenHandoff
    });

    expect(screen.queryByTestId('edge-handoff-capsule-analyze:write')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('base-edge-analyze:write'));
    expect(onSelectEdge).toHaveBeenCalledWith(dependency);
    fireEvent.doubleClick(screen.getByTestId('rf-edge-analyze:write'));
    expect(onOpenHandoff).toHaveBeenCalledWith(dependency, null);
    await user.click(screen.getByTestId('rf-edge-revision:review:write'));
    expect(onSelectRevisionEdge).toHaveBeenCalledWith(revisionEdge);
  });
});
