import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';
import { evaluationApi } from '../../api/evaluations';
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
}

interface MockDiagnosticsBannerProps {
  canUseDiagnostics?: boolean;
  isAbnormal?: boolean;
  workspaceDelivered?: boolean;
}

interface MockHandoffDrawerProps {
  open?: boolean;
  onClose?: () => void;
}

interface MockFlowGraphProps {
  showHandoffCapsule?: boolean;
  viewportKey?: unknown;
  onOpenHandoff: (edge: { fromNodeId: string; toNodeId: string }, trigger: Element | null) => void;
  onSelectNode: (id: string) => void;
}

interface MockInspectorProps {
  open?: boolean;
  node?: { id?: string } | null;
  breakpointPolicy?: unknown;
  onToggleBreakpoint?: () => void;
  onClose?: () => void;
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
    submitSupplement: vi.fn()
  },
  reportUrl: () => '/api/report'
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
    <button
      type="button"
      data-open={String(props.open)}
      data-testid="close-handoff"
      onClick={props.onClose}
    >
      close
    </button>
  )
}));
vi.mock('./TaskEntryRouteCard', () => ({ default: () => null }));
vi.mock('./RunOutputsPanel', () => ({ default: () => null }));
vi.mock('./RunListView', () => ({ default: () => null }));
vi.mock('../checkpoints/ExecutionTimelinePanel', () => ({ default: () => null }));
vi.mock('../checkpoints/CheckpointTimeTravelPanel', () => ({ default: () => null }));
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
      >
        <button
          type="button"
          data-testid="pan-zoom-canvas"
          onClick={() => setViewport('custom:120,-40,1.5')}
        />
        {props.showHandoffCapsule && <button type="button" data-testid="capsule-trigger" />}
        <button
          type="button"
          data-testid="node-trigger"
          onClick={() => props.onSelectNode('write')}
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

  it('≥1024px 时真实挂载 SplitPane 内联检查器，右侧可拖拽', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:1024px)', true);
    renderPage('/runs/r1');
    fireEvent.click(await screen.findByTestId('node-trigger'));

    const split = await screen.findByTestId('run-inspector-split');
    expect(split).toHaveAttribute('data-split-mode', 'split');
    expect(screen.getByRole('separator', { name: '调整流程画布与检查器宽度' })).toBeInTheDocument();
    expect(screen.getByTestId('node-inspector')).toBeInTheDocument();
  });

  it('≥1024px 调整画布视口后反复开关右侧检查器，画布不重挂载且视口缩放平移保持不变', async () => {
    (
      globalThis as unknown as { __wbMedia: { set: (q: string, v: boolean) => void } }
    ).__wbMedia.set('(min-width:1024px)', true);
    renderPage('/runs/r1');
    const graph = await screen.findByTestId('run-flow-graph');
    expect(flowMountCount).toBe(1);
    const fitsAfterMount = flowFitViewCount;

    // 模拟用户缩放并平移画布。
    fireEvent.click(screen.getByTestId('pan-zoom-canvas'));
    expect(graph).toHaveAttribute('data-viewport', 'custom:120,-40,1.5');

    // 打开右侧检查器（single → split）：画布实例不变、不重新 fitView、自定义视口完整保留。
    fireEvent.click(screen.getByTestId('node-trigger'));
    await waitFor(() =>
      expect(screen.getByTestId('run-inspector-split')).toHaveAttribute('data-split-mode', 'split')
    );
    expect(flowMountCount).toBe(1);
    expect(flowFitViewCount).toBe(fitsAfterMount);
    expect(screen.getByTestId('run-flow-graph')).toBe(graph);
    expect(graph).toHaveAttribute('data-viewport', 'custom:120,-40,1.5');

    // 关闭右侧检查器（split → single）：画布仍为同一实例且视口不变。
    fireEvent.click(screen.getByTestId('inspector-close'));
    await waitFor(() =>
      expect(screen.getByTestId('run-inspector-split')).toHaveAttribute('data-split-mode', 'single')
    );
    expect(flowMountCount).toBe(1);
    expect(flowFitViewCount).toBe(fitsAfterMount);
    expect(screen.getByTestId('run-flow-graph')).toBe(graph);
    expect(graph).toHaveAttribute('data-viewport', 'custom:120,-40,1.5');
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
