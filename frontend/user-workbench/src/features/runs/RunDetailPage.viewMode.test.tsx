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
  onOpenHandoff: (edge: { fromNodeId: string; toNodeId: string }, trigger: Element | null) => void;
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

vi.mock('../workflows/RunFlowGraph', () => ({
  default: (props: MockFlowGraphProps) => (
    <div data-testid="run-flow-graph" data-capsule={String(props.showHandoffCapsule)}>
      {props.showHandoffCapsule && <button type="button" data-testid="capsule-trigger" />}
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
  )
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
  runStatus: 'FAILED',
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
    expect(screen.getByTestId('header-tab')).toHaveTextContent('flow');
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
});
