import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ArchitecturePage from '../architecture/ArchitecturePage';
import RunDetailPage from './RunDetailPage';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';

const tasks = vi.hoisted(() => ({ list: vi.fn(), archive: vi.fn(), create: vi.fn() }));
const samples = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn() }));
const useRunExecution = vi.fn();
const useRunEvents = vi.fn();
const useNodeDetail = vi.fn();
const useRunDelivery = vi.fn();
const rounds = vi.fn();
const forks = vi.fn();

vi.mock('../../api/tasks', () => ({ tasksApi: tasks }));
vi.mock('../../api/samples', () => ({ samplesApi: samples }));
vi.mock('../../api/agents', () => ({ agentsApi: { catalog: vi.fn().mockResolvedValue([]) } }));
vi.mock('../../hooks/useRunExecution', () => ({
  useRunExecution: (...args) => useRunExecution(...args),
  useRunEvents: (...args) => useRunEvents(...args),
  useNodeDetail: (...args) => useNodeDetail(...args),
  useRunDelivery: (...args) => useRunDelivery(...args)
}));
vi.mock('../../api/runs', () => ({
  runsApi: {
    rounds: (...args) => rounds(...args),
    forks: (...args) => forks(...args),
    handoffEdges: vi.fn().mockResolvedValue({ occurrences: [], latest: null }),
    handoffEdgeDetail: vi.fn(),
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
  reportUrl: runId => `/api/runs/${runId}/report`
}));
vi.mock('../../layout/pageChrome', () => ({ usePageChrome: () => undefined }));
vi.mock('../../components/ToastProvider', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() })
}));
vi.mock('../auth/AuthGate', () => ({ useAuth: () => ({ user: { role: 'USER' } }) }));

vi.mock('../workflows/RunFlowGraph', () => ({
  default: () => <div data-testid="run-flow-graph" />
}));
vi.mock('./RunHeader', () => ({ default: () => <div data-testid="run-header" /> }));
vi.mock('./RunDiagnosticsBanner', () => ({ default: () => null }));
vi.mock('./RunShareMenu', () => ({ default: () => null }));
vi.mock('./RunRoundsBar', () => ({ default: () => null }));
vi.mock('./RunOutputsPanel', () => ({ default: () => null }));
vi.mock('./RunListView', () => ({ default: () => null }));
vi.mock('./ToolApprovalDrawer', () => ({ default: () => null }));
vi.mock('./HandoffEdgePanel', () => ({ default: () => null }));
vi.mock('./HandoffEdgeDrawer', () => ({ default: () => null }));
vi.mock('./RunDiagnosticsDrawer', () => ({ default: () => null }));
vi.mock('./NodeInspector', () => ({ default: () => null }));
vi.mock('./FloatingGlassInspector', () => ({ default: () => null }));
vi.mock('./ExternalTraceSection', () => ({ default: () => null }));
vi.mock('../checkpoints/ExecutionTimelinePanel', () => ({
  default: () => <div data-testid="timeline-panel" />
}));
vi.mock('../checkpoints/CheckpointTimeTravelPanel', () => ({ default: () => null }));
vi.mock('../checkpoints/RunCompareDiffView', () => ({ default: () => null }));

const view = {
  runId: 'run-1',
  taskId: 'task-1',
  runStatus: 'RUNNING',
  nodes: [
    {
      id: 'write',
      label: '修改',
      role: 'CODER',
      status: 'RUNNING',
      kind: 'AGENT',
      definitionId: 'builtin:coder',
      definitionVersion: 1
    },
    { id: 'review', label: '审查', role: 'REVIEWER', status: 'PENDING', kind: 'AGENT' }
  ],
  edges: [],
  revisionEdges: [],
  focus: { active: [{ nodeId: 'write' }] },
  blocking: [],
  availableActions: [],
  generatedAt: '2026-01-01T00:00:00Z'
};

const detail = {
  run: { ID: 'run-1', STATUS: 'RUNNING' },
  task: { ID: 'task-1', GOAL: '验证六环深链', TASK_STATUS: 'RUNNING' },
  agentAssemblies: []
};

function executionState() {
  return {
    detail,
    view,
    live: false,
    streamConnected: false,
    streamNodeId: null,
    streamsByNode: {},
    gatesByNode: new Map([['write', { gate: 'PATH_WRITE' }]]),
    loading: false,
    error: null,
    refetch: () => {}
  };
}

const SAMPLE_BUBBLE_SORT = 'sample_84f_bubble_sort';
const SAMPLE_PATH_BLOCKED = 'sample_79b_path_blocked';

const sample = {
  sampleId: SAMPLE_BUBBLE_SORT,
  title: '排序修复标本',
  kind: 'COMPLETED',
  summary: '只读标本',
  run: { status: 'COMPLETED', modelMode: 'mock' },
  plan: { nodes: [{ nodeId: 'write', role: 'CODER', title: '写文件', status: 'COMPLETED' }] },
  gatewayChecks: [
    {
      callId: 'call-1',
      toolName: 'write_file',
      resultStatus: 'DENIED',
      actionStarted: false,
      checks: [{ gate: 'PATH_WRITE', status: 'DENIED', detail: '路径越界' }]
    }
  ],
  timeline: [{ seq: 1, atMs: 12, kind: 'RUN_STARTED', label: '运行开始' }],
  delivery: { acceptance: [], files: [], result: '完成' }
};

function renderRoute(entry) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/architecture" element={<ArchitecturePage />} />
            <Route path="/runs/:runId" element={<RunDetailPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
}

async function clickRingEvidence(ring) {
  const user = userEvent.setup();
  await user.click(await screen.findByTestId(`kernel-ring-${ring}`));
  await user.click(screen.getByTestId('kernel-open-evidence'));
  return user;
}

/**
 * 与后端 RecordedSampleCatalog.SAMPLE_IDS 完全一致：未知 ID（含旧短 ID sample_84f）一律 404。
 * 若入口误拼旧 ID，路由测试会直接进入真实错误态，而不是被宽容替身掩盖。
 */
function mockRecordedSamples() {
  const fixtures = new Map([
    [SAMPLE_BUBBLE_SORT, sample],
    [SAMPLE_PATH_BLOCKED, { ...sample, sampleId: SAMPLE_PATH_BLOCKED, title: '路径拦截标本' }]
  ]);
  samples.get.mockImplementation(id => {
    const fixture = fixtures.get(id);
    if (!fixture) {
      return Promise.reject(
        Object.assign(new Error(`recorded sample not found: ${id}`), {
          status: 404,
          errorCode: 'SAMPLE_NOT_FOUND'
        })
      );
    }
    return Promise.resolve(fixture);
  });
}

describe('L1 六环查看证据真实路由定位', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    tasks.list.mockResolvedValue([{ runId: 'run-1', goal: '验证六环深链' }]);
    tasks.archive.mockResolvedValue({});
    rounds.mockResolvedValue([]);
    forks.mockResolvedValue({ forks: [] });
    useRunExecution.mockReturnValue(executionState());
    useRunEvents.mockReturnValue({ data: [], isLoading: false });
    useNodeDetail.mockReturnValue({
      data: {
        attempts: [
          {
            number: 1,
            models: [{ id: 'm1', inputTokens: 10, outputTokens: 5 }],
            tools: [],
            assembly: { components: { memoryMatches: [] } }
          }
        ],
        toolFunnel: null,
        inboundHandoffs: [],
        outboundHandoffs: []
      },
      isLoading: false,
      error: null
    });
    useRunDelivery.mockReturnValue({ data: null, isLoading: false });
    mockRecordedSamples();
  });

  it.each([
    ['01', 'P4'],
    ['03', 'P2'],
    ['05', 'P1'],
    ['06', 'P6']
  ])('最近运行：环 %s 从 L1 导航后在 RunDetail 打开原语 %s', async (ring, primitive) => {
    renderRoute('/architecture');
    await clickRingEvidence(ring);
    const overlay = await screen.findByTestId('microscope-overlay');
    expect(screen.getByTestId('run-header')).toBeInTheDocument();
    expect(overlay).toHaveAttribute('data-initial-tab', primitive);
    expect(overlay).toHaveAttribute('data-source-id', ring === '06' ? 'run-1' : 'write');
    const panel = {
      P1: () => screen.getByText('暂无工具调用记录'),
      P2: () => screen.getByTestId('microscope-empty'),
      P4: () => screen.getByTestId('assembly-funnel-attempt'),
      P6: () => screen.getByTestId('timeline-panel')
    }[primitive];
    expect(await panel()).toBeInTheDocument();
  });

  it('无节点运行时明确提示缺失，不静默提前返回', async () => {
    tasks.list.mockResolvedValue([{ runId: 'run-1', goal: '空节点' }]);
    useRunExecution.mockReturnValue({ ...executionState(), view: { ...view, nodes: [] } });
    renderRoute('/architecture');
    await clickRingEvidence('05');
    expect(await screen.findByTestId('kernel-ring-missing')).toHaveTextContent(
      '该运行没有可定位的节点'
    );
    expect(screen.queryByTestId('microscope-overlay')).not.toBeInTheDocument();
  });

  it('只读标本 05 进入 space 并高亮门检区', async () => {
    tasks.list.mockResolvedValue([]);
    renderRoute('/architecture');
    await clickRingEvidence('05');
    await waitFor(() => expect(samples.get).toHaveBeenCalledWith(SAMPLE_BUBBLE_SORT));
    expect(samples.get).not.toHaveBeenCalledWith('sample_84f');
    expect(await screen.findByTestId('sample-evidence-gates')).toHaveAttribute(
      'data-highlighted',
      'true'
    );
  });

  it('只读标本 06 进入 timeline 并高亮时间轨区', async () => {
    tasks.list.mockResolvedValue([]);
    renderRoute('/architecture');
    await clickRingEvidence('06');
    await waitFor(() => expect(samples.get).toHaveBeenCalledWith(SAMPLE_BUBBLE_SORT));
    expect(await screen.findByTestId('sample-evidence-timeline')).toHaveAttribute(
      'data-highlighted',
      'true'
    );
  });

  it('只读标本 02 未采集证据时展示诚实缺失提示', async () => {
    tasks.list.mockResolvedValue([]);
    renderRoute('/architecture');
    await clickRingEvidence('02');
    await waitFor(() => expect(samples.get).toHaveBeenCalledWith(SAMPLE_BUBBLE_SORT));
    expect(await screen.findByTestId('sample-kernel-ring-notice')).toHaveTextContent(
      '本标本未采集记忆与检索证据。'
    );
  });
});
