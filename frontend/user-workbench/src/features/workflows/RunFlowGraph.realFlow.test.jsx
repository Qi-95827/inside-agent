/**
 * 真实 `@xyflow/react` 13.x 受控节点可见性与连线保持回归测试（不 Mock `@xyflow/react`）。
 *
 * <p>锁死真实生产线上「开始执行 / 模型流式吐字（MODEL_DELTA）期间流程图整张隐身、节点完成后才弹出」
 * 这一缺陷不再复发：
 * 1. 不替换 `<ReactFlow>` 容器，让 `@xyflow/system` 真实的 `adoptUserNodes`、`parseHandles`、
 *    `nodeHasDimensions`、`isNodeInitialized` 与 `NodeWrapper` 的 `visibility` 计算全链路执行；
 * 2. 验证受控 `nodes` 刷新（计时推进、流式态切换、安检门提示切换）期间：
 *    - 所有 `.react-flow__node` 始终保持 `visibility: visible`，绝不退回 `hidden`；
 *    - 依赖边 `.react-flow__edge` 始终保持挂载，绝不因 `handleBounds` 丢失而卸载；
 * 3. 验证 `useRunStream` / `RunDetailPage` 在高频 `MODEL_DELTA` 推送期间：
 *    - `gatesByNode` 保持原 Map 引用不变，不连累画布重建；
 *    - 整张真实 React Flow 画布的节点与连线全程可见不闪隐。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RunFlowGraph from './RunFlowGraph';
import RunDetailPage from '../runs/RunDetailPage';
import MotionProvider from '../../components/MotionProvider';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';
import { ThemeModeProvider } from '../../theme/ThemeModeProvider';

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

/**
 * 模拟真实浏览器 ResizeObserver：只在 `observe(target)` 时把 target 记入待测队列，
 * 由测试显式调用 `flushResizeObservers()` 触发，从而精确复现「同步重渲染与异步测量之间」
 * `visibility: hidden` 的真实窗口。
 */
const observedEntries = new Set();

class ControllableResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
  }

  observe(target) {
    this.targets.add(target);
    observedEntries.add({ observer: this, target });
  }

  unobserve(target) {
    this.targets.delete(target);
  }

  disconnect() {
    this.targets.clear();
  }
}

function flushResizeObservers() {
  const byObserver = new Map();
  for (const item of observedEntries) {
    if (!item.observer.targets.has(item.target)) continue;
    const list = byObserver.get(item.observer) ?? [];
    const width = item.target?.offsetWidth || 224;
    const height = item.target?.offsetHeight || 88;
    list.push({
      target: item.target,
      contentRect: { width, height, top: 0, left: 0, right: width, bottom: height },
      borderBoxSize: [{ inlineSize: width, blockSize: height }],
      contentBoxSize: [{ inlineSize: width, blockSize: height }]
    });
    byObserver.set(item.observer, list);
  }
  for (const [observer, entries] of byObserver.entries()) {
    observer.callback(entries, observer);
  }
}

const SAMPLE_NODES = [
  {
    id: 'n1',
    label: '分析授权文件',
    role: 'ANALYST',
    status: 'RUNNING',
    kind: 'AGENT',
    startedAt: '2026-12-05T06:00:00Z',
    finishedAt: null
  },
  {
    id: 'n2',
    label: '按授权修改',
    role: 'CODER',
    status: 'PENDING',
    kind: 'AGENT',
    startedAt: null,
    finishedAt: null
  },
  {
    id: 'n3',
    label: '独立审查修改证据',
    role: 'REVIEWER',
    status: 'PENDING',
    kind: 'AGENT',
    startedAt: null,
    finishedAt: null
  }
];

const SAMPLE_EDGES = [
  { fromNodeId: 'n1', toNodeId: 'n2' },
  { fromNodeId: 'n2', toNodeId: 'n3' }
];

function installReactFlowDomGeometry() {
  const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  const originalOffsetHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'offsetHeight'
  );
  const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
  const originalDOMMatrixReadOnly = window.DOMMatrixReadOnly;
  const originalResizeObserver = globalThis.ResizeObserver;

  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      if (this.classList?.contains('react-flow')) return 1200;
      if (this.classList?.contains('react-flow__node')) return 224;
      if (this.classList?.contains('react-flow__handle')) return 6;
      return 224;
    }
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      if (this.classList?.contains('react-flow')) return 600;
      if (this.classList?.contains('react-flow__node')) return 88;
      if (this.classList?.contains('react-flow__handle')) return 6;
      return 88;
    }
  });
  HTMLElement.prototype.getBoundingClientRect = function mockRect() {
    if (this.classList?.contains('react-flow')) {
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 1200,
        bottom: 600,
        width: 1200,
        height: 600,
        toJSON: () => ({})
      };
    }
    if (this.classList?.contains('react-flow__handle')) {
      const isRight = this.classList.contains('react-flow__handle-right');
      const left = isRight ? 220 : 0;
      return {
        x: left,
        y: 41,
        top: 41,
        left,
        right: left + 6,
        bottom: 47,
        width: 6,
        height: 6,
        toJSON: () => ({})
      };
    }
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 224,
      bottom: 88,
      width: 224,
      height: 88,
      toJSON: () => ({})
    };
  };
  if (typeof window.DOMMatrixReadOnly === 'undefined') {
    window.DOMMatrixReadOnly = class FakeDOMMatrixReadOnly {
      constructor() {
        this.m11 = 1;
        this.m22 = 1;
        this.m41 = 0;
        this.m42 = 0;
      }
    };
  }
  globalThis.ResizeObserver = ControllableResizeObserver;

  return () => {
    observedEntries.clear();
    globalThis.ResizeObserver = originalResizeObserver;
    window.DOMMatrixReadOnly = originalDOMMatrixReadOnly;
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    if (originalOffsetWidth) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
    } else {
      delete HTMLElement.prototype.offsetWidth;
    }
    if (originalOffsetHeight) {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
    } else {
      delete HTMLElement.prototype.offsetHeight;
    }
  };
}

function assertAllNodesAndEdgesVisible(container) {
  const nodeEls = Array.from(container.querySelectorAll('.react-flow__node'));
  expect(nodeEls.length).toBe(3);
  for (const el of nodeEls) {
    // 核心断言：@xyflow/react 的 NodeWrapper 不得退回 visibility: hidden。
    expect(el.style.visibility).toBe('visible');
  }
  const edgeEls = Array.from(container.querySelectorAll('.react-flow__edge'));
  expect(edgeEls.length).toBe(2);
}

describe('真实 @xyflow/react 受控节点可见性与连线保持（不 Mock ReactFlow）', () => {
  let restoreGeometry;

  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    FakeEventSource.instances = [];
    restoreGeometry = installReactFlowDomGeometry();
    vi.stubGlobal('EventSource', FakeEventSource);

    runsApiMock.get.mockResolvedValue({
      run: { ID: 'run-real-rf', STATUS: 'RUNNING', RESULT: null },
      task: {
        ID: 'task-real-rf',
        GOAL: '真机流式画布可见性回归',
        TASK_STATUS: 'RUNNING',
        WORKSPACE_DELIVERED: false
      },
      agentAssemblies: []
    });
    runsApiMock.executionView.mockResolvedValue({
      runId: 'run-real-rf',
      taskId: 'task-real-rf',
      runStatus: 'RUNNING',
      lastEventSeq: 3,
      nodes: SAMPLE_NODES,
      edges: SAMPLE_EDGES,
      revisionEdges: [],
      focus: {
        active: [{ nodeId: 'n1', activityKind: 'MODEL_CALL', activityLabel: 'user-connection' }]
      },
      blocking: [],
      breakpoints: [],
      availableActions: [],
      generatedAt: '2026-12-05T06:00:02Z'
    });
    runsApiMock.toolApprovals.mockResolvedValue([]);
    runsApiMock.forks.mockResolvedValue({ forks: [] });
    runsApiMock.rounds.mockResolvedValue([]);
    runsApiMock.nodeDetail.mockResolvedValue({ attempts: [], dependencies: [] });
    runsApiMock.eventsPage.mockResolvedValue({ events: [], nextCursor: 0 });
  });

  afterEach(() => {
    restoreGeometry?.();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('RunFlowGraph 在受控数据连续刷新期间绝不触发 visibility: hidden 或卸载连线', () => {
    const renderView = (generatedAt, liveGateByNode = new Map(), streamingNodeId = null) => (
      <ThemeModeProvider>
        <I18nProvider initialLocale="zh-CN">
          <div style={{ width: 1200, height: 600 }}>
            <RunFlowGraph
              runId="run-real-1"
              nodes={SAMPLE_NODES}
              edges={SAMPLE_EDGES}
              revisionEdges={[]}
              activeNodeId="n1"
              generatedAt={generatedAt}
              liveGateByNode={liveGateByNode}
              streamingNodeId={streamingNodeId}
            />
          </div>
        </I18nProvider>
      </ThemeModeProvider>
    );

    const { container, rerender } = render(renderView('2026-12-05T06:00:01Z'));
    // 首帧完成一次 ResizeObserver 测量：节点通过 onNodesChange 回填 measured，边完成句柄初始化。
    act(() => {
      flushResizeObservers();
    });
    assertAllNodesAndEdgesVisible(container);

    // 模拟流式吐字/轮询连续触发 6 次受控更新（不再次 flush ResizeObserver）：
    // 若未回填 measured，@xyflow/system 的 adoptUserNodes 会立刻清零尺寸与 handleBounds，
    // 让节点立即变成 visibility: hidden 且边卸载为 0 条。
    for (let tick = 2; tick <= 7; tick += 1) {
      rerender(
        renderView(
          `2026-12-05T06:00:0${tick}Z`,
          tick % 2 === 0
            ? new Map([['n1', { tool: 'read_file', gate: 'PATH_WHITELIST', status: 'PASS' }]])
            : new Map(),
          'n1'
        )
      );
      assertAllNodesAndEdgesVisible(container);
    }
  });

  it('RunDetailPage 收到连续高频 MODEL_DELTA 时，真实 React Flow 节点与连线全程不隐身', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } }
    });

    const { container } = render(
      <QueryClientProvider client={client}>
        <ThemeModeProvider>
          <I18nProvider initialLocale="zh-CN">
            <MotionProvider>
              <MemoryRouter initialEntries={['/runs/run-real-rf']}>
                <Routes>
                  <Route path="/runs/:runId" element={<RunDetailPage />} />
                </Routes>
              </MemoryRouter>
            </MotionProvider>
          </I18nProvider>
        </ThemeModeProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(container.querySelectorAll('.react-flow__node').length).toBe(3));
    act(() => {
      flushResizeObservers();
    });
    assertAllNodesAndEdgesVisible(container);

    await waitFor(() => expect(FakeEventSource.instances.length).toBeGreaterThanOrEqual(1));
    const source = FakeEventSource.instances.at(-1);
    act(() => {
      source.open();
    });

    // 连续推送 15 帧 MODEL_DELTA 与 5 帧 MODEL_REASONING_DELTA（期间不触发 ResizeObserver）：
    // 每一帧之后画布里的 3 个节点与 2 条依赖边必须全部保持可见。
    for (let index = 0; index < 15; index += 1) {
      act(() => {
        source.emit('MODEL_DELTA', { nodeId: 'n1', text: `token-${index} ` });
      });
      assertAllNodesAndEdgesVisible(container);
    }
    for (let index = 0; index < 5; index += 1) {
      act(() => {
        source.emit('MODEL_REASONING_DELTA', { nodeId: 'n1', text: `think-${index} ` });
      });
      assertAllNodesAndEdgesVisible(container);
    }

    // 真实安检门提示到达与结束（确实会触发 graphNodes 更新）：
    // 因为已通过 onNodesChange 回填 measured，更新瞬间节点与连线同样绝不闪隐或卸载。
    act(() => {
      source.emit('TOOL_GATE_PROGRESS', {
        nodeId: 'n1',
        text: 'read_authorized_file',
        detail: { gate: 'PATH_WHITELIST', status: 'PASS' }
      });
    });
    assertAllNodesAndEdgesVisible(container);
    act(() => {
      source.emit('RUN_EVENT', { type: 'TOOL_FINISHED', nodeId: 'n1', runSeq: 4 });
    });
    assertAllNodesAndEdgesVisible(container);
  });
});
