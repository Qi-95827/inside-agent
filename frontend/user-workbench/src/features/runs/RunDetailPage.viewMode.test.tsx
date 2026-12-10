import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';
import { evaluationApi } from '../../api/evaluations';
import { runsApi } from '../../api/runs';
import RunDetailPage from './RunDetailPage';
import { useAuth } from '../auth/AuthGate';

interface MockRunHeaderProps {
  mode: string;
  visibleTabs?: string[];
  tab: string;
  diagnoseVisible?: boolean;
  onModeChange: (mode: string) => void;
  onTab: (tab: string) => void;
  onDiagnose?: () => void;
  onOpenMicroscope?: () => void;
}

interface MockDiagnosticsBannerProps {
  canUseDiagnostics?: boolean;
  isAbnormal?: boolean;
  workspaceDelivered?: boolean;
}

interface MockHandoffDrawerProps {
  open?: boolean;
  onClose?: () => void;
  onOpenMicroscope?: (edge: {
    fromNodeId: string;
    toNodeId: string;
    receiverKind: string;
    receiverId: string;
  }) => void;
}

interface MockFlowGraphProps {
  showHandoffCapsule?: boolean;
  viewportKey?: unknown;
  revisionEdges?: Array<Record<string, unknown>>;
  restoreViewport?: unknown;
  onViewportChange?: (viewport: unknown) => void;
  onSelectRevisionEdge?: (edge: Record<string, unknown>) => void;
  onOpenHandoff: (edge: { fromNodeId: string; toNodeId: string }, trigger: Element | null) => void;
  onSelectNode: (id: string) => void;
}

interface MockInspectorProps {
  open?: boolean;
  node?: { id?: string } | null;
  breakpointPolicy?: unknown;
  onToggleBreakpoint?: () => void;
  onClose?: () => void;
  onOpenMicroscope?: (request: Record<string, unknown>) => void;
  glassboxRequest?: { nodeId: string; section: string; nonce: number } | null;
}

const useRunExecution = vi.fn();
const useRunEvents = vi.fn();
const useNodeDetail = vi.fn();
const useRunDelivery = vi.fn();
const rounds = vi.fn();
const forks = vi.fn();

vi.mock('../../hooks/useRunExecution', () => ({
  useRunExecution: (...args: unknown[]) => useRunExecution(...args),
  useRunEvents: (...args: unknown[]) => useRunEvents(...args),
  useNodeDetail: (...args: unknown[]) => useNodeDetail(...args),
  useRunDelivery: (...args: unknown[]) => useRunDelivery(...args)
}));

vi.mock('../../api/runs', () => ({
  runsApi: {
    rounds: (...args: unknown[]) => rounds(...args),
    forks: (...args: unknown[]) => forks(...args),
    updateDebugControl: vi.fn(),
    approvePlan: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    takeHandover: vi.fn(),
    returnHandover: vi.fn(),
    recover: vi.fn(),
    submitSupplement: vi.fn(),
    handoffEdges: vi.fn(),
    handoffEdgeDetail: vi.fn()
  },
  reportUrl: (runId: string, view?: string | null) =>
    `/api/runs/${runId}/report${view ? `?view=${encodeURIComponent(view)}` : ''}`
}));

vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => {} }));
vi.mock('../../components/ToastProvider', () => ({
  useToast: () => ({ success: () => {}, error: () => {}, info: () => {}, warning: () => {} })
}));
vi.mock('../auth/AuthGate', () => ({ useAuth: vi.fn() }));

vi.mock('./RunHeader', () => ({
  default: (props: MockRunHeaderProps) => (
    <div data-testid="run-header">
      <span data-testid="header-mode">{props.mode}</span>
      <span data-testid="header-tabs">{(props.visibleTabs ?? []).join(',')}</span>
      <span data-testid="header-tab">{props.tab}</span>
      <span data-testid="header-diagnose">{String(props.diagnoseVisible)}</span>
      <button
        type="button"
        data-testid="mode-simple"
        onClick={() => props.onModeChange('simple')}
      />
      <button
        type="button"
        data-testid="mode-inspect"
        onClick={() => props.onModeChange('inspect')}
      />
      <button type="button" data-testid="mode-debug" onClick={() => props.onModeChange('debug')} />
      <button type="button" data-testid="tab-timeline" onClick={() => props.onTab('timeline')} />
      <button type="button" data-testid="tab-compare" onClick={() => props.onTab('compare')} />
      <button type="button" data-testid="tab-output" onClick={() => props.onTab('output')} />
      <button type="button" data-testid="open-diagnose" onClick={() => props.onDiagnose?.()} />
      <button
        type="button"
        data-testid="run-open-microscope"
        onClick={() => props.onOpenMicroscope?.()}
      />
    </div>
  )
}));

vi.mock('./RunDiagnosticsBanner', () => ({
  default: (props: MockDiagnosticsBannerProps) => (
    <div
      data-testid="diagnostics-banner"
      data-can-diagnose={String(props.canUseDiagnostics)}
      data-abnormal={String(props.isAbnormal)}
      data-delivered={String(props.workspaceDelivered)}
    />
  )
}));

vi.mock('./RunShareMenu', () => ({ default: () => null }));
vi.mock('./RunRoundsBar', () => ({ default: () => null }));
vi.mock('./ToolApprovalDrawer', () => ({ default: () => null }));
vi.mock('./HandoffEdgePanel', () => ({ default: () => null }));
vi.mock('./HandoffEdgeDrawer', () => ({
  default: (props: MockHandoffDrawerProps) => (
    <>
      <button
        type="button"
        data-open={String(props.open)}
        data-testid="close-handoff"
        onClick={props.onClose}
      >
        close
      </button>
      <button
        type="button"
        data-testid="handoff-open-micro"
        onClick={() =>
          props.onOpenMicroscope?.({
            fromNodeId: 'write',
            toNodeId: 'review',
            receiverKind: 'AGENT',
            receiverId: 'attempt-b'
          })
        }
      />
    </>
  )
}));
vi.mock('./TaskEntryRouteCard', () => ({ default: () => null }));
vi.mock('./RunOutputsPanel', () => ({ default: () => null }));
vi.mock('./RunListView', () => ({ default: () => null }));
vi.mock('../checkpoints/ExecutionTimelinePanel', () => ({
  default: (props: { onOpenMicroscope?: (spanId: string | null) => void }) => (
    <button
      type="button"
      data-testid="timeline-entry"
      onClick={() => props.onOpenMicroscope?.('span-7')}
    />
  )
}));
vi.mock('../checkpoints/CheckpointTimeTravelPanel', () => ({
  default: (props: { onOpenMicroscope?: (checkpointId: string | null) => void }) => (
    <button
      type="button"
      data-testid="checkpoint-entry"
      onClick={() => props.onOpenMicroscope?.('ckpt-1')}
    />
  )
}));
vi.mock('../checkpoints/RunCompareDiffView', () => ({ default: () => null }));
vi.mock('./RunReplayPanel', () => ({ default: () => null }));

let flowMountCount = 0;
let flowFitViewCount = 0;

vi.mock('../workflows/RunFlowGraph', () => ({
  default: function MockRunFlowGraph(props: MockFlowGraphProps) {
    // 复现真实 RunFlowGraph 的视口生命周期：挂载或 viewportKey 变化时触发 fitView 重置视口。
    const [viewport, setViewport] = useState('fit:0,0,1');
    useEffect(() => {
      flowMountCount += 1;
    }, []);
    useEffect(() => {
      flowFitViewCount += 1;
      setViewport('fit:0,0,1');
    }, [props.viewportKey]);
    return (
      <div
        data-testid="run-flow-graph"
        data-capsule={String(props.showHandoffCapsule)}
        data-viewport={viewport}
        data-restore={props.restoreViewport ? JSON.stringify(props.restoreViewport) : 'none'}
      >
        <button
          type="button"
          data-testid="pan-zoom-canvas"
          onClick={() => setViewport('custom:120,-40,1.5')}
        />
        <button
          type="button"
          data-testid="pan-zoom-callback"
          onClick={() => props.onViewportChange?.({ x: 120, y: -40, zoom: 1.5 })}
        />
        {(props.revisionEdges ?? []).map((edge: Record<string, unknown>, index: number) => (
          <button
            key={String(edge.id ?? index)}
            type="button"
            data-testid={`revision-${String(edge.id ?? index)}`}
            onClick={() => props.onSelectRevisionEdge?.(edge)}
          />
        ))}
        {props.showHandoffCapsule && <button type="button" data-testid="capsule-trigger" />}
        <button
          type="button"
          data-testid="node-trigger"
          onClick={() => props.onSelectNode('write')}
        />
        <button
          type="button"
          data-testid="node-other"
          onClick={() => props.onSelectNode('other')}
        />
        <button
          type="button"
          data-testid="open-handoff"
          onClick={() =>
            props.onOpenHandoff(
              { fromNodeId: 'write', toNodeId: 'review' },
              document.querySelector('[data-testid="capsule-trigger"]')
            )
          }
        />
      </div>
    );
  }
}));

vi.mock('./NodeInspector', () => ({
  default: (props: MockInspectorProps) => (
    <div
      data-testid="node-inspector"
      data-open={String(Boolean(props.open))}
      data-has-toggle={String(Boolean(props.onToggleBreakpoint))}
      data-glassbox={
        props.glassboxRequest
          ? `${props.glassboxRequest.nodeId}:${props.glassboxRequest.section}:${props.glassboxRequest.nonce}`
          : 'none'
      }
    >
      <span data-testid="inspector-node">{props.node?.id ?? 'none'}</span>
      <span data-testid="inspector-policy">{JSON.stringify(props.breakpointPolicy ?? null)}</span>
      <button type="button" data-testid="inspector-close" onClick={() => props.onClose?.()} />
      <button
        type="button"
        data-testid="inspector-open-microscope"
        onClick={() =>
          props.onOpenMicroscope?.({
            tab: 'P1',
            sourceKind: 'node',
            sourceId: props.node?.id,
            triggerEl: document.activeElement
          })
        }
      />
      <button
        type="button"
        data-testid="inspector-open-tool"
        onClick={() =>
          props.onOpenMicroscope?.({
            tab: 'P1',
            sourceKind: 'tool_call',
            sourceId: 'tool-1',
            toolCallId: 'tool-1'
          })
        }
      />
      <button
        type="button"
        data-testid="inspector-open-model"
        onClick={() =>
          props.onOpenMicroscope?.({
            tab: 'P2',
            sourceKind: 'model_call',
            sourceId: 'model-1',
            modelCallId: 'model-1'
          })
        }
      />
    </div>
  )
}));

const mockedUseAuth = useAuth as unknown as ReturnType<typeof vi.fn>;

const detail = {
  run: { ID: 'r1', STATUS: 'FAILED', RESULT: '失败了' },
  task: { ID: 'task-1', GOAL: '修改一个文件', TASK_STATUS: 'FAILED', WORKSPACE_DELIVERED: false },
  agentAssemblies: []
};

const view = {
  runId: 'r1',
  taskId: 'task-1',
  // 本文件聚焦三档视角/检查器交互：用进行中状态保持首次定焦在「空间」，避免与 M2 终态定焦语义耦合。
  runStatus: 'RUNNING',
  reason: '写节点缺少授权文件',
  nodes: [
    { id: 'write', label: '修改', role: 'CODER', status: 'FAILED', kind: 'AGENT' },
    { id: 'review', label: '审查', role: 'REVIEWER', status: 'PENDING', kind: 'AGENT' }
  ],
  edges: [],
  revisionEdges: [],
  focus: { active: [] },
  blocking: [{ code: 'RUN_BLOCKED', nodeId: 'write', message: '写节点被阻塞' }],
  availableActions: [],
  generatedAt: '2026-01-01T00:00:00Z'
};

function executionState(overrides: Record<string, unknown> = {}) {
  return {
    detail,
    view,
    live: false,
    streamConnected: false,
    streamNodeId: null,
    streamsByNode: {},
    loading: false,
    error: null,
    refetch: () => {},
    ...overrides
  };
}

function Navigator() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" data-testid="nav-clean" onClick={() => navigate('/runs/r1')} />
      <button type="button" data-testid="nav-other" onClick={() => navigate('/runs/r2')} />
      <button
        type="button"
        data-testid="nav-deeplink"
        onClick={() => navigate('/runs/r1?nodeId=review&glassbox=result')}
      />
      <button type="button" data-testid="nav-back" onClick={() => navigate(-1)} />
    </>
  );
}

function renderPage(entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route
              path="/runs/:runId"
              element={
                <>
                  <RunDetailPage />
                  <Navigator />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
  const result = render(tree);
  return { ...result, rerenderSame: () => result.rerender(tree) };
}

describe('RunDetailPage 三档视角状态机', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    flowMountCount = 0;
    flowFitViewCount = 0;
    mockedUseAuth.mockReturnValue({ user: { role: 'USER' } });
    useRunExecution.mockReturnValue(executionState());
    useRunEvents.mockReturnValue({ data: [], isLoading: false });
    useNodeDetail.mockReturnValue({
      data: { attempts: [], dependencies: [] },
      isLoading: false,
      error: null
    });
    useRunDelivery.mockReturnValue({ data: null, isLoading: false });
    forks.mockResolvedValue({ forks: [] });
    rounds.mockResolvedValue([]);
    vi.mocked(runsApi.handoffEdges).mockResolvedValue({ occurrences: [], latest: null });
    vi.mocked(runsApi.handoffEdgeDetail).mockResolvedValue(null as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('默认 L1：摘要条可见、胶囊隐藏、只暴露 flow/output', async () => {
    renderPage('/runs/r1');

    expect(await screen.findByTestId('run-simple-summary')).toBeInTheDocument();
    expect(screen.getByTestId('header-mode')).toHaveTextContent('simple');
    expect(screen.getByTestId('header-tabs')).toHaveTextContent('flow,output');
    expect(screen.getByTestId('run-flow-graph')).toHaveAttribute('data-capsule', 'false');
  });

  it('深链一次性升档但绝不改写本地偏好', async () => {
    renderPage('/runs/r1?nodeId=review&glassbox=assembly');

    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));
    expect(screen.getByTestId('header-tabs')).toHaveTextContent('flow,replay,timeline');
    // 偏好仍是默认 simple：深链只写内存态。
    expect(window.localStorage.getItem('wb.ui.runViewMode')).toBeNull();
  });

  it('深链目标节点延迟到达后只消费一次，降档或关闭后后续 SSE 刷新不再重开玻璃盒或抢回视角', async () => {
    const partialView = { ...view, nodes: [view.nodes[0]], generatedAt: '2026-01-01T00:00:01Z' };
    useRunExecution.mockReturnValue(executionState({ view: partialView }));

    const { rerenderSame } = renderPage('/runs/r1?nodeId=review&glassbox=llm');
    expect(await screen.findByTestId('run-simple-summary')).toBeInTheDocument();
    // 首次 view 尚无 review 节点：暂不消费深链，保持 L1。
    expect(screen.getByTestId('header-mode')).toHaveTextContent('simple');
    expect(screen.queryByTestId('node-inspector')).not.toBeInTheDocument();

    // 目标节点延迟到达：消费一次深链，临时升到 L3 并发出玻璃盒请求。
    const arrivedView = { ...view, generatedAt: '2026-01-01T00:00:02Z' };
    useRunExecution.mockReturnValue(executionState({ view: arrivedView }));
    rerenderSame();

    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));
    expect(screen.getByTestId('inspector-node')).toHaveTextContent('review');
    expect(screen.getByTestId('node-inspector')).toHaveAttribute(
      'data-glassbox',
      expect.stringMatching(/^review:llm:\d+$/)
    );
    expect(window.localStorage.getItem('wb.ui.runViewMode')).toBeNull();

    // 用户关闭检查器并手动降档到 L1。
    fireEvent.click(screen.getByTestId('inspector-close'));
    fireEvent.click(screen.getByTestId('mode-simple'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    expect(screen.queryByTestId('node-inspector')).not.toBeInTheDocument();

    // 后续 SSE 推送全新的 view 对象：不得重开玻璃盒或把视角抢回 L3。
    const refreshedView = {
      ...view,
      nodes: [...view.nodes],
      generatedAt: '2026-01-01T00:00:05Z'
    };
    useRunExecution.mockReturnValue(executionState({ view: refreshedView }));
    rerenderSame();

    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    expect(screen.queryByTestId('node-inspector')).not.toBeInTheDocument();

    // 即使用户在 L1 再次手动点击该节点，也不会回放已消费的旧玻璃盒请求（等待 MUI Drawer 退场过渡解除 aria-hidden）。
    fireEvent.click(await screen.findByRole('button', { name: '2. 审查' }));
    expect(await screen.findByTestId('node-inspector')).toHaveAttribute('data-glassbox', 'none');
    expect(screen.getByTestId('header-mode')).toHaveTextContent('simple');
  });

  it('手动降档把非法的 timeline 收敛回 flow，并写回偏好', async () => {
    renderPage('/runs/r1?nodeId=review&glassbox=assembly');
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));

    fireEvent.click(screen.getByTestId('tab-timeline'));
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('timeline'));

    fireEvent.click(screen.getByTestId('mode-simple'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    expect(screen.getByTestId('header-tab')).toHaveTextContent('flow');
    expect(window.localStorage.getItem('wb.ui.runViewMode')).toBe('simple');
  });

  it('页内跳 timeline 自动临时升到 L3，页内跳 compare 升到 L2', async () => {
    renderPage('/runs/r1');
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));

    fireEvent.click(screen.getByTestId('tab-compare'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('inspect'));
    expect(screen.getByTestId('header-tab')).toHaveTextContent('compare');

    fireEvent.click(screen.getByTestId('tab-timeline'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));
    expect(screen.getByTestId('header-tab')).toHaveTextContent('timeline');
  });

  it('同 runId 的无深链新导航清除瞬态升档并收敛非法 Tab', async () => {
    renderPage('/runs/r1?nodeId=review&glassbox=llm');
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));

    fireEvent.click(screen.getByTestId('tab-timeline'));
    act(() => {
      fireEvent.click(screen.getByTestId('nav-clean'));
    });

    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    expect(screen.getByTestId('header-tab')).toHaveTextContent('flow');
  });

  it('跨运行重置档位与 Tab，切到已有缓存的正常运行 B 时不发诊断请求且抽屉关闭', async () => {
    mockedUseAuth.mockReturnValue({ user: { role: 'ADMIN' } });
    const diagSpy = vi.spyOn(evaluationApi, 'runDiagnostics').mockResolvedValue({
      healthLevel: 'CRITICAL',
      primaryIssue: '运行 r1 工具权限受阻',
      troubleshootingSteps: []
    });

    const healthyDetailR2 = {
      run: { ID: 'r2', STATUS: 'COMPLETED', RESULT: '已交付' },
      task: {
        ID: 'task-2',
        GOAL: '正常运行 B',
        TASK_STATUS: 'COMPLETED',
        WORKSPACE_DELIVERED: true
      },
      agentAssemblies: []
    };
    const healthyViewR2 = {
      ...view,
      runId: 'r2',
      taskId: 'task-2',
      runStatus: 'COMPLETED',
      reason: null,
      blocking: [],
      nodes: [{ id: 'write', label: '修改', role: 'CODER', status: 'COMPLETED', kind: 'AGENT' }]
    };
    useRunExecution.mockImplementation((id: unknown) =>
      id === 'r2'
        ? executionState({ detail: healthyDetailR2, view: healthyViewR2 })
        : executionState()
    );

    renderPage('/runs/r1?nodeId=review&glassbox=assembly');
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));

    // 管理员在运行 r1 打开真实 RunDiagnosticsDrawer，确认对 r1 正常发出诊断请求。
    fireEvent.click(screen.getByTestId('open-diagnose'));
    await waitFor(() => expect(diagSpy).toHaveBeenCalledWith('r1'));
    expect(await screen.findByText('运行 r1 工具权限受阻')).toBeInTheDocument();

    // 切换到已有缓存的正常运行 r2：渲染首帧即因 runId 不匹配而关闭抽屉，绝不对 r2 发起诊断请求。
    act(() => {
      fireEvent.click(screen.getByTestId('nav-other'));
    });

    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    // M2：COMPLETED 是终态，首次定焦必须落在交付视图；本断言同步新语义。
    expect(screen.getByTestId('header-tab')).toHaveTextContent('output');
    expect(screen.getByTestId('header-diagnose')).toHaveTextContent('false');
    await waitFor(() => expect(screen.queryByText('运行 r1 工具权限受阻')).not.toBeInTheDocument());
    expect(diagSpy).not.toHaveBeenCalledWith('r2');
    expect(diagSpy).toHaveBeenCalledTimes(1);
  });

  it('普通用户横幅 canUseDiagnostics=false 且无诊断入口', async () => {
    renderPage('/runs/r1');

    expect(await screen.findByTestId('diagnostics-banner')).toHaveAttribute(
      'data-can-diagnose',
      'false'
    );
    expect(screen.getByTestId('header-diagnose')).toHaveTextContent('false');
  });

  it('管理员会话才允许诊断入口', async () => {
    mockedUseAuth.mockReturnValue({ user: { role: 'ADMIN' } });
    renderPage('/runs/r1');

    expect(await screen.findByTestId('diagnostics-banner')).toHaveAttribute(
      'data-can-diagnose',
      'true'
    );
    expect(screen.getByTestId('header-diagnose')).toHaveTextContent('true');
  });

  it('交接抽屉关闭后把焦点还给原胶囊按钮', async () => {
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('mode-debug'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));

    const trigger = screen.getByTestId('capsule-trigger');
    trigger.focus();
    fireEvent.click(screen.getByTestId('open-handoff'));
    fireEvent.click(screen.getByTestId('close-handoff'));

    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('切档卸载胶囊后关闭抽屉，回退聚焦稳定画布容器', async () => {
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('mode-debug'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));

    fireEvent.click(screen.getByTestId('open-handoff'));
    fireEvent.click(screen.getByTestId('mode-simple'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    expect(screen.queryByTestId('capsule-trigger')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('close-handoff'));
    await waitFor(() => expect(screen.getByTestId('run-canvas')).toHaveFocus());
  });

  it('异常未交付态不与顶部横幅重复显示画布 reason，且低档位未设断点不传可新增回调', async () => {
    renderPage('/runs/r1?nodeId=write');
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('inspect'));

    // 顶部已有 RunDiagnosticsBanner，画布角不再重复显示 view.reason。
    expect(screen.queryByText('写节点缺少授权文件')).not.toBeInTheDocument();
    // L2 未设断点：不透传 onToggleBreakpoint，逻辑层同步防绕过。
    expect(screen.getByTestId('node-inspector')).toHaveAttribute('data-has-toggle', 'false');

    fireEvent.click(screen.getByTestId('mode-debug'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('debug'));
    expect(screen.getByTestId('node-inspector')).toHaveAttribute('data-has-toggle', 'true');
  });

  it('≥1024px 唯一节点检视面是画布右侧浮空片，SplitPane 不再渲染右栏', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:1024px)', true);
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('node-trigger'));

    const split = await screen.findByTestId('run-inspector-split');
    expect(split).toHaveAttribute('data-split-mode', 'single');
    expect(screen.queryByRole('separator')).toBeNull();
    expect(await screen.findByTestId('floating-glass-inspector-shell')).toBeInTheDocument();
    // 有且仅有 1 个可见节点检视面：浮空片内是真实 NodeInspector，未叠加 Drawer 或右栏。
    expect(screen.getAllByTestId('node-inspector')).toHaveLength(1);
    expect(screen.getByTestId('floating-glass-inspector')).toContainElement(
      screen.getByTestId('node-inspector')
    );
    // B5：Run 级全局入口可进入 microscope，并可从左缘轨无损返回。
    fireEvent.click(screen.getByTestId('run-open-microscope'));
    expect(await screen.findByTestId('microscope-overlay')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('microscope-back-rail'));
    await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());
  });

  it('760–1023px 同样只有浮空片，不叠加 SplitPane 右栏或 Drawer', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:1024px)', false);
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('node-trigger'));

    expect(await screen.findByTestId('floating-glass-inspector-shell')).toBeInTheDocument();
    expect(screen.getByTestId('run-inspector-split')).toHaveAttribute('data-split-mode', 'single');
    expect(screen.getAllByTestId('node-inspector')).toHaveLength(1);
  });

  it('≥1024px 调整画布视口后反复开关浮空检查器，画布不重挂载且视口保持可恢复', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:1024px)', true);
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    renderPage('/runs/r1');
    const graph = await screen.findByTestId('run-flow-graph');
    expect(flowMountCount).toBe(1);
    const fitsAfterMount = flowFitViewCount;

    // 模拟用户缩放并平移画布，宿主记录真实视口供显微镜关闭后恢复。
    fireEvent.click(screen.getByTestId('pan-zoom-canvas'));
    fireEvent.click(screen.getByTestId('pan-zoom-callback'));
    expect(graph).toHaveAttribute('data-viewport', 'custom:120,-40,1.5');

    fireEvent.click(screen.getByTestId('node-trigger'));
    await waitFor(() =>
      expect(screen.getByTestId('floating-glass-inspector-shell')).toBeInTheDocument()
    );
    expect(flowMountCount).toBe(1);
    expect(flowFitViewCount).toBe(fitsAfterMount);
    expect(screen.getByTestId('run-flow-graph')).toBe(graph);

    // 打开显微镜再返回：宿主按冻结视口恢复，画布仍为同一实例且不重新 fitView。
    fireEvent.click(screen.getByTestId('inspector-open-microscope'));
    await screen.findByTestId('microscope-overlay');
    fireEvent.click(screen.getByTestId('microscope-back-rail'));
    await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());
    expect(flowMountCount).toBe(1);
    expect(flowFitViewCount).toBe(fitsAfterMount);
    expect(screen.getByTestId('run-flow-graph')).toBe(graph);
    expect(graph.getAttribute('data-restore')).toContain('"zoom":1.5');

    // 关闭浮空检查器：画布实例与用户视口都不被重置。
    fireEvent.click(screen.getByTestId('inspector-close'));
    await waitFor(() => expect(screen.queryByTestId('floating-glass-inspector-shell')).toBeNull());
    expect(flowMountCount).toBe(1);
    expect(flowFitViewCount).toBe(fitsAfterMount);
    expect(screen.getByTestId('run-flow-graph')).toBe(graph);
    expect(graph).toHaveAttribute('data-viewport', 'custom:120,-40,1.5');
  });

  it('参数化 7 类真实入口：sourceKind/sourceId/原语 Tab 全部准确', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:1024px)', true);
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    const revisionEdges = [
      {
        id: 'rev-A',
        reviewerNodeId: 'review',
        targetNodeId: 'write',
        maxRevisions: 1,
        revisionCount: 1
      },
      {
        id: 'rev-B',
        reviewerNodeId: 'write',
        targetNodeId: 'review',
        maxRevisions: 3,
        revisionCount: 0
      }
    ];
    useRunExecution.mockReturnValue(executionState({ view: { ...view, revisionEdges } }));
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('node-trigger'));

    const expectOverlay = async (sourceKind: string, sourceId: string, tab: string) => {
      const overlay = await screen.findByTestId('microscope-overlay');
      expect(overlay).toHaveAttribute('data-source-kind', sourceKind);
      expect(overlay).toHaveAttribute('data-source-id', sourceId);
      expect(overlay).toHaveAttribute('data-initial-tab', tab);
      fireEvent.click(screen.getByTestId('microscope-back-rail'));
      await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());
    };

    fireEvent.click(screen.getByTestId('inspector-open-microscope'));
    await expectOverlay('node', 'write', 'P1');

    fireEvent.click(screen.getByTestId('inspector-open-tool'));
    await expectOverlay('tool_call', 'tool-1', 'P1');

    fireEvent.click(screen.getByTestId('inspector-open-model'));
    await expectOverlay('model_call', 'model-1', 'P2');

    fireEvent.click(screen.getByTestId('revision-rev-A'));
    fireEvent.click(await screen.findByTestId('revision-open-microscope'));
    await expectOverlay('revision_edge', 'rev-A', 'P5');

    fireEvent.click(screen.getByTestId('open-handoff'));
    fireEvent.click(screen.getByTestId('handoff-open-micro'));
    await expectOverlay('handoff_edge', 'write->review', 'P5');
    fireEvent.click(screen.getByTestId('close-handoff'));

    fireEvent.click(screen.getByTestId('tab-timeline'));
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('timeline'));
    fireEvent.click(screen.getByTestId('timeline-entry'));
    await expectOverlay('timeline_span', 'span-7', 'P6');
    fireEvent.click(screen.getByTestId('checkpoint-entry'));
    await expectOverlay('checkpoint', 'ckpt-1', 'P6');

    fireEvent.click(screen.getByTestId('run-open-microscope'));
    await expectOverlay('run', 'r1', 'P6');
  });

  it('两条不同修订回边进入 P5 各自展示唯一边标识、起止节点与上限', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:1024px)', true);
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    const revisionEdges = [
      {
        id: 'rev-A',
        reviewerNodeId: 'review',
        targetNodeId: 'write',
        maxRevisions: 1,
        revisionCount: 1
      },
      {
        id: 'rev-B',
        reviewerNodeId: 'write',
        targetNodeId: 'review',
        maxRevisions: 3,
        revisionCount: 0
      }
    ];
    useRunExecution.mockReturnValue(executionState({ view: { ...view, revisionEdges } }));
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('node-trigger'));

    fireEvent.click(screen.getByTestId('revision-rev-A'));
    fireEvent.click(await screen.findByTestId('revision-open-microscope'));
    expect(await screen.findByTestId('microscope-p5-revision')).toHaveTextContent('rev-A');
    expect(screen.getByTestId('microscope-p5-revision')).toHaveTextContent('上限 1');
    expect(screen.getByTestId('microscope-p5-revision')).toHaveTextContent('审查');
    fireEvent.click(screen.getByTestId('microscope-back-rail'));
    await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());

    fireEvent.click(screen.getByTestId('revision-rev-B'));
    fireEvent.click(await screen.findByTestId('revision-open-microscope'));
    expect(await screen.findByTestId('microscope-p5-revision')).toHaveTextContent('rev-B');
    expect(screen.getByTestId('microscope-p5-revision')).toHaveTextContent('上限 3');
    expect(screen.getByTestId('microscope-p5-revision')).toHaveTextContent('修改');
  });

  it('P5 交接正文绑定所点 A→B 边与接收者，不读取当前无关节点 C 的 inbound', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    const occurrence = {
      receiverKind: 'AGENT',
      receiverId: 'attempt-b',
      receiverAttemptNo: 1,
      sourceKind: 'AGENT',
      sourceRunId: 'run-1',
      acceptedAt: '2026-01-01T00:00:00Z'
    };
    vi.mocked(runsApi.handoffEdges).mockResolvedValue({
      occurrences: [occurrence],
      latest: occurrence
    } as never);
    vi.mocked(runsApi.handoffEdgeDetail).mockResolvedValue({
      occurrence,
      upstream: { values: {}, notes: ['A→B 真实交接正文证据'] },
      platform: { values: {}, notes: [] },
      receiver: { values: {}, notes: [] },
      notes: ['A→B 交接备注']
    } as never);
    useRunExecution.mockReturnValue(
      executionState({
        view: {
          ...view,
          nodes: [...view.nodes, { id: 'other', label: '无关节点C', status: 'PENDING' }]
        }
      })
    );
    useNodeDetail.mockReturnValue({
      data: {
        attempts: [],
        dependencies: [],
        inboundHandoffs: [{ sourceResult: '节点C无关证据' }],
        outboundHandoffs: [],
        checks: [],
        nodeEvents: []
      },
      isLoading: false,
      error: null
    });
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('node-other'));
    expect(screen.getByTestId('inspector-node')).toHaveTextContent('other');

    fireEvent.click(screen.getByTestId('open-handoff'));
    fireEvent.click(screen.getByTestId('handoff-open-micro'));
    const panel = await screen.findByTestId('microscope-handoff-edge');
    await waitFor(() => expect(panel).toHaveTextContent('A→B 真实交接正文证据'));
    expect(panel).toHaveTextContent('修改');
    expect(panel).toHaveTextContent('审查');
    expect(panel).toHaveTextContent('A→B 交接备注');
    expect(panel).not.toHaveTextContent('节点C无关证据');
    expect(screen.getByTestId('microscope-overlay')).toHaveAttribute(
      'data-source-id',
      'write->review'
    );
  });

  it('P6 提供指向真实 REDACTED 报告的离线脱敏导出入口', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('run-open-microscope'));
    expect(await screen.findByTestId('microscope-p6-report')).toHaveAttribute(
      'href',
      '/api/runs/r1/report?view=REDACTED'
    );
  });

  it('真实对象往返：SSE 刷新不覆写冻结快照，Esc 返回恢复选中、视口与触发元素焦点', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    const { rerenderSame } = renderPage('/runs/r1');
    const nodeTrigger = await screen.findByTestId('node-trigger');
    nodeTrigger.focus();
    fireEvent.click(nodeTrigger);
    fireEvent.click(screen.getByTestId('pan-zoom-callback'));
    const microTrigger = await screen.findByTestId('inspector-open-microscope');
    microTrigger.focus();
    fireEvent.click(microTrigger);
    expect(await screen.findByTestId('microscope-overlay')).toHaveAttribute(
      'data-selected-node',
      'write'
    );

    // 打开期间 SSE 刷新带来全新 view 对象：冻结快照仍必须停留在打开时的节点。
    useRunExecution.mockReturnValue(
      executionState({
        view: { ...view, nodes: [...view.nodes], generatedAt: '2026-01-01T00:00:09Z' }
      })
    );
    rerenderSame();
    expect(screen.getByTestId('microscope-overlay')).toHaveAttribute('data-selected-node', 'write');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());
    expect(screen.getByTestId('inspector-node')).toHaveTextContent('write');
    expect(screen.getByTestId('run-flow-graph').getAttribute('data-restore')).toContain(
      '"zoom":1.5'
    );
    await waitFor(() => expect(microTrigger).toHaveFocus());
  });

  it('点击左缘轨返回同样还原选中对象并把焦点还给真实触发元素', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:760px)', true);
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('node-trigger'));
    const trigger = screen.getByTestId('run-open-microscope');
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByTestId('microscope-overlay');
    fireEvent.click(screen.getByTestId('microscope-back-rail'));
    await waitFor(() => expect(screen.queryByTestId('microscope-overlay')).toBeNull());
    expect(screen.getByTestId('inspector-node')).toHaveTextContent('write');
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('<1024px 保持 Drawer 抽屉，从检查器内关闭按钮关闭后把焦点还给触发元素', async () => {
    renderPage('/runs/r1');
    const trigger = await screen.findByTestId('node-trigger');
    trigger.focus();
    fireEvent.click(trigger);

    expect(await screen.findByTestId('node-inspector')).toBeInTheDocument();
    // 窄屏下内联分屏退化为单栏，检查器不在里侧。
    expect(screen.getByTestId('run-inspector-split')).toHaveAttribute('data-split-mode', 'single');
    expect(screen.queryByRole('separator')).toBeNull();

    // 显式把焦点移到抽屉内的关闭按钮，验证关闭后确实由代码归还回原触发元素。
    const closeButton = screen.getByTestId('inspector-close');
    closeButton.focus();
    expect(closeButton).toHaveFocus();

    fireEvent.click(closeButton);
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('<1024px 触发元素卸载后关闭检查器抽屉，焦点回退到稳定画布容器', async () => {
    renderPage('/runs/r1');
    // L1 模式下由顶部简洁摘要条里的步骤按钮触发打开检查器抽屉。
    const summaryStep = await screen.findByRole('button', { name: '1. 修改' });
    summaryStep.focus();
    fireEvent.click(summaryStep);
    expect(await screen.findByTestId('node-inspector')).toBeInTheDocument();

    // 切到 L2 卸载简洁摘要条（原触发元素脱离 DOM）。
    fireEvent.click(screen.getByTestId('mode-inspect'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('inspect'));
    expect(screen.queryByTestId('run-simple-summary')).not.toBeInTheDocument();

    const closeButton = screen.getByTestId('inspector-close');
    closeButton.focus();
    fireEvent.click(closeButton);
    await waitFor(() => expect(screen.getByTestId('run-canvas')).toHaveFocus());
  });
});

describe('RunDetailPage 深链后退状态机', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    mockedUseAuth.mockReturnValue({ user: { role: 'USER' } });
    useRunExecution.mockReturnValue(executionState());
    useRunEvents.mockReturnValue({ data: [], isLoading: false });
    useNodeDetail.mockReturnValue({
      data: { attempts: [], dependencies: [] },
      isLoading: false,
      error: null
    });
    useRunDelivery.mockReturnValue({ data: null, isLoading: false });
    forks.mockResolvedValue({ forks: [] });
    rounds.mockResolvedValue([]);
    vi.mocked(runsApi.handoffEdges).mockResolvedValue({ occurrences: [], latest: null });
    vi.mocked(runsApi.handoffEdgeDetail).mockResolvedValue(null as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('时间轴进入节点结论深链后退：关闭透视弹窗并恢复时间轴、选中态与焦点', async () => {
    renderPage('/runs/r1');
    await screen.findByTestId('run-simple-summary');
    fireEvent.click(screen.getByTestId('mode-debug'));
    fireEvent.click(screen.getByTestId('tab-timeline'));
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('timeline'));

    const deepLink = screen.getByTestId('nav-deeplink');
    deepLink.focus();
    fireEvent.click(deepLink);
    await waitFor(() =>
      expect(screen.getByTestId('node-inspector')).toHaveAttribute(
        'data-glassbox',
        expect.stringMatching(/^review:result:/)
      )
    );
    expect(screen.getByTestId('inspector-node')).toHaveTextContent('review');

    fireEvent.click(screen.getByTestId('nav-back'));
    // 弹窗关闭：检查器要么卸载，要么 glassbox 请求已被清空。
    await waitFor(() => {
      const inspector = screen.queryByTestId('node-inspector');
      expect(inspector?.getAttribute('data-glassbox') ?? 'none').toBe('none');
    });
    expect(screen.getByTestId('header-tab')).toHaveTextContent('timeline');
    expect(screen.getByTestId('header-mode')).toHaveTextContent('debug');
    // 深链只升内存档位，本地偏好仍是用户手动选的 debug。
    expect(window.localStorage.getItem('wb.ui.runViewMode')).toBe('debug');
    await waitFor(() => expect(deepLink).toHaveFocus());
  });

  it('深链打开后手动降档，再后退不会重开旧弹窗', async () => {
    renderPage('/runs/r1');
    await screen.findByTestId('run-simple-summary');
    fireEvent.click(screen.getByTestId('mode-debug'));
    fireEvent.click(screen.getByTestId('nav-deeplink'));
    await waitFor(() =>
      expect(screen.getByTestId('node-inspector')).toHaveAttribute(
        'data-glassbox',
        expect.stringMatching(/^review:result:/)
      )
    );

    fireEvent.click(screen.getByTestId('mode-simple'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    expect(screen.queryByTestId('node-inspector')).toBeNull();

    fireEvent.click(screen.getByTestId('nav-back'));
    await waitFor(() => expect(screen.getByTestId('header-mode')).toHaveTextContent('simple'));
    expect(screen.queryByTestId('node-inspector')).toBeNull();
  });

  it('M2：COMPLETED 首次定焦交付视图', async () => {
    useRunExecution.mockReturnValue(executionState({ view: { ...view, runStatus: 'COMPLETED' } }));
    renderPage('/runs/r1');
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('output'));
  });

  it('M2：BLOCKED 首次定焦空间并在画布看到拦截节点', async () => {
    useRunExecution.mockReturnValue(executionState({ view: { ...view, runStatus: 'BLOCKED' } }));
    renderPage('/runs/r1');
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('flow'));
    expect(await screen.findByTestId('run-flow-graph')).toBeInTheDocument();
  });

  it('M2：RUNNING 首次定焦空间', async () => {
    useRunExecution.mockReturnValue(executionState());
    renderPage('/runs/r1');
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('flow'));
  });

  it('M2：带深链进入 COMPLETED 时深链优先，绝不被终态定焦改写成交付', async () => {
    useRunExecution.mockReturnValue(executionState({ view: { ...view, runStatus: 'COMPLETED' } }));
    renderPage('/runs/r1?nodeId=review&glassbox=result');
    await waitFor(() =>
      expect(screen.getByTestId('node-inspector')).toHaveAttribute(
        'data-glassbox',
        expect.stringMatching(/^review:result:/)
      )
    );
    expect(screen.getByTestId('header-tab')).toHaveTextContent('flow');
  });

  it('M2：用户手动切到时间轨后，SSE 刷新不得夺回首次定焦', async () => {
    const { rerenderSame } = renderPage('/runs/r1');
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('flow'));
    fireEvent.click(screen.getByTestId('tab-timeline'));
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('timeline'));

    useRunExecution.mockReturnValue(
      executionState({
        view: { ...view, nodes: [...view.nodes], generatedAt: '2026-01-01T00:00:09Z' }
      })
    );
    rerenderSame();
    await waitFor(() => expect(screen.getByTestId('header-tab')).toHaveTextContent('timeline'));
  });
});
