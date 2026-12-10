import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../../app/queryClient';
import { I18nProvider } from '../../i18n/I18nProvider';
import HandoffEdgeDrawer from './HandoffEdgeDrawer';

const state = vi.hoisted(() => ({
  occurrences: [] as Array<Record<string, unknown>>,
  details: {} as Record<string, Record<string, unknown>>
}));

vi.mock('../../api/runs', () => ({
  runsApi: {
    handoffEdges: async () => ({
      occurrences: state.occurrences,
      latest: state.occurrences[0] ?? null
    }),
    handoffEdgeDetail: async (
      _runId: string,
      _from: string,
      _to: string,
      kind: string,
      id: string
    ) => state.details[`${kind}:${id}`]
  }
}));

const agentOccurrence = {
  receiverKind: 'AGENT',
  receiverId: 'attempt-1',
  receiverAttemptNo: 1,
  sourceKind: 'AGENT',
  sourceRunId: 'run-1',
  acceptedAt: '2026-01-01T00:00:00Z'
};

const secondAgentOccurrence = {
  receiverKind: 'AGENT',
  receiverId: 'attempt-2',
  receiverAttemptNo: 2,
  sourceKind: 'AGENT',
  sourceRunId: 'run-1',
  acceptedAt: '2026-01-02T00:00:00Z'
};

const checkOccurrence = {
  receiverKind: 'SYSTEM_CHECK',
  receiverId: 'check-9',
  receiverAttemptNo: 1,
  sourceKind: 'SYSTEM_CHECK',
  sourceRunId: 'run-1',
  acceptedAt: '2026-01-03T00:00:00Z'
};

function renderDrawer() {
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLocale="zh-CN">
        <HandoffEdgeDrawer
          open
          runId="run-1"
          fromNodeId="analyze"
          toNodeId="write"
          fromLabel="分析"
          toLabel="实现"
          onClose={() => {}}
        />
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('交接透视抽屉', () => {
  beforeEach(() => {
    queryClient.clear();
    state.occurrences = [agentOccurrence, secondAgentOccurrence];
    state.details = {
      'AGENT:attempt-1': {
        occurrence: agentOccurrence,
        upstream: {
          values: { sourceRunId: 'run-1', senderAttemptId: 'attempt-0', toolEvidenceCount: 0 },
          notes: ['该次交接未附带工具证据']
        },
        platform: {
          values: { handoffChecks: [], edgeContract: null },
          notes: ['未声明边契约']
        },
        receiver: {
          values: {
            attribution: 'ACCEPTED_NO_MODEL_CALL',
            modelCallId: null,
            injectedChars: 0,
            estimatedTokens: null,
            excerptPreview: null,
            payloadAvailability: 'NOT_APPLICABLE'
          },
          notes: ['本迭代尚未接线首调绑定']
        },
        notes: ['模型首调后的注入状态尚未接入']
      },
      'AGENT:attempt-2': {
        occurrence: secondAgentOccurrence,
        upstream: { values: { sourceRunId: 'run-1' }, notes: [] },
        platform: { values: { edgeContract: null }, notes: [] },
        receiver: {
          values: {
            attribution: 'LEGACY_ESTIMATE_ONLY',
            modelCallId: null,
            injectedChars: 0,
            estimatedTokens: null,
            excerptPreview: null,
            payloadAvailability: 'UNAVAILABLE'
          },
          notes: ['历史运行缺少上下文归因行，只能查看整次 HANDOFF 估算']
        },
        notes: []
      },
      'SYSTEM_CHECK:check-9': {
        occurrence: checkOccurrence,
        upstream: {
          values: { sourceKind: 'AGENT', sourceAttemptId: 'attempt-1', sourceRunId: 'run-1' },
          notes: []
        },
        platform: { values: { edgeContract: null }, notes: ['系统检查接收没有平台闸门差异'] },
        receiver: {
          values: {
            modelAttribution: 'NOT_APPLICABLE',
            toolFunnel: 'NOT_APPLICABLE',
            tokens: 'NOT_APPLICABLE',
            payloadAvailability: 'NOT_APPLICABLE',
            checkStatus: 'PASS',
            checkSummary: '检查通过'
          },
          notes: ['系统检查接收不产生 Agent 尝试、模型调用或上下文归因行']
        },
        notes: ['系统检查接收的模型与工具归因显示为「不适用」']
      }
    };
  });

  it('打开显微镜时传出所点边与当前接收者身份，供 P5 精确取数', async () => {
    const onOpenMicroscope = vi.fn();
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider initialLocale="zh-CN">
          <HandoffEdgeDrawer
            open
            runId="run-1"
            fromNodeId="analyze"
            toNodeId="write"
            fromLabel="分析"
            toLabel="实现"
            onClose={() => {}}
            onOpenMicroscope={onOpenMicroscope}
          />
        </I18nProvider>
      </QueryClientProvider>
    );
    await screen.findByText('交接透视');
    await screen.findByTestId('handoff-column-upstream');
    fireEvent.click(screen.getByTestId('handoff-open-microscope'));
    expect(onOpenMicroscope).toHaveBeenCalledWith({
      fromNodeId: 'analyze',
      toNodeId: 'write',
      receiverKind: 'AGENT',
      receiverId: 'attempt-1'
    });
  });

  it('默认展示最新一轮，并如实渲染「已认领未调模型」与列备注', async () => {
    renderDrawer();
    expect(await screen.findByText('交接透视')).toBeInTheDocument();
    expect(await screen.findByTestId('handoff-attribution-notice')).toHaveTextContent(
      '已认领、尚未发生模型调用'
    );
    expect(screen.getAllByText('该次交接未附带工具证据').length).toBeGreaterThan(0);
    expect(screen.getAllByText('未声明边契约').length).toBeGreaterThan(0);
    expect(screen.getByTestId('handoff-column-upstream')).toHaveTextContent('发送尝试');
    expect(screen.getByTestId('handoff-column-receiver')).toHaveTextContent('注入字符数');
  });

  it('切换到历史轮次后显示「只有整次估算」与「载荷不可用」', async () => {
    renderDrawer();
    await screen.findByTestId('handoff-attribution-notice');
    await userEvent.click(screen.getByRole('button', { name: /第 2 次/ }));
    await waitFor(() =>
      expect(screen.getByTestId('handoff-attribution-notice')).toHaveTextContent(
        '历史运行缺归因，只有整次 HANDOFF 估算'
      )
    );
    // 顶部状态条与接收列都会显示载荷状态：两处都来自同一个服务端值，不额外造文案。
    expect(screen.getAllByText('载荷不可用（未记录或已失效）').length).toBeGreaterThan(0);
  });

  it('系统检查接收把模型/工具/Token 显示为不适用，而不是造数', async () => {
    state.occurrences = [checkOccurrence];
    renderDrawer();
    const receiver = await screen.findByTestId('handoff-column-receiver');
    expect(screen.getByText('模型 / 工具 / Token：不适用')).toBeInTheDocument();
    const notApplicable = receiver.querySelectorAll('*');
    const texts = Array.from(notApplicable).filter(element => element.textContent === '不适用');
    expect(texts.length).toBeGreaterThanOrEqual(3);
    expect(receiver).toHaveTextContent('检查通过');
    expect(screen.queryByTestId('handoff-attribution-notice')).toBeNull();
  });

  it('没有交接记录时给出明确说明而不是空白', async () => {
    state.occurrences = [];
    renderDrawer();
    expect(
      await screen.findByText('该边还没有交接记录（可能尚未执行到接收节点）。')
    ).toBeInTheDocument();
  });
});
