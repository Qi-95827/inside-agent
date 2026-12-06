/**
 * N-04 异常深链浏览器后退真实集成回归（不 Mock `NodeInspector` 与 `NodeGlassboxDialog`）。
 *
 * <p>锁死核心缺陷：在工程调试视角（检查器原本已打开并保持挂载）下，从执行时间轴通过深链
 * `?nodeId=...&glassbox=result` 打开宽屏玻璃盒弹窗后，点击浏览器后退移除 URL 参数时：
 * 1. 即使 `NodeInspector` 未卸载，真实 `<Dialog role="dialog">` 也必须立即关闭，绝不残留遮罩；
 * 2. 来源 `timeline` Tab、原选中节点与焦点必须完整恢复；
 * 3. 用户先手动关闭深链弹窗再点后退，同样恢复 `timeline`；
 * 4. 用户不经深链手动点「深度透视」打开弹窗不受影响；跨运行切换必关旧弹窗。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
// 只替身重型画布与甘特容器，保持 RunDetailPage、SplitPane、NodeInspector、NodeGlassboxDialog 全部真实挂载。
vi.mock('../workflows/RunFlowGraph', () => ({
  default: ({ onSelectNode }) => (
    <div data-testid="stub-flow">
      <button type="button" data-testid="pick-analyze" onClick={() => onSelectNode?.('analyze')}>
        analyze
      </button>
    </div>
  )
}));
vi.mock('../checkpoints/ExecutionTimelinePanel', () => ({
  default: () => <div data-testid="real-timeline-view">timeline</div>
}));
vi.mock('../checkpoints/CheckpointTimeTravelPanel', () => ({
  default: () => <div data-testid="real-checkpoint-view">checkpoints</div>
}));

function makeView(runId) {
  return {
    runId,
    taskId: `task-${runId}`,
    runStatus: 'COMPLETED',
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

describe('RunDetailPage + 真实 NodeInspector 深链后退闭环（N-04）', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    window.localStorage.clear();
    // 桌面宽屏：让 SplitPane 右侧内联挂载真实 NodeInspector，确保检查器在后退时不会因窄屏抽屉卸载。
    globalThis.__wbMedia.set('(min-width:1024px)', true);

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
    runsApiMock.timeline.mockResolvedValue({ spans: [], limitations: [] });
    runsApiMock.checkpoints.mockResolvedValue({ checkpoints: [] });
    runsApiMock.delivery.mockResolvedValue({ files: [] });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('工程调试视角下检查器持续挂载时，从时间轴跳入深链再后退，真实玻璃盒 Dialog 必须关闭并回到时间轴', async () => {
    renderRealRunPage('/runs/r1');
    await screen.findByTestId('stub-flow');

    // 切到工程调试视角：页面自动选中 analyze 并打开右侧真实 NodeInspector。
    fireEvent.click(screen.getByRole('button', { name: '工程调试' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '深度透视' })).toBeInTheDocument()
    );

    // 切到执行时间轴，并记住出发焦点。
    fireEvent.click(screen.getByRole('tab', { name: '执行时间轴' }));
    await screen.findByTestId('real-timeline-view');

    const trigger = screen.getByTestId('jump-review-result');
    trigger.focus();
    fireEvent.click(trigger);

    // 真实 NodeGlassboxDialog 弹出。
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());

    // 模拟浏览器后退：虽然 NodeInspector 仍为 analyze 持续挂载，真实 Dialog 必须立即关闭并回到时间轴。
    fireEvent.click(screen.getByTestId('browser-back'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await screen.findByTestId('real-timeline-view');
    expect(screen.getByRole('button', { name: '深度透视' })).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('先手动关闭深链弹窗再点后退仍恢复来源时间轴；手动打开透视窗口不受影响；切运行自动关闭弹窗', async () => {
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

    // 2. 从时间轴进深链，手动点关闭按钮后再点浏览器后退：依然恢复来源时间轴。
    fireEvent.click(screen.getByRole('tab', { name: '执行时间轴' }));
    await screen.findByTestId('real-timeline-view');
    fireEvent.click(screen.getByTestId('jump-review-result'));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /关闭透视窗口/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByTestId('browser-back'));
    await screen.findByTestId('real-timeline-view');
    expect(screen.queryByRole('dialog')).toBeNull();

    // 3. 深链弹窗打开期间直接切换到其他运行 r2：旧运行弹窗立即关闭。
    fireEvent.click(screen.getByTestId('jump-review-result'));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('jump-other-run'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
