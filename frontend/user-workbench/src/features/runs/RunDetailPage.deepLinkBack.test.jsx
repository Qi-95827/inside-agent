/**
 * N-04 异常深链浏览器后退真实集成回归（不 Mock `NodeInspector`、`NodeGlassboxDialog` 与 `ExecutionTimelinePanel`）。
 *
 * <p>锁死核心缺陷：在工程调试视角（检查器原本已打开并保持挂载）下，用户在真实执行时间轴上
 * 选定 Span、筛选泳道、缩放区间并滚动内层容器后，经深链 `?nodeId=...&glassbox=result` 打开宽屏玻璃盒弹窗，
 * 点击浏览器后退移除 URL 参数时：
 * 1. 即使 `NodeInspector` 未卸载，真实 `<Dialog role="dialog">` 也必须立即关闭，绝不残留遮罩；
 * 2. 来源 `timeline` Tab、选定 Span、泳道筛选、缩放区间、内层容器滚动位置与焦点必须完整恢复；
 * 3. 用户先手动关闭深链弹窗再点后退，同样恢复 `timeline`；
 * 4. 用户不经深链手动点「深度透视」打开弹窗不受影响；跨运行切换必关旧弹窗并复位时间轴状态。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RunDetailPage from './RunDetailPage';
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
  eventsPage: vi.fn(),
  timeline: vi.fn(),
  checkpoints: vi.fn(),
  delivery: vi.fn()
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
  useAuth: () => ({ user: { id: 'u-1', username: 'admin', role: 'ADMIN' } })
}));
// 只替身流程图画布与时间旅行子面板，保持 RunDetailPage、SplitPane、NodeInspector、NodeGlassboxDialog、ExecutionTimelinePanel 全部真实挂载。
vi.mock('../workflows/RunFlowGraph', () => ({
  default: ({ onSelectNode }) => (
    <div data-testid="stub-flow">
      <button type="button" data-testid="pick-analyze" onClick={() => onSelectNode?.('analyze')}>
        analyze
      </button>
    </div>
  )
}));

const BASE_MS = 1764147600000;

function makeTimeline(runId) {
  return {
    schemaVersion: 1,
    runId,
    summary: {
      totalNodes: 2,
      modelCalls: 1,
      toolCalls: 1,
      inputTokens: 120,
      outputTokens: 60,
      elapsedMs: 5000
    },
    spans: [
      {
        id: `${runId}:node:analyze`,
        kind: 'NODE',
        nodeId: 'analyze',
        nodeKey: 'analyze',
        label: '分析授权文件',
        status: 'COMPLETED',
        startMs: BASE_MS,
        endMs: BASE_MS + 2000
      },
      {
        id: `${runId}:model:m1`,
        kind: 'MODEL',
        nodeId: 'analyze',
        nodeKey: 'analyze',
        label: 'deepseek-chat',
        status: 'COMPLETED',
        startMs: BASE_MS + 300,
        endMs: BASE_MS + 1800
      },
      {
        id: `${runId}:compaction:c1`,
        kind: 'COMPACTION',
        nodeId: null,
        nodeKey: null,
        label: '上下文压缩',
        status: 'COMPLETED',
        startMs: BASE_MS + 2400,
        endMs: BASE_MS + 2400
      },
      {
        id: `${runId}:checkpoint:cp1`,
        kind: 'CHECKPOINT',
        nodeId: null,
        nodeKey: null,
        label: '检查点快照',
        status: 'COMPLETED',
        startMs: BASE_MS + 4800,
        endMs: BASE_MS + 5000
      }
    ],
    limitations: []
  };
}

function makeView(runId) {
  return {
    runId,
    taskId: `task-${runId}`,
    // 本文件验证深链/时间轴/焦点恢复；用进行中状态保持首次定焦在「空间」，终态定焦由 M2 专项测试覆盖。
    runStatus: 'RUNNING',
    lastEventSeq: 10,
    nodes: [
      {
        id: 'analyze',
        label: '分析授权文件',
        role: 'ANALYST',
        status: 'COMPLETED',
        kind: 'AGENT',
        startedAt: '2026-12-06T05:00:00Z',
        finishedAt: '2026-12-06T05:00:01Z'
      },
      {
        id: 'review',
        label: '独立审查修改证据',
        role: 'REVIEWER',
        status: 'FAILED',
        kind: 'AGENT',
        startedAt: '2026-12-06T05:00:01Z',
        finishedAt: '2026-12-06T05:00:02Z'
      }
    ],
    edges: [{ fromNodeId: 'analyze', toNodeId: 'review' }],
    revisionEdges: [],
    focus: { active: [{ nodeId: 'analyze', activityKind: 'DONE', activityLabel: 'ok' }] },
    blocking: [],
    breakpoints: [],
    availableActions: [],
    generatedAt: '2026-12-06T05:00:03Z'
  };
}

function NavControls() {
  const navigate = useNavigate();
  return (
    <div>
      <button
        type="button"
        data-testid="jump-review-result"
        onClick={() => navigate('/runs/r1?nodeId=review&glassbox=result')}
      >
        查看该节点结论
      </button>
      <button type="button" data-testid="browser-back" onClick={() => navigate(-1)}>
        后退
      </button>
      <button type="button" data-testid="jump-other-run" onClick={() => navigate('/runs/r2')}>
        切到运行 r2
      </button>
    </div>
  );
}

function renderRealRunPage(initialPath = '/runs/r1') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeModeProvider>
        <I18nProvider initialLocale="zh-CN">
          <MotionProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <NavControls />
              <Routes>
                <Route path="/runs/:runId" element={<RunDetailPage />} />
              </Routes>
            </MemoryRouter>
          </MotionProvider>
        </I18nProvider>
      </ThemeModeProvider>
    </QueryClientProvider>
  );
}

describe('RunDetailPage + 真实 NodeInspector + 真实 ExecutionTimelinePanel 深链后退闭环（N-04 + M3）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    // 桌面宽屏：≥760px 唯一节点检视面是画布右侧浮空片，真实 NodeInspector 保持挂载、不叠加右栏或抽屉。
    globalThis.__wbMedia.set('(min-width:1024px)', true);
    globalThis.__wbMedia.set('(min-width:760px)', true);

    runsApiMock.get.mockImplementation(async runId => ({
      run: { ID: runId, STATUS: 'COMPLETED', RESULT: 'ok' },
      task: { ID: `task-${runId}`, GOAL: '深链后退测试', TASK_STATUS: 'COMPLETED' },
      agentAssemblies: []
    }));
    runsApiMock.executionView.mockImplementation(async runId => makeView(runId));
    runsApiMock.toolApprovals.mockResolvedValue([]);
    runsApiMock.forks.mockResolvedValue({ forks: [] });
    runsApiMock.rounds.mockResolvedValue([]);
    runsApiMock.nodeDetail.mockResolvedValue({
      attempts: [
        {
          id: 'att-1',
          number: 1,
          status: 'COMPLETED',
          result: '节点审查结论正文',
          models: [],
          tools: []
        }
      ],
      dependencies: [],
      inboundHandoffs: [],
      outboundHandoffs: [],
      checks: [],
      nodeEvents: []
    });
    runsApiMock.eventsPage.mockResolvedValue({ events: [], nextCursor: 0 });
    runsApiMock.timeline.mockImplementation(async runId => makeTimeline(runId));
    runsApiMock.checkpoints.mockResolvedValue({ checkpoints: [] });
    runsApiMock.delivery.mockResolvedValue({ files: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('在真实时间轴选定 Span、筛选泳道、缩放并滚动内层容器→深链跳入→后退，关闭弹窗且完整还原时间轴原位与焦点', async () => {
    renderRealRunPage('/runs/r1');
    await screen.findByTestId('stub-flow');

    // 切到工程调试视角：页面自动选中 analyze 并打开右侧真实 NodeInspector。
    fireEvent.click(screen.getByRole('button', { name: '工程调试' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '深度透视' })).toBeInTheDocument()
    );

    // 切到真实执行时间轴。
    fireEvent.click(screen.getByRole('button', { name: '时间轨' }));
    await screen.findByTestId('execution-timeline');

    // 1. 缩放区间（放大一次）并记录缩放边界。
    const frameBefore = screen.getByTestId('timeline-chart-frame');
    const initialSpan =
      Number(frameBefore.getAttribute('data-zoom-end')) -
      Number(frameBefore.getAttribute('data-zoom-start'));
    fireEvent.click(screen.getByTestId('timeline-zoom-in'));
    const zoomedStart = screen.getByTestId('timeline-chart-frame').getAttribute('data-zoom-start');
    const zoomedEnd = screen.getByTestId('timeline-chart-frame').getAttribute('data-zoom-end');
    expect(Number(zoomedEnd) - Number(zoomedStart)).toBeLessThan(initialSpan);

    // 2. 筛选到 COMPACTION 泳道并选中该 Span。
    fireEvent.click(screen.getByTestId('timeline-lane-filter-COMPACTION'));
    expect(screen.getByTestId('timeline-lane-filter-COMPACTION')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const compactionRow = screen.getByTestId('timeline-span-COMPACTION');
    expect(compactionRow).toHaveAttribute('data-span-id', 'r1:compaction:c1');
    fireEvent.click(compactionRow);
    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('r1:compaction:c1');

    // 3. 滚动内层 overflow:auto 容器并记住出发焦点。
    const scrollContainer = screen.getByTestId('timeline-scroll-container');
    scrollContainer.scrollTop = 240;
    fireEvent.scroll(scrollContainer);

    const trigger = screen.getByTestId('jump-review-result');
    trigger.focus();
    fireEvent.click(trigger);

    // 真实 NodeGlassboxDialog 弹出，且时间轴因切去 flow 而卸载。
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    expect(screen.queryByTestId('execution-timeline')).toBeNull();

    // 4. 浏览器后退：关闭真实 Dialog，并把时间轴的 Span、泳道筛选、缩放区间、内层滚动与焦点全部原位恢复。
    fireEvent.click(screen.getByTestId('browser-back'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByTestId('execution-timeline');

    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('r1:compaction:c1');
    expect(screen.getByTestId('timeline-lane-filter-COMPACTION')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('timeline-chart-frame').getAttribute('data-zoom-start')).toBe(
      zoomedStart
    );
    expect(screen.getByTestId('timeline-chart-frame').getAttribute('data-zoom-end')).toBe(
      zoomedEnd
    );
    await waitFor(() =>
      expect(screen.getByTestId('timeline-scroll-container').scrollTop).toBe(240)
    );
    expect(screen.getByRole('button', { name: '深度透视' })).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('手动关闭深链弹窗再后退仍恢复时间轴；手动深度透视不受影响；切运行关闭弹窗并复位时间轴状态', async () => {
    renderRealRunPage('/runs/r1');
    await screen.findByTestId('stub-flow');

    fireEvent.click(screen.getByRole('button', { name: '工程调试' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '深度透视' })).toBeInTheDocument()
    );

    // 1. 不经过深链手动打开玻璃盒弹窗：必须正常弹出并可手动关闭。
    fireEvent.click(screen.getByRole('button', { name: '深度透视' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /关闭透视窗口/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 2. 从时间轴选定 Span 进深链，先手动点关闭再后退：仍恢复时间轴与原选中 Span。
    fireEvent.click(screen.getByRole('button', { name: '时间轨' }));
    await screen.findByTestId('execution-timeline');
    fireEvent.click(screen.getByTestId('timeline-span-COMPACTION'));
    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('r1:compaction:c1');

    fireEvent.click(screen.getByTestId('jump-review-result'));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /关闭透视窗口/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByTestId('browser-back'));
    await screen.findByTestId('execution-timeline');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('r1:compaction:c1');

    // 3. 深链弹窗打开期间直接切换到其他运行 r2：旧弹窗立即关闭，切到 r2 时间轴时不再残留 r1 选中态。
    fireEvent.click(screen.getByTestId('jump-review-result'));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('jump-other-run'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(await screen.findByRole('button', { name: '时间轨' }));
    await screen.findByTestId('execution-timeline');
    expect(screen.queryByTestId('timeline-selected')).toBeNull();
  });

  it('P6 从第二个检查点进入时真实定位该检查点，不再永远停在 items[0]', async () => {
    runsApiMock.checkpoints.mockResolvedValue({
      checkpoints: [
        {
          id: 'cp1',
          stage: 'STAGE_A',
          createdAt: '2026-12-06T05:00:00Z',
          rounds: 1,
          tools: 0,
          elapsedMs: 1000,
          frozen: {
            completedNodes: 1,
            totalNodes: 2,
            handoffs: 0,
            modelCalls: 0,
            inputTokens: 0,
            outputTokens: 0,
            completedNodeKeys: ['analyze']
          }
        },
        {
          id: 'cp2',
          stage: 'STAGE_B',
          createdAt: '2026-12-06T05:01:00Z',
          rounds: 2,
          tools: 1,
          elapsedMs: 2000,
          frozen: {
            completedNodes: 2,
            totalNodes: 2,
            handoffs: 1,
            modelCalls: 1,
            inputTokens: 12,
            outputTokens: 6,
            completedNodeKeys: ['analyze', 'review']
          }
        }
      ]
    });
    renderRealRunPage('/runs/r1');
    await screen.findByTestId('stub-flow');
    fireEvent.click(screen.getByRole('button', { name: '工程调试' }));
    fireEvent.click(screen.getByRole('button', { name: '时间轨' }));
    await screen.findByTestId('execution-timeline');

    fireEvent.click(await screen.findByTestId('checkpoint-open-microscope-cp2'));
    const overlay = await screen.findByTestId('microscope-overlay');
    const p6 = within(overlay).getByTestId('microscope-panel-P6');
    await waitFor(() => {
      const focused = p6.querySelector('[data-focused-checkpoint-id="cp2"]');
      expect(focused).not.toBeNull();
      expect(focused).toHaveAttribute('aria-current', 'true');
    });
    expect(p6.querySelector('[data-focused-checkpoint-id="cp1"]')).toBeNull();
  });

  it('P6 从非默认 Span 进入时真实选中并展示该 Span 详情', async () => {
    renderRealRunPage('/runs/r1');
    await screen.findByTestId('stub-flow');
    fireEvent.click(screen.getByRole('button', { name: '工程调试' }));
    fireEvent.click(screen.getByRole('button', { name: '时间轨' }));
    await screen.findByTestId('execution-timeline');

    fireEvent.click(screen.getByTestId('timeline-span-COMPACTION'));
    expect(screen.getByTestId('timeline-selected')).toHaveTextContent('r1:compaction:c1');
    fireEvent.click(screen.getByTestId('timeline-open-microscope'));

    const overlay = await screen.findByTestId('microscope-overlay');
    const p6 = within(overlay).getByTestId('microscope-panel-P6');
    await waitFor(() =>
      expect(within(p6).getByTestId('timeline-selected')).toHaveTextContent('r1:compaction:c1')
    );
    expect(within(p6).getByTestId('timeline-span-COMPACTION')).toHaveAttribute(
      'data-focused-span-id',
      'r1:compaction:c1'
    );
  });

  it('P6 无目标时时间轨与检查点对象入口均禁用', async () => {
    runsApiMock.checkpoints.mockResolvedValue({ checkpoints: [] });
    renderRealRunPage('/runs/r1');
    await screen.findByTestId('stub-flow');
    fireEvent.click(screen.getByTestId('run-open-microscope'));
    const overlay = await screen.findByTestId('microscope-overlay');
    const p6 = within(overlay).getByTestId('microscope-panel-P6');
    expect(
      await within(p6).findByTestId('timeline-open-microscope', {}, { timeout: 5000 })
    ).toBeDisabled();
    expect(await within(p6).findByTestId('checkpoint-open-microscope')).toBeDisabled();
  });
});
