import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import RunEvidencePanel from './RunEvidencePanel';
import { I18nProvider } from '../../i18n/I18nProvider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runsApi = vi.hoisted(() => ({
  agentMetrics: vi.fn(),
  skills: vi.fn(),
  memoryLoad: vi.fn(),
  toolGrants: vi.fn(),
  agentSessions: vi.fn()
}));
const modelApi = vi.hoisted(() => ({ estimateRun: vi.fn() }));

vi.mock('../../api/runs', () => ({ runsApi }));
vi.mock('../../api/modelConnections', () => ({ modelConnectionsApi: modelApi }));

/** 旧版角色交接与工作流依赖交接必须同屏展示，且各自标明来源与状态。 */
describe('RunEvidencePanel 交接统一展示', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runsApi.agentMetrics.mockResolvedValue([]);
    runsApi.skills.mockResolvedValue([]);
    runsApi.memoryLoad.mockResolvedValue(null);
    runsApi.toolGrants.mockResolvedValue([]);
    runsApi.agentSessions.mockResolvedValue([]);
    modelApi.estimateRun.mockRejectedValue(new Error('不可用'));
  });

  function renderPanel(detail) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <RunEvidencePanel runId="run-1" detail={detail} />
        </I18nProvider>
      </QueryClientProvider>
    );
  }

  it('同时展示旧版交接与工作流交接，不合并也不互相覆盖', async () => {
    const detail = {
      handoffs: [
        {
          ID: 'h-1',
          DIRECTION: 'DELEGATION',
          PAYLOAD: { sender: '协调者', receiver: '实施者', goal: '实现排序', status: 'DELIVERED' },
          RECEIVED_AT: '2026-12-01T09:01:00Z'
        }
      ],
      workflowHandoffs: [
        {
          senderAttemptId: 'send-attempt-1111',
          dependencyNodeId: 'node-up-1111',
          receiverAttemptId: 'recv-attempt-2222',
          receiverNodeId: 'node-down-2222',
          acceptedAt: '2026-12-01T10:00:00Z'
        }
      ]
    };

    renderPanel(detail);

    expect(await screen.findByText('2 条')).toBeInTheDocument();
    const legacy = screen.getByTestId('legacy-handoff');
    expect(within(legacy).getByText('旧版角色交接')).toBeInTheDocument();
    expect(within(legacy).getByText('已接收')).toBeInTheDocument();
    expect(within(legacy).getByText(/协调者 → 实施者/)).toBeInTheDocument();

    const workflow = screen.getByTestId('workflow-handoff');
    expect(within(workflow).getByText('工作流依赖交接')).toBeInTheDocument();
    expect(within(workflow).getByText('已接收')).toBeInTheDocument();
    expect(within(workflow).getByText(/上游节点/)).toBeInTheDocument();
    expect(within(workflow).getByText(/接收节点/)).toBeInTheDocument();
  });

  it('只有工作流交接时不再显示「没有任何交接记录」', async () => {
    renderPanel({
      handoffs: [],
      workflowHandoffs: [
        {
          dependencyNodeId: 'node-a',
          receiverAttemptId: 'recv-a',
          receiverNodeId: 'node-b',
          acceptedAt: ''
        }
      ]
    });

    expect(await screen.findByText('1 条')).toBeInTheDocument();
    expect(screen.queryByText('此运行没有结构化交接记录。')).toBeNull();
    expect(screen.getByTestId('workflow-handoff')).toBeInTheDocument();
    expect(screen.getByText('状态未知')).toBeInTheDocument();
  });
});
