import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';
import { useAuth } from '../auth/AuthGate';
import ReaderPageShell from './ReaderPageShell';
import {
  readerApi,
  type ReaderActionDetail,
  type ReaderOverview,
  type RunMechanismIndex,
  type TeachingPage
} from '../../api/reader';

vi.mock('../auth/AuthGate', () => ({
  useAuth: vi.fn()
}));

vi.mock('../../api/reader', () => ({
  readerApi: {
    overview: vi.fn(),
    actionDetail: vi.fn(),
    recordMeta: vi.fn(),
    recordContent: vi.fn(),
    relations: vi.fn(),
    mechanisms: vi.fn(),
    teachingPage: vi.fn(),
    teachingCard: vi.fn(),
    teachingEvaluate: vi.fn()
  }
}));

function makeOverview(
  templateId: 'shipping-v1' | 'activities-v1',
  lastRunSeq = '4'
): ReaderOverview {
  return {
    runId: `run-${templateId}`,
    goal: templateId === 'shipping-v1' ? '修复运费边界' : '只读审计活动配置',
    phase: 'COMPLETED',
    workspaceScope: {
      workspaceId: 'ws-1',
      fileScopes: [templateId === 'shipping-v1' ? 'shipping.js' : 'activities.json'],
      writeEnabled: templateId === 'shipping-v1'
    },
    lastRunSeq,
    evidenceVersion: `v-${lastRunSeq}`,
    branches: [],
    pending: [],
    capabilities: {
      hasStructuredEvidence: true,
      contentChunked: true,
      relationsSupported: true,
      lessonTemplateId: templateId,
      lessonLaunchId: `launch-${templateId}`,
      planStages: [
        {
          nodeId: 'n1',
          sequence: 1,
          key: 'exec',
          label: '执行节点',
          phase: 'RUN',
          role: 'EXECUTOR',
          status: 'SUCCEEDED',
          workspaceRead: true,
          workspaceWrite: templateId === 'shipping-v1'
        }
      ]
    },
    actionsPage: {
      items: [
        {
          actionId: 'act-model-1',
          revision: 1,
          scope: { nodeId: 'n1', attemptId: 'att-1' },
          kind: 'MODEL_CALL',
          titleKey: 'reader.action.model_call',
          args: { modelCallId: 'M1', modelName: 'gpt-4o-mini', dispatchOrdinal: 1 },
          state: 'SUCCEEDED',
          gapCodes: []
        },
        {
          actionId: 'act-tool-1',
          revision: 1,
          scope: { nodeId: 'n1', attemptId: 'att-1' },
          kind: 'TOOL_EXECUTION',
          titleKey: 'reader.action.tool_execution',
          args: { toolCallId: 'T1', toolName: 'read_file' },
          state: 'SUCCEEDED',
          gapCodes: []
        },
        {
          actionId: 'act-outcome-1',
          revision: 1,
          scope: { nodeId: 'n1', attemptId: 'att-1' },
          kind: 'OUTCOME',
          titleKey: 'reader.action.outcome',
          args: { summary: 'done' },
          state: 'SUCCEEDED',
          gapCodes: []
        }
      ],
      snapshot: { evidenceVersion: `v-${lastRunSeq}`, lastRunSeq, totalActions: 3 }
    }
  };
}

function makeActionDetail(
  templateId: 'shipping-v1' | 'activities-v1',
  actionId: string
): ReaderActionDetail {
  const isTool = actionId === 'act-tool-1';
  const summary = {
    actionId,
    revision: 1,
    scope: { nodeId: 'n1', attemptId: 'att-1' },
    kind: isTool ? 'TOOL_EXECUTION' : actionId === 'act-outcome-1' ? 'OUTCOME' : 'MODEL_CALL',
    titleKey: 'reader.action',
    args: isTool ? { toolCallId: 'T1', toolName: 'read_file' } : { modelCallId: 'M1' },
    state: 'SUCCEEDED',
    gapCodes: []
  };
  const opportunities =
    templateId === 'shipping-v1' && actionId === 'act-model-1'
      ? [
          {
            templateId: 'shipping-v1',
            questionKey: 'lesson.q.modelVsTool',
            priority: 1,
            targetRefs: ['act-model-1']
          }
        ]
      : [];
  return {
    summary,
    modules: [
      {
        occurrenceId: `occ-${actionId}`,
        scope: { nodeId: 'n1' },
        actionId,
        moduleKey: 'agent-loop',
        reactionKey: isTool ? 'tool.executed' : 'model.responded',
        inputRefs: ['in-1'],
        decisionRefs: [],
        outputRefs: ['out-1'],
        ruleVersion: 'v1'
      }
    ],
    edges: [
      {
        from: 'M1',
        to: 'T1',
        kind: 'TRIGGERED',
        basisRefs: ['r1'],
        visibility: 'VISIBLE',
        orderBasis: 'seq'
      }
    ],
    refs: [
      {
        ref: 'r1',
        recordId: isTool ? 'rec-tool' : 'rec-model',
        revision: 1,
        direction: isTool ? 'RESULT' : 'OUTPUT',
        blockId: isTool ? 'B9' : 'B1',
        coverage: isTool ? 'PARTIAL' : 'FULL',
        referenceIntact: true
      }
    ],
    changes: [],
    opportunities,
    records: [
      {
        recordId: isTool ? 'rec-tool' : 'rec-model',
        revision: 1,
        sourceKind: isTool ? 'TOOL_CALL' : 'MODEL_CALL',
        sourceId: isTool ? 'T1' : 'M1',
        dispatchOrdinal: 1,
        direction: isTool ? 'RESULT' : 'OUTPUT',
        representation: 'RAW',
        format: 'json',
        captureState: isTool ? 'PARTIAL' : 'FULL',
        maskVersion: 'v1',
        storedBytes: '32000',
        blocks: [
          {
            blockId: isTool ? 'B9' : 'B1',
            messageIndex: 0,
            blockIndex: 0,
            role: isTool ? 'TOOL' : 'ASSISTANT',
            blockKind: isTool ? 'TOOL_RESULT' : 'TOOL_USE',
            digest: 'dig-1',
            coverage: isTool ? 'PARTIAL' : 'FULL'
          }
        ]
      }
    ],
    impacts: [],
    gaps: isTool ? ['OUTPUT_PARTIAL'] : []
  };
}

const mechanismsFixture: RunMechanismIndex = {
  runId: 'run-shipping-v1',
  evidenceVersion: 'v-4',
  items: [
    {
      definition: {
        topicKey: 'agent-loop',
        moduleKey: 'agent-loop',
        locale: 'zh-CN',
        title: '单轮循环与工具门控',
        why: '防止模型无边界执行动作',
        limits: '受 maxRounds 约束',
        sourceSymbol: 'ControlledAgentRuntime.execute',
        supportedVersions: ['v1'],
        legacyNames: []
      },
      availability: 'OBSERVED',
      statusReason: '已观测到 2 次循环',
      occurrences: [
        {
          occurrenceId: 'occ-act-model-1',
          actionId: 'act-model-1',
          reactionKey: 'model.responded',
          inputRefs: [],
          decisionRefs: [],
          outputRefs: [],
          ruleVersion: 'v1'
        }
      ]
    },
    {
      definition: {
        topicKey: 'prefix-cache',
        moduleKey: 'prefix-cache',
        locale: 'zh-CN',
        title: '前缀缓存稳定度',
        why: '降低重复前缀成本',
        limits: '只衡量结构前缀',
        sourceSymbol: 'ContextAssemblyService.assemble',
        supportedVersions: ['v1'],
        legacyNames: []
      },
      availability: 'NOT_TRIGGERED',
      statusReason: '未触发前缀缓存命中比较',
      occurrences: []
    },
    {
      definition: {
        topicKey: 'workspace-guard',
        moduleKey: 'workspace-guard',
        locale: 'zh-CN',
        title: '权限边界守卫',
        why: '阻止越权写盘',
        limits: '仅放行课内声明路径',
        sourceSymbol: 'ToolApprovalService.evaluate',
        supportedVersions: ['v1'],
        legacyNames: []
      },
      availability: 'DISABLED',
      statusReason: '只读模板未开启写入通道',
      occurrences: []
    }
  ]
};

function renderReader(
  templateId: 'shipping-v1' | 'activities-v1',
  liveLastRunSeq: string | null = '4',
  teachingEnabled = false
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  const onSwitchToClassic = vi.fn();
  const initialOverview = makeOverview(templateId, liveLastRunSeq ?? '4');
  if (teachingEnabled) initialOverview.capabilities.teachingContrastV1 = true;
  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLocale="zh-CN">
        <ReaderPageShell
          runId={`run-${templateId}`}
          initialOverview={initialOverview}
          liveLastRunSeq={liveLastRunSeq ? Number(liveLastRunSeq) : null}
          onSwitchToClassic={onSwitchToClassic}
        />
      </I18nProvider>
    </QueryClientProvider>
  );
  return { queryClient, onSwitchToClassic, ...view };
}

describe('ReaderPageShell 真实因果阅读、PIN 隔离、溯源返回与机制索引', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    (useAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      user: { id: 'u1', username: 'alice' }
    });
    vi.mocked(readerApi.mechanisms).mockResolvedValue(mechanismsFixture);
    vi.mocked(readerApi.recordContent).mockResolvedValue({
      startByte: '0',
      endByte: '42',
      text: '{"tool":"read_file","path":"shipping.js"}',
      nextCursor: '42',
      coverage: 'FULL',
      atStoredEnd: false
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('撤权后隐藏固定动作、记录和目录', async () => {
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, id) =>
      makeActionDetail('shipping-v1', id)
    );
    vi.mocked(readerApi.overview).mockResolvedValue(makeOverview('shipping-v1', '4'));
    renderReader('shipping-v1', '4');
    fireEvent.click(await screen.findByTestId('reader-action-item-act-tool-1'));
    await waitFor(() =>
      expect(screen.getByTestId('reader-mode-chip')).toHaveTextContent(/阅读已固定|PIN/)
    );
    fireEvent(window, new CustomEvent('reader-access-lost', { detail: 'run-shipping-v1' }));
    await waitFor(() => expect(screen.queryByTestId('reader-step-main')).toBeNull());
    expect(screen.queryByTestId('reader-action-rail')).toBeNull();
    expect(screen.queryByTestId('reader-record-modal')).toBeNull();
  });

  it('首课展示教学问题；迁移任务严格零提示；PIN 模式不受新运行水位抢夺焦点', async () => {
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, actionId) =>
      makeActionDetail('shipping-v1', actionId)
    );
    vi.mocked(readerApi.overview).mockResolvedValue(makeOverview('shipping-v1', '4'));

    const { rerender, queryClient } = renderReader('shipping-v1', '4');

    await waitFor(() =>
      expect(screen.getByTestId('reader-step-main')).toHaveTextContent('OUTCOME · SUCCEEDED')
    );

    // 点击动作 2 (TOOL_EXECUTION) 进入 PIN 模式
    fireEvent.click(screen.getByTestId('reader-action-item-act-tool-1'));
    await waitFor(() =>
      expect(screen.getByTestId('reader-step-main')).toHaveTextContent('TOOL_EXECUTION · SUCCEEDED')
    );
    expect(screen.getByTestId('reader-mode-chip')).toHaveTextContent(/阅读已固定|PIN/);

    // 推进 liveLastRunSeq 水位 -> 显示未看提示，但绝不打断当前 PIN 位置
    rerender(
      <QueryClientProvider client={queryClient}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-shipping-v1"
            initialOverview={makeOverview('shipping-v1', '4')}
            liveLastRunSeq={6}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByTestId('reader-mode-chip')).toHaveTextContent(/1/));
    expect(screen.getByTestId('reader-step-main')).toHaveTextContent('TOOL_EXECUTION · SUCCEEDED');

    // 验证 activities-v1 迁移任务严格零提示（没有教学机会标题覆盖）
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, actionId) =>
      makeActionDetail('activities-v1', actionId)
    );
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-activities-v1"
            initialOverview={makeOverview('activities-v1', '4')}
            liveLastRunSeq={4}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );
    await waitFor(() =>
      expect(screen.getAllByTestId('reader-step-main')[1]).toHaveTextContent('OUTCOME · SUCCEEDED')
    );
    expect(screen.queryByText(/谁决定了下一条工具调用/)).not.toBeInTheDocument();
  });

  it('因果溯源 B9 -> M1 后可两次 POP_BACK 归位，并打开 PARTIAL 分片与机制三态索引', async () => {
    vi.mocked(readerApi.overview).mockResolvedValue(makeOverview('shipping-v1', '4'));
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, actionId) =>
      makeActionDetail('shipping-v1', actionId)
    );
    vi.mocked(readerApi.relations).mockResolvedValue({
      anchor: {
        recordId: 'rec-tool',
        revision: 1,
        blockId: 'B9',
        sourceKind: 'TOOL_CALL',
        sourceId: 'T1',
        dispatchOrdinal: 1,
        direction: 'RESULT',
        captureState: 'PARTIAL',
        coverage: 'PARTIAL',
        referenceIntact: true
      },
      confirmed: [
        {
          linkId: 'link-1',
          hop: 1,
          direction: 'UPSTREAM',
          kind: 'TOOL_USE_TO_RESULT',
          basisRef: 'r1',
          ruleVersion: 'v1',
          from: {
            recordId: 'rec-model',
            revision: 1,
            blockId: 'B1',
            sourceKind: 'MODEL_CALL',
            sourceId: 'M1',
            dispatchOrdinal: 1,
            direction: 'OUTPUT',
            captureState: 'FULL',
            coverage: 'FULL',
            referenceIntact: true
          },
          to: {
            recordId: 'rec-tool',
            revision: 1,
            blockId: 'B9',
            sourceKind: 'TOOL_CALL',
            sourceId: 'T1',
            dispatchOrdinal: 1,
            direction: 'RESULT',
            captureState: 'PARTIAL',
            coverage: 'PARTIAL',
            referenceIntact: true
          }
        }
      ],
      candidate: [],
      gaps: []
    });
    vi.mocked(readerApi.recordMeta).mockResolvedValue({
      recordId: 'rec-tool',
      revision: 1,
      representation: 'RAW',
      format: 'json',
      captureState: 'PARTIAL',
      maskVersion: 'v1',
      storedBytes: '32000',
      blocksPage: { items: [], totalBlocks: 0 },
      gaps: ['OUTPUT_PARTIAL']
    });
    vi.mocked(readerApi.recordContent).mockImplementation(async (_runId, _recordId, params) => {
      if (params?.cursor === '42') {
        return {
          startByte: '42',
          endByte: '60',
          text: ',"status":"ok"}',
          nextCursor: null,
          coverage: 'PARTIAL',
          atStoredEnd: true
        };
      }
      return {
        startByte: '0',
        endByte: '41',
        text: '{"tool":"read_file","path":"shipping.js"',
        nextCursor: '42',
        coverage: 'PARTIAL',
        atStoredEnd: false
      };
    });

    renderReader('shipping-v1', '4');

    // 先选中 TOOL_EXECUTION（stack 1: outcome -> tool）
    fireEvent.click(screen.getByTestId('reader-action-item-act-tool-1'));
    await waitFor(() => expect(screen.getByTestId('trace-up-rec-tool')).toBeInTheDocument());

    // 触发上游因果溯源 B9 -> M1，点击跳转到 MODEL_CALL（stack 2: tool）
    fireEvent.click(screen.getByTestId('trace-up-rec-tool'));
    const relPanel = await screen.findByTestId('reader-relations-panel');
    expect(relPanel).toHaveTextContent('TOOL_USE_TO_RESULT');
    fireEvent.click(within(relPanel).getByRole('button', { name: /MODEL_CALL/ }));

    await waitFor(() =>
      expect(screen.getByTestId('reader-step-main')).toHaveTextContent('MODEL_CALL · SUCCEEDED')
    );

    // 两次 POP_BACK 精确逐层返回 tool -> outcome
    fireEvent.click(screen.getByTestId('reader-back-btn'));
    await waitFor(() =>
      expect(screen.getByTestId('reader-step-main')).toHaveTextContent('TOOL_EXECUTION · SUCCEEDED')
    );

    // 在 TOOL_EXECUTION 窄屏下打开检视抽屉，再打开分片弹窗：验证 PARTIAL 警告与续传分片及模式切换
    const inspectorDrawerBtn = screen.queryByTestId('open-mobile-inspector');
    if (inspectorDrawerBtn) {
      fireEvent.click(inspectorDrawerBtn);
    }
    const openRecordBtn = await screen.findByTestId('reader-open-record-btn');
    fireEvent.click(openRecordBtn);
    const modal = await screen.findByTestId('reader-record-modal');
    expect(within(modal).getAllByRole('alert')[0]).toHaveTextContent(/PARTIAL/);
    fireEvent.click(within(modal).getByTestId('payload-load-next-slice'));
    await waitFor(() =>
      expect(within(modal).getByTestId('payload-code-editor')).toBeInTheDocument()
    );
    fireEvent.click(within(modal).getByTestId('payload-mode-raw'));
    fireEvent.click(within(modal).getByTestId('reader-close-record-modal-btn'));
    await waitFor(() =>
      expect(screen.queryByTestId('reader-record-modal')).not.toBeInTheDocument()
    );
    if (inspectorDrawerBtn) {
      const closeDrawerBtn = screen.queryByTestId('reader-close-drawer-btn');
      if (closeDrawerBtn) {
        fireEvent.click(closeDrawerBtn);
      }
      await waitFor(() => expect(screen.queryByTestId('reader-inspector')).not.toBeInTheDocument());
    }

    // 再次返回到 OUTCOME
    fireEvent.click(screen.getByTestId('reader-back-btn'));
    await waitFor(() =>
      expect(screen.getByTestId('reader-step-main')).toHaveTextContent('OUTCOME · SUCCEEDED')
    );

    // 切到机制索引主从视图核对 OBSERVED / NOT_TRIGGERED / DISABLED
    fireEvent.click(screen.getByTestId('reader-tab-mechanisms'));
    const mechView = await screen.findByTestId('mechanism-index-master-detail');
    expect(within(mechView).getByTestId('mechanism-detail-panel')).toHaveTextContent(
      'ControlledAgentRuntime.execute'
    );
    fireEvent.click(within(mechView).getByTestId('mech-nav-prefix-cache'));
    expect(within(mechView).getByTestId('mechanism-detail-panel')).toHaveTextContent(
      /未触发|NOT_TRIGGERED/
    );
    fireEvent.click(within(mechView).getByTestId('mech-nav-workspace-guard'));
    expect(within(mechView).getByTestId('mechanism-detail-panel')).toHaveTextContent(
      /本任务已关闭|未启用|DISABLED/
    );
  });

  it('教学对照能力缺失时隐藏入口且绝不请求 2.2 接口', async () => {
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, actionId) =>
      makeActionDetail('activities-v1', actionId)
    );
    vi.mocked(readerApi.overview).mockResolvedValue(makeOverview('activities-v1', '4'));
    renderReader('activities-v1', '4');
    await waitFor(() => expect(screen.getByTestId('reader-step-main')).toBeInTheDocument());
    expect(screen.queryByTestId('teaching-launcher')).toBeNull();
    expect(screen.queryByTestId('teaching-open')).toBeNull();
    expect(readerApi.teachingPage).not.toHaveBeenCalled();
  });

  it('teachingContrastV1 声明后打开终点对照，缺失入口的能力门控不被旧教学替代', async () => {
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, actionId) =>
      makeActionDetail('activities-v1', actionId)
    );
    const overview = makeOverview('activities-v1', '4');
    overview.capabilities.teachingContrastV1 = true;
    vi.mocked(readerApi.overview).mockResolvedValue(overview);
    const emptyPage: TeachingPage = {
      schema: '2.2',
      state: 'EMPTY',
      focus: { kind: 'OUTCOME' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-4', lastRunSeq: '4', totalActions: 3 },
      ruleSetVersion: '2.2.0',
      others: [],
      notice: { key: 'teaching.notice.empty', slots: [] }
    };
    vi.mocked(readerApi.teachingPage).mockResolvedValue(emptyPage);
    renderReader('activities-v1', '4', true);
    const launcher = await screen.findByTestId('teaching-open');
    expect(launcher).toHaveTextContent('核对运行结果');
    fireEvent.click(launcher);
    expect(await screen.findByTestId('teaching-contrast-panel')).toBeInTheDocument();
    expect(await screen.findByText('当前还没有可核对的留存证据。')).toBeInTheDocument();
    await waitFor(() =>
      expect(readerApi.teachingPage).toHaveBeenCalledWith(
        'run-activities-v1',
        { focus: { kind: 'OUTCOME' }, mode: 'GUIDED' },
        expect.any(Object)
      )
    );
    expect(screen.queryByTestId('reader-step-main')).toBeNull();
    fireEvent.click(screen.getByTestId('teaching-close'));
    await waitFor(() => expect(screen.getByTestId('reader-step-main')).toBeInTheDocument());
    expect(screen.queryByTestId('teaching-contrast-panel')).toBeNull();
    expect(readerApi.teachingPage).toHaveBeenCalledTimes(1);
  });

  it('从教学卡的 E01 入口进入实验后，返回原阅读位置会重开同一写入动作的 S05 而不是旧终点', async () => {
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, actionId) =>
      makeActionDetail('shipping-v1', actionId)
    );
    const overview = makeOverview('shipping-v1', '4');
    overview.capabilities.teachingContrastV1 = true;
    vi.mocked(readerApi.overview).mockResolvedValue(overview);
    const cardPage: TeachingPage = {
      schema: '2.2',
      state: 'READY',
      focus: { kind: 'ACTION', actionId: 'act-tool-1' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-4', lastRunSeq: '4', totalActions: 3 },
      snapshotToken: 'opaque',
      ruleSetVersion: '2.2.0',
      primary: {
        cardId: 'card-s05',
        ruleKey: 'S05',
        title: { key: 'teaching.s05.title.casAllowed', slots: [] },
        anchorActionId: 'act-tool-1',
        ruleVersion: '1',
        materials: [],
        bases: [],
        relation: 'NOT_APPLICABLE',
        facts: [],
        limits: [],
        mechanismKeys: ['teaching.mechanism.s05'],
        occurrenceIds: [],
        experiment: 'E01'
      },
      others: []
    };
    vi.mocked(readerApi.teachingPage).mockResolvedValue(cardPage);
    renderReader('shipping-v1', '4', true);

    fireEvent.click(await screen.findByTestId('reader-action-item-act-tool-1'));
    fireEvent.click(await screen.findByTestId('teaching-open'));
    fireEvent.click(await screen.findByTestId('teaching-experiment-link'));
    expect(await screen.findByTestId('exp-back-to-step')).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-contrast-panel')).toBeNull();

    fireEvent.click(screen.getByTestId('exp-back-to-step'));
    expect(await screen.findByTestId('teaching-contrast-panel')).toBeInTheDocument();
    await waitFor(() => {
      const lastCall = vi.mocked(readerApi.teachingPage).mock.calls.at(-1);
      expect(lastCall?.[1]).toEqual({
        focus: { kind: 'ACTION', actionId: 'act-tool-1' },
        mode: 'GUIDED'
      });
    });
  });
});
