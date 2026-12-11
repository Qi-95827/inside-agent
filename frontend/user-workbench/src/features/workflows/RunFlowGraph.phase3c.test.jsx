/**
 * 运行画布生命感与双层性能契约（V9 Phase 3C）。
 *
 * <p>本文件用真实的 `RunFlowGraph` 组件（仅替换 React Flow 的画布壳以便在 jsdom 里触发
 * 节点/边/移动事件），验证：
 * - 「跟随执行」不抢权：程序化移动不误解、真实拖拽立即解除、按钮永不置灰；
 * - 节点级渲染隔离：`FlowNode` 比较器纳入 `liveGate` / `pendingApproval`；
 * - 布局级防重排：状态变化不重算 Dagre，只有拓扑变化才重算；
 * - 交接光点：命中边出现一次性光点，`prefers-reduced-motion` 下降级为静态光点。
 */

import { Profiler } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dagre from '@dagrejs/dagre';
import RunFlowGraph, {
  areFlowNodePropsEqual,
  shouldReleaseFollow,
  topologyKeyOf
} from './RunFlowGraph';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';
import { ThemeModeProvider } from '../../theme/ThemeModeProvider';
import { THEME_MODE_STORAGE_KEY } from '../../theme/workbenchTheme';

const flowApi = vi.hoisted(() => ({
  fitView: vi.fn(),
  setCenter: vi.fn(),
  getZoom: vi.fn(() => 1)
}));

vi.mock('@xyflow/react', () => ({
  Background: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  ReactFlowProvider: ({ children }) => <>{children}</>,
  useReactFlow: () => flowApi,
  BaseEdge: ({ id }) => <div data-testid={`base-edge-${id}`} />,
  EdgeLabelRenderer: ({ children }) => <>{children}</>,
  getBezierPath: () => ['M0,0 L120,40', 60, 20],
  ReactFlow: ({
    nodes = [],
    edges = [],
    nodeTypes = {},
    edgeTypes = {},
    onMoveStart,
    forceColorMode
  }) => (
    <div data-testid="mock-react-flow" data-color-mode={forceColorMode ?? ''}>
      <button
        type="button"
        data-testid="simulate-user-move"
        onClick={() => onMoveStart?.({ type: 'mousedown' })}
      >
        user-move
      </button>
      <button
        type="button"
        data-testid="simulate-programmatic-move"
        onClick={() => onMoveStart?.(null)}
      >
        programmatic-move
      </button>
      <button
        type="button"
        data-testid="simulate-internal-move"
        onClick={() => onMoveStart?.({ internal: true })}
      >
        internal-move
      </button>
      {nodes.map(node => {
        const NodeComponent = nodeTypes[node.type];
        return (
          <div key={node.id} data-testid={`rf-node-${node.id}`}>
            {NodeComponent ? <NodeComponent data={node.data} /> : null}
          </div>
        );
      })}
      {edges.map(edge => {
        const EdgeComponent = edgeTypes[edge.type];
        return (
          <div key={edge.id} data-testid={`rf-edge-${edge.id}`}>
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
            ) : null}
          </div>
        );
      })}
    </div>
  )
}));

const baseNodes = [
  { id: 'analyze', label: '分析', role: 'ANALYST', status: 'COMPLETED', kind: 'AGENT' },
  { id: 'write', label: '实现', role: 'CODER', status: 'RUNNING', kind: 'AGENT' },
  { id: 'review', label: '审查', role: 'REVIEWER', status: 'PENDING', kind: 'AGENT' }
];

const edges = [{ fromNodeId: 'analyze', toNodeId: 'write' }];

function renderGraph(props = {}) {
  return render(
    <I18nProvider initialLocale="zh-CN">
      <RunFlowGraph runId="run-1" nodes={baseNodes} edges={edges} revisionEdges={[]} {...props} />
    </I18nProvider>
  );
}

describe('3C 纯函数契约', () => {
  it('topologyKeyOf 只随拓扑变化，状态/计时/文本变化不改变它', () => {
    const first = topologyKeyOf(baseNodes, edges, 224, 88, 38);
    const statusChanged = baseNodes.map(node =>
      node.id === 'write' ? { ...node, status: 'COMPLETED' } : node
    );
    expect(topologyKeyOf(statusChanged, edges, 224, 88, 38)).toBe(first);
    expect(
      topologyKeyOf([...baseNodes, { id: 'extra', status: 'PENDING' }], edges, 224, 88, 38)
    ).not.toBe(first);
    expect(topologyKeyOf(baseNodes, [], 224, 88, 38)).not.toBe(first);
    expect(topologyKeyOf(baseNodes, edges, 150, 64, 24)).not.toBe(first);
  });

  it('shouldReleaseFollow 按事件来源识别真实手势，程序化空事件与内部事件绝不解除', () => {
    expect(shouldReleaseFollow({ type: 'mousedown' })).toBe(true);
    expect(shouldReleaseFollow({ type: 'wheel' })).toBe(true);
    expect(shouldReleaseFollow(null)).toBe(false);
    expect(shouldReleaseFollow(undefined)).toBe(false);
    expect(shouldReleaseFollow({ internal: true })).toBe(false);
  });

  it('FlowNode 比较器显式纳入 liveGate 与 pendingApproval', () => {
    const base = {
      data: {
        node: baseNodes[0],
        selected: false,
        hasBreakpoint: false,
        compact: false,
        generatedAt: 1,
        onSelect: () => {},
        t: () => '',
        activity: null,
        streaming: false,
        liveGate: null,
        pendingApproval: false
      }
    };
    expect(areFlowNodePropsEqual(base, base)).toBe(true);
    // gate 变化：必须重绘目标节点。
    expect(
      areFlowNodePropsEqual(base, {
        data: { ...base.data, liveGate: { gate: 'RISK_ASSESSMENT', status: 'HIGH' } }
      })
    ).toBe(false);
    // 待审批状态变化：必须重绘。
    expect(areFlowNodePropsEqual(base, { data: { ...base.data, pendingApproval: true } })).toBe(
      false
    );
    // 引用完全相同的兄弟节点：跳过重绘。
    expect(areFlowNodePropsEqual(base, { data: { ...base.data } })).toBe(true);
  });
});

describe('跟随执行开关', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.useFakeTimers();
    flowApi.setCenter.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('默认开启；程序化空事件不解除；居中后立即拖拽（0ms）与活跃节点变空后拖拽均立即解除（M3）', () => {
    const { rerender } = renderGraph({ activeNodeId: 'write' });
    const toggle = screen.getByTestId('flow-follow-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(flowApi.setCenter).toHaveBeenCalledTimes(1);

    // 程序化 fitView / setCenter 传 null 或 internal 事件：绝不误解除跟随。
    fireEvent.click(screen.getByTestId('simulate-programmatic-move'));
    fireEvent.click(screen.getByTestId('simulate-internal-move'));
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    // 居中刚刚发生（0ms，不推进定时器），用户真实拖拽仍必须立即解除跟随。
    fireEvent.click(screen.getByTestId('simulate-user-move'));
    expect(screen.getByTestId('flow-follow-toggle')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('flow-follow-toggle')).toBeEnabled();

    // 重新开启跟随触发一次新居中，紧接着活跃节点变空（触发 effect 清理），再拖拽仍必须立即解除。
    fireEvent.click(screen.getByTestId('flow-follow-toggle'));
    expect(screen.getByTestId('flow-follow-toggle')).toHaveAttribute('aria-pressed', 'true');
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <RunFlowGraph
          runId="run-1"
          nodes={baseNodes}
          edges={edges}
          revisionEdges={[]}
          activeNodeId={null}
        />
      </I18nProvider>
    );
    fireEvent.click(screen.getByTestId('simulate-user-move'));
    expect(screen.getByTestId('flow-follow-toggle')).toHaveAttribute('aria-pressed', 'false');
  });

  it('ReactFlow 透传 forceColorMode 随 ThemeModeProvider 浅深切换联动', () => {
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, 'dark');
    try {
      render(
        <ThemeModeProvider>
          <I18nProvider initialLocale="zh-CN">
            <RunFlowGraph runId="run-1" nodes={baseNodes} edges={edges} revisionEdges={[]} />
          </I18nProvider>
        </ThemeModeProvider>
      );
      expect(screen.getByTestId('mock-react-flow')).toHaveAttribute('data-color-mode', 'dark');
    } finally {
      window.localStorage.clear();
    }
  });

  it('prefers-reduced-motion 下 fitView 与 setCenter 均以 duration: 0 瞬切', () => {
    flowApi.fitView.mockClear();
    flowApi.setCenter.mockClear();
    globalThis.__wbMedia.set('(prefers-reduced-motion: reduce)', true);

    renderGraph({ activeNodeId: 'write' });
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(flowApi.setCenter).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      expect.objectContaining({ duration: 0 })
    );
    expect(flowApi.fitView).toHaveBeenCalledWith(expect.objectContaining({ duration: 0 }));
  });

  it('未手动拖拽时展开右侧检视片自动重适配视口，用户手动拖拽后再切换则保持自定义视口', () => {
    const { rerender } = renderGraph({ inspectorOpen: false });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    flowApi.fitView.mockClear();

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <RunFlowGraph
          runId="run-1"
          nodes={baseNodes}
          edges={edges}
          revisionEdges={[]}
          inspectorOpen={true}
        />
      </I18nProvider>
    );
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(flowApi.fitView).toHaveBeenCalledTimes(1);

    flowApi.fitView.mockClear();
    fireEvent.click(screen.getByTestId('simulate-user-move'));
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <RunFlowGraph
          runId="run-1"
          nodes={baseNodes}
          edges={edges}
          revisionEdges={[]}
          inspectorOpen={false}
        />
      </I18nProvider>
    );
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(flowApi.fitView).not.toHaveBeenCalled();
  });
});

describe('画布微状态（零额外请求）', () => {
  beforeEach(() => setModuleLocale('zh-CN'));

  it('目标节点展示实时安检提示，切换后只影响新目标节点', () => {
    const { rerender } = renderGraph({
      liveGateByNode: new Map([
        ['write', { tool: 'workspace_write', gate: 'RISK_ASSESSMENT', status: 'HIGH' }]
      ])
    });
    expect(screen.getByTestId('flow-node-gate-write').textContent).toContain('workspace_write');
    expect(screen.getByTestId('flow-node-gate-write').textContent).toContain('HIGH');

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <RunFlowGraph
          runId="run-1"
          nodes={baseNodes}
          edges={edges}
          revisionEdges={[]}
          liveGateByNode={
            new Map([
              ['analyze', { tool: 'workspace_read', gate: 'PATH_WHITELIST', status: 'PASS' }]
            ])
          }
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('flow-node-gate-analyze').textContent).toContain('workspace_read');
    expect(screen.queryByTestId('flow-node-gate-write')).toBeNull();
  });

  it('真实待审批记录点亮节点徽标（不依赖 DYNAMIC_APPROVAL 帧）', () => {
    renderGraph({ pendingApprovalIds: new Set(['write']) });
    expect(screen.getByTestId('flow-node-pending').textContent).toContain('待审批');
  });
});

describe('布局层防重排', () => {
  beforeEach(() => setModuleLocale('zh-CN'));

  it('状态刷新不重算 Dagre，只有拓扑变化才重算', () => {
    const layoutSpy = vi.spyOn(dagre, 'layout');
    try {
      const { rerender } = renderGraph();
      const initialCalls = layoutSpy.mock.calls.length;
      expect(initialCalls).toBeGreaterThanOrEqual(1);

      const statusChanged = baseNodes.map(node =>
        node.id === 'write' ? { ...node, status: 'COMPLETED' } : node
      );
      rerender(
        <I18nProvider initialLocale="zh-CN">
          <RunFlowGraph runId="run-1" nodes={statusChanged} edges={edges} revisionEdges={[]} />
        </I18nProvider>
      );
      expect(layoutSpy.mock.calls.length).toBe(initialCalls);

      rerender(
        <I18nProvider initialLocale="zh-CN">
          <RunFlowGraph
            runId="run-1"
            nodes={[...statusChanged, { id: 'extra', status: 'PENDING' }]}
            edges={[...edges, { fromNodeId: 'write', toNodeId: 'extra' }]}
            revisionEdges={[]}
          />
        </I18nProvider>
      );
      expect(layoutSpy.mock.calls.length).toBeGreaterThan(initialCalls);
    } finally {
      layoutSpy.mockRestore();
    }
  });
});

describe('交接光点', () => {
  beforeEach(() => setModuleLocale('zh-CN'));

  it('命中边出现一次性光点，播完自动清除', async () => {
    renderGraph({ pulse: { edgeId: 'analyze:write', runSeq: 12 }, showHandoffCapsule: true });
    expect(screen.getByTestId('edge-pulse-analyze:write')).toBeInTheDocument();
    // 750ms 后自动清除，绝不无限循环闪烁。
    await waitFor(() => expect(screen.queryByTestId('edge-pulse-analyze:write')).toBeNull(), {
      timeout: 2000
    });
  });

  it('prefers-reduced-motion 下保留静态光点但不做位移动画', () => {
    globalThis.__wbMedia.set('(prefers-reduced-motion: reduce)', true);
    renderGraph({ pulse: { edgeId: 'analyze:write', runSeq: 3 } });
    const pulse = screen.getByTestId('edge-pulse-analyze:write');
    expect(pulse).toBeInTheDocument();
    expect(pulse.querySelector('animateMotion')).toBeNull();
  });

  it('同帧批量传入两个不同下游的脉冲时两条边同时各播一次并自动清除（M2）', async () => {
    const fanoutEdges = [
      { fromNodeId: 'analyze', toNodeId: 'write' },
      { fromNodeId: 'analyze', toNodeId: 'review' }
    ];
    renderGraph({
      edges: fanoutEdges,
      pulses: [
        { runId: 'run-1', edgeId: 'analyze:write', runSeq: 10 },
        { runId: 'run-1', edgeId: 'analyze:review', runSeq: 11 }
      ]
    });

    expect(screen.getByTestId('edge-pulse-analyze:write')).toBeInTheDocument();
    expect(screen.getByTestId('edge-pulse-analyze:review')).toBeInTheDocument();
    await waitFor(
      () => {
        expect(screen.queryByTestId('edge-pulse-analyze:write')).toBeNull();
        expect(screen.queryByTestId('edge-pulse-analyze:review')).toBeNull();
      },
      { timeout: 2000 }
    );
  });

  it('脉冲期间切到已缓存的同名边运行时，画布首次提交（useEffect 前）即无旧光点（M2）', () => {
    const runBCommits = [];
    let currentRunId = 'run-a';

    const { rerender } = render(
      <I18nProvider initialLocale="zh-CN">
        <Profiler
          id="flow-graph-switch"
          onRender={() => {
            if (currentRunId === 'run-b') {
              // Profiler.onRender 在 DOM 提交后、useEffect 执行前同步触发：
              // 若依赖 useEffect 清理旧 pulseEdgeId，此处会捕获到 run-b 首次提交残留旧光点。
              runBCommits.push(
                Boolean(document.querySelector('[data-testid="edge-pulse-analyze:write"]'))
              );
            }
          }}
        >
          <RunFlowGraph
            runId="run-a"
            nodes={baseNodes}
            edges={edges}
            revisionEdges={[]}
            pulses={[{ runId: 'run-a', edgeId: 'analyze:write', runSeq: 12 }]}
          />
        </Profiler>
      </I18nProvider>
    );

    expect(screen.getByTestId('edge-pulse-analyze:write')).toBeInTheDocument();

    // 脉冲仍在播放中，切到已缓存且包含完全同名边 analyze:write 的 run-b；
    // 即使上层仍短暂残留旧 runId 的脉冲对象或已清空为 []，画布首次提交都必须零旧光点。
    currentRunId = 'run-b';
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <Profiler
          id="flow-graph-switch"
          onRender={() => {
            if (currentRunId === 'run-b') {
              runBCommits.push(
                Boolean(document.querySelector('[data-testid="edge-pulse-analyze:write"]'))
              );
            }
          }}
        >
          <RunFlowGraph
            runId="run-b"
            nodes={baseNodes}
            edges={edges}
            revisionEdges={[]}
            pulses={[{ runId: 'run-a', edgeId: 'analyze:write', runSeq: 12 }]}
          />
        </Profiler>
      </I18nProvider>
    );

    expect(runBCommits.length).toBeGreaterThanOrEqual(1);
    expect(runBCommits.every(hasPulse => hasPulse === false)).toBe(true);
    expect(screen.queryByTestId('edge-pulse-analyze:write')).toBeNull();
  });
});
