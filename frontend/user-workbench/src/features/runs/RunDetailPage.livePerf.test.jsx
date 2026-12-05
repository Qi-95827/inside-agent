/**
 * 运行页到画布双层性能全链路集成回归（V9 Phase 3C · 闭环 HLD §4.2 M3 与复审 M1）。
 *
 * <p>不 mock `RunDetailPage`、`useRunExecution`、`RunFlowGraph` 与 `FlowNode`；仅以最小
 * `@xyflow/react` 容器壳复用真实 `FlowNode` 的 `React.memo` 比较器（`areFlowNodePropsEqual`）
 * 精确统计每个节点渲染体实际执行次数，并用可控 `EventSource` 分独立批次推送单节点
 * `TOOL_GATE_PROGRESS` 与连续 `MODEL_DELTA` 帧，且让 `TOOL_GATE_PROGRESS` 触发的
 * `executionView` 失效 refetch 真实落定并返回递增的 `generatedAt`，同时断言：
 * 1. 目标节点真实渲染出实时安检提示、流式态及刷新后的运行中耗时；
 * 2. 无关的**已完成兄弟（plan）**与**待执行兄弟（review）**在高频帧及真实 `generatedAt`
 *    刷新落定后，实际渲染执行次数均为 **0 新增**（节点级隔离）；
 * 3. `dagre.layout` 真实调用次数为 **0 新增**（布局级防重排）；
 * 4. 并行节点 `MODEL_DELTA` 绝不驱动 `activeNodeId` 切换或反复触发 `setCenter`（防视口抖动）。
 */

import { memo } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import dagre from '@dagrejs/dagre';
import RunDetailPage from './RunDetailPage';
import { areFlowNodePropsEqual } from '../workflows/RunFlowGraph';
import MotionProvider from '../../components/MotionProvider';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

const flowApi = vi.hoisted(() => ({
  fitView: vi.fn(),
  setCenter: vi.fn(),
  getZoom: vi.fn(() => 1)
}));

const nodeRenderCounts = vi.hoisted(() => new Map());
const trackedNodeCache = vi.hoisted(() => new WeakMap());
let capturedNodeCompare = null;

function getTrackedNodeComponent(NodeComponent) {
  if (!NodeComponent) return null;
  if (trackedNodeCache.has(NodeComponent)) return trackedNodeCache.get(NodeComponent);
  // 真实保留 FlowNode 的 React.memo 比较器（areFlowNodePropsEqual）：
  // 只有当真实比较器返回 false（或其未套 memo）时，内部 render 才会执行并计数。
  const Inner = NodeComponent.type ?? NodeComponent;
  const compare = NodeComponent.compare;
  capturedNodeCompare = compare ?? null;
  const Tracked = compare
    ? memo(function TrackedFlowNode(props) {
        const id = props?.data?.node?.id;
        if (id) nodeRenderCounts.set(id, (nodeRenderCounts.get(id) ?? 0) + 1);
        return <Inner {...props} />;
      }, compare)
    : function UntrackedFlowNode(props) {
        const id = props?.data?.node?.id;
        if (id) nodeRenderCounts.set(id, (nodeRenderCounts.get(id) ?? 0) + 1);
        return <Inner {...props} />;
      };
  trackedNodeCache.set(NodeComponent, Tracked);
  return Tracked;
}

const runsApiMock = vi.hoisted(() => ({
  get: vi.fn(),
  executionView: vi.fn(),
  toolApprovals: vi.fn(),
  forks: vi.fn(),
  rounds: vi.fn(),
  nodeDetail: vi.fn(),
  eventsPage: vi.fn()
}));

vi.mock('../../api/runs', () => ({
  runsApi: runsApiMock,
  reportUrl: () => '/api/report'
}));

vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => {} }));
vi.mock('../../components/ToastProvider', () => ({
  useToast: () => ({ success: () => {}, error: () => {}, info: () => {}, warning: () => {} })
}));
vi.mock('../auth/AuthGate', () => ({
  useAuth: () => ({ user: { id: 'u-1', username: 'dev', role: 'USER' } })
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
  ReactFlow: ({ nodes = [], nodeTypes = {} }) => (
    <div data-testid="wired-react-flow">
      {nodes.map(node => {
        const TrackedNode = getTrackedNodeComponent(nodeTypes[node.type]);
        return (
          <div key={node.id} data-testid={`wired-node-${node.id}`}>
            {TrackedNode ? <TrackedNode data={node.data} /> : null}
          </div>
        );
      })}
    </div>
  )
}));

class FakeEventSource {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.listeners = new Map();
    this.onopen = null;
    this.onerror = null;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  emit(type, payload) {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    for (const fn of this.listeners.get(type) ?? []) fn({ data });
  }

  close() {
    this.readyState = 2;
  }
}

const LIVE_DETAIL = {
  run: { ID: 'run-live', STATUS: 'RUNNING', RESULT: null },
  task: {
    ID: 'task-live',
    GOAL: '并行流式验证',
    TASK_STATUS: 'RUNNING',
    WORKSPACE_DELIVERED: false
  },
  agentAssemblies: []
};

/** 模拟后端每次投影生成全新的 generatedAt（与 ExecutionGraphProjector 真实行为一致）。 */
function makeFreshView(tickSeconds) {
  const generatedAt = new Date(
    Date.parse('2026-12-04T08:00:02Z') + tickSeconds * 1000
  ).toISOString();
  return {
    runId: 'run-live',
    taskId: 'task-live',
    runStatus: 'RUNNING',
    lastEventSeq: 5 + tickSeconds,
    nodes: [
      {
        id: 'plan',
        label: '规划',
        role: 'PLANNER',
        status: 'COMPLETED',
        kind: 'AGENT',
        startedAt: '2026-12-04T08:00:00Z',
        finishedAt: '2026-12-04T08:00:01Z'
      },
      {
        id: 'analyze',
        label: '分析',
        role: 'ANALYST',
        status: 'RUNNING',
        kind: 'AGENT',
        startedAt: '2026-12-04T08:00:01Z',
        finishedAt: null
      },
      {
        id: 'review',
        label: '审查',
        role: 'REVIEWER',
        status: 'PENDING',
        kind: 'AGENT',
        startedAt: null,
        finishedAt: null
      }
    ],
    edges: [
      { fromNodeId: 'plan', toNodeId: 'analyze' },
      { fromNodeId: 'analyze', toNodeId: 'review' }
    ],
    revisionEdges: [],
    focus: { active: [] },
    blocking: [],
    breakpoints: [],
    availableActions: [],
    generatedAt
  };
}

describe('RunDetailPage → RunFlowGraph 双层性能全链路集成（3C M3 / 复审 M1）', () => {
  let projectionTick = 0;

  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    nodeRenderCounts.clear();
    FakeEventSource.instances = [];
    flowApi.fitView.mockClear();
    flowApi.setCenter.mockClear();
    projectionTick = 0;
    vi.stubGlobal('EventSource', FakeEventSource);

    runsApiMock.get.mockResolvedValue(LIVE_DETAIL);
    runsApiMock.executionView.mockImplementation(async () => {
      projectionTick += 1;
      return makeFreshView(projectionTick);
    });
    runsApiMock.toolApprovals.mockResolvedValue([]);
    runsApiMock.forks.mockResolvedValue({ forks: [] });
    runsApiMock.rounds.mockResolvedValue([]);
    runsApiMock.nodeDetail.mockResolvedValue({ attempts: [], dependencies: [] });
    runsApiMock.eventsPage.mockResolvedValue({ events: [], nextCursor: 0 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('单节点高频 TOOL_GATE_PROGRESS + MODEL_DELTA 及真实 generatedAt 刷新期间：目标更新、已完成与待执行兄弟均 0 新增渲染、dagre.layout 0 新增', async () => {
    const layoutSpy = vi.spyOn(dagre, 'layout');
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } }
    });

    render(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <MotionProvider>
            <MemoryRouter initialEntries={['/runs/run-live']}>
              <Routes>
                <Route path="/runs/:runId" element={<RunDetailPage />} />
              </Routes>
            </MemoryRouter>
          </MotionProvider>
        </I18nProvider>
      </QueryClientProvider>
    );

    // 1. 等真实页面首屏数据、三类节点（已完成 / 运行中 / 待执行）与 SSE 连接全部建立完成。
    await screen.findByTestId('wired-node-plan');
    await screen.findByTestId('wired-node-analyze');
    await screen.findByTestId('wired-node-review');
    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThanOrEqual(1));

    const source = FakeEventSource.instances.at(-1);
    act(() => {
      source.open();
    });
    // 等待 onopen 触发的新鲜水位视图拉取和初始居中落定。
    await waitFor(() =>
      expect(runsApiMock.executionView.mock.calls.length).toBeGreaterThanOrEqual(2)
    );

    const baselinePlanRenders = nodeRenderCounts.get('plan') ?? 0;
    const baselineReviewRenders = nodeRenderCounts.get('review') ?? 0;
    const baselineAnalyzeRenders = nodeRenderCounts.get('analyze') ?? 0;
    const baselineDagreCalls = layoutSpy.mock.calls.length;
    const baselineSetCenterCalls = flowApi.setCenter.mock.calls.length;
    const callsBeforeBurst = runsApiMock.executionView.mock.calls.length;
    expect(baselineDagreCalls).toBeGreaterThanOrEqual(1);
    expect(baselinePlanRenders).toBeGreaterThanOrEqual(1);
    expect(baselineReviewRenders).toBeGreaterThanOrEqual(1);
    expect(capturedNodeCompare).toBe(areFlowNodePropsEqual);

    // 2. 分独立批次推送 TOOL_GATE_PROGRESS 与连续 5 帧 MODEL_DELTA，强制 6 次父页提交。
    act(() => {
      source.emit('TOOL_GATE_PROGRESS', {
        nodeId: 'analyze',
        text: 'workspace_write',
        detail: { gate: 'RISK_ASSESSMENT', status: 'HIGH' }
      });
    });
    for (let index = 0; index < 5; index += 1) {
      act(() => {
        source.emit('MODEL_DELTA', { nodeId: 'analyze', text: `delta-${index}` });
      });
    }

    // 3. 等待 TOOL_GATE_PROGRESS 触发的防抖失效真正发起 executionView refetch 并返回新 generatedAt。
    await waitFor(
      () => expect(runsApiMock.executionView.mock.calls.length).toBeGreaterThan(callsBeforeBurst),
      { timeout: 1500 }
    );
    // 确认运行中节点 analyze 确实吸收了新的 generatedAt（耗时由初始 2.0s 推进至 ≥4.0s）。
    await waitFor(() =>
      expect(screen.getByTestId('wired-node-analyze').textContent).toContain('4.0s')
    );

    // 4. 目标节点即时显示实时安检提示与流式微状态。
    const gate = await screen.findByTestId('flow-node-gate-analyze');
    expect(gate.textContent).toContain('workspace_write');
    expect(gate.textContent).toContain('HIGH');
    expect(screen.getByTestId('flow-node-live')).toBeInTheDocument();
    expect(screen.getByTestId('wired-node-analyze').textContent).toContain('流式输出中…');
    expect(nodeRenderCounts.get('analyze') ?? 0).toBeGreaterThan(baselineAnalyzeRenders);

    // 5. 双层性能核心断言（含真实 generatedAt 刷新之后）：
    // 无变化的已完成兄弟（plan）与待执行兄弟（review）均 0 新增渲染，Dagre 0 新增调用。
    expect(nodeRenderCounts.get('plan') ?? 0).toBe(baselinePlanRenders);
    expect(nodeRenderCounts.get('review') ?? 0).toBe(baselineReviewRenders);
    expect(layoutSpy.mock.calls.length).toBe(baselineDagreCalls);

    // 6. 高频 MODEL_DELTA 即使打到另一节点，也不得改变 activeNodeId 触发视口抖动。
    act(() => {
      source.emit('MODEL_DELTA', { nodeId: 'review', text: 'parallel-chunk' });
      source.emit('MODEL_DELTA', { nodeId: 'analyze', text: 'back-to-analyze' });
    });
    expect(flowApi.setCenter.mock.calls.length).toBe(baselineSetCenterCalls);
    expect(layoutSpy.mock.calls.length).toBe(baselineDagreCalls);
  });
});
