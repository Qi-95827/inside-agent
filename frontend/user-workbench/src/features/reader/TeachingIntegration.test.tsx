import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';
import { useAuth } from '../auth/AuthGate';
import ReaderPageShell from './ReaderPageShell';
import TeachingContrastPanel from './TeachingContrastPanel';
import {
  readerApi,
  type ReaderActionDetail,
  type ReaderOverview,
  type TeachingFeedback,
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
    search: vi.fn(),
    compare: vi.fn(),
    experiment: vi.fn(),
    teachingPage: vi.fn(),
    teachingCard: vi.fn(),
    teachingEvaluate: vi.fn()
  }
}));

function makeOverviewWithS02AndWrite(): ReaderOverview {
  return {
    runId: 'run-int-1',
    goal: '核对 E02 与语义表格',
    phase: 'COMPLETED',
    workspaceScope: {
      workspaceId: 'ws-1',
      fileScopes: ['shipping.js'],
      writeEnabled: true
    },
    lastRunSeq: '10',
    evidenceVersion: 'v-10',
    branches: [],
    pending: [],
    capabilities: {
      hasStructuredEvidence: true,
      contentChunked: true,
      relationsSupported: true,
      teachingContrastV1: true,
      planStages: [
        {
          nodeId: 'n-impl',
          sequence: 1,
          key: 'impl',
          label: '实施节点',
          phase: 'RUN',
          role: 'IMPLEMENTER',
          status: 'SUCCEEDED',
          workspaceRead: true,
          workspaceWrite: true
        }
      ]
    },
    actionsPage: {
      items: [
        {
          actionId: 'act-agent-assemble',
          revision: 1,
          scope: { nodeId: 'n-impl', agentId: 'agent-analyst-1', branchId: 'main' },
          kind: 'NODE',
          titleKey: 'reader.action.node',
          args: {
            label: '只读分析节点',
            assembledTools: ['read_file', 'search_code']
          },
          state: 'SUCCEEDED',
          gapCodes: []
        },
        {
          actionId: 'act-write-1',
          revision: 1,
          scope: { nodeId: 'n-impl', agentId: 'agent-writer-1', branchId: 'main' },
          kind: 'TOOL_EXECUTION',
          titleKey: 'reader.action.tool_execution',
          args: { toolCallId: 'TW1', toolName: 'write_file', effect: 'WRITE' },
          state: 'SUCCEEDED',
          gapCodes: []
        }
      ],
      snapshot: { evidenceVersion: 'v-10', lastRunSeq: '10', totalActions: 2 }
    }
  };
}

function makeDetail(actionId: string): ReaderActionDetail {
  return {
    summary: makeOverviewWithS02AndWrite().actionsPage.items.find(a => a.actionId === actionId)!,
    refs: [],
    modules: [],
    edges: [],
    changes: [],
    opportunities: [],
    records: [
      {
        recordId: 'rec-tbl-1',
        revision: 1,
        sourceKind: 'TOOL_CALL',
        sourceId: 'T1',
        dispatchOrdinal: 1,
        direction: 'RESULT',
        representation: 'RECONSTRUCTED',
        format: 'json',
        captureState: 'COMPLETE',
        maskVersion: 'v1',
        storedBytes: '4096',
        blocks: []
      }
    ],
    impacts: [],
    gaps: []
  };
}

describe('InsideAgent 2.2 里程碑一真实渲染集成测试（不 Mock 内部封装组件）', () => {
  const writeTextMock = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    (useAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      user: { id: 'u1', username: 'alice' }
    });
    vi.mocked(readerApi.mechanisms).mockResolvedValue({
      runId: 'run-int-1',
      evidenceVersion: 'v-10',
      items: []
    });
    vi.mocked(readerApi.overview).mockResolvedValue(makeOverviewWithS02AndWrite());
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, id) => makeDetail(id));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock }
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('从 S02 卡片点击 E02 后真实选中 E02 并锚定对应执行者动作，返回后恢复同一动作的对照卡', async () => {
    const s02Page: TeachingPage = {
      schema: '2.2',
      state: 'READY',
      focus: { kind: 'ACTION', actionId: 'act-agent-assemble' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-10', lastRunSeq: '10', totalActions: 2 },
      snapshotToken: 'tok-s02',
      ruleSetVersion: '2.2.0',
      primary: {
        cardId: 'card-s02',
        ruleKey: 'S02',
        ruleVersion: '1',
        anchorActionId: 'act-agent-assemble',
        title: { key: 'teaching.s02.title.assembledNoCut', slots: [] },
        materials: [],
        bases: [],
        relation: 'NOT_APPLICABLE',
        facts: [
          {
            key: 'teaching.s02.fact.roleProfile',
            slots: [{ name: 'role', kind: 'TEXT', value: 'ANALYST', basisIds: [] }]
          },
          {
            key: 'teaching.s02.fact.effectiveTools',
            slots: [{ name: 'tools', kind: 'TEXT', value: 'read_file, search_code', basisIds: [] }]
          }
        ],
        limits: [],
        mechanismKeys: ['teaching.mechanism.s02'],
        occurrenceIds: [],
        experiment: 'E02'
      },
      others: []
    };
    vi.mocked(readerApi.teachingPage).mockResolvedValue(s02Page);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-int-1"
            initialOverview={makeOverviewWithS02AndWrite()}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    // 切到非写工具动作 act-agent-assemble，打开对照面板并点击 E02
    fireEvent.click(await screen.findByTestId('reader-action-item-act-agent-assemble'));
    fireEvent.click(await screen.findByTestId('teaching-open'));
    const expBtn = await screen.findByTestId('teaching-experiment-link');
    fireEvent.click(expBtn);

    // 验证 ExperimentLabView 默认锁定 E02 和原执行者动作 act-agent-assemble（而不是写工具动作 act-write-1）
    const e02Tab = await screen.findByTestId('exp-select-e02');
    expect(e02Tab).toHaveAttribute('aria-pressed', 'true');
    const select = screen.getByTestId('exp-target-action-select') as HTMLInputElement;
    expect(select.value).toBe('act-agent-assemble');
    expect(screen.getByTestId('exp-e02-scope-notice').textContent).toContain('agent-analyst-1');

    // 返回后恢复同一动作的对照卡
    fireEvent.click(screen.getByTestId('exp-back-to-step'));
    expect(await screen.findByTestId('teaching-contrast-panel')).toBeInTheDocument();
    await waitFor(() => {
      const lastCall = vi.mocked(readerApi.teachingPage).mock.calls.at(-1);
      expect(lastCall?.[1]).toEqual({
        focus: { kind: 'ACTION', actionId: 'act-agent-assemble' },
        mode: 'GUIDED'
      });
    });
  });

  it('TABLE 语义预览区分四态值并截断 3 行，打开 PayloadReaderModal 支持 50 行分页、双复制与关闭精确还焦', async () => {
    const tableRows = Array.from({ length: 55 }, (_, i) => {
      if (i === 0) return { name: '晨读', active: true, note: 'ok', extra: 'v1' };
      if (i === 1) return { name: '夜跑', active: false, note: '', extra: null };
      if (i === 2) return { name: '观星', active: true };
      return { name: `活动${i + 1}`, active: i % 2 === 0, note: 'n', extra: 'e' };
    });
    const rawTableJson = JSON.stringify(tableRows);

    const tablePage: TeachingPage = {
      schema: '2.2',
      state: 'READY',
      focus: { kind: 'OUTCOME' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-10', lastRunSeq: '10', totalActions: 2 },
      snapshotToken: 'tok-tbl',
      ruleSetVersion: '2.2.0',
      primary: {
        cardId: 'card-tbl',
        ruleKey: 'S03',
        ruleVersion: '1',
        anchorActionId: 'act-write-1',
        title: { key: 'teaching.s03.title', slots: [] },
        materials: [
          {
            id: 'mat-table-1',
            role: 'TOOL',
            caption: { key: 'teaching.material.raw.tool', slots: [] },
            preview: {
              key: 'teaching.preview.excerpt',
              slots: [{ name: 'text', kind: 'TEXT', value: rawTableJson, basisIds: ['b-tbl'] }]
            },
            basisIds: ['b-tbl'],
            openAs: 'TABLE'
          }
        ],
        bases: [
          {
            id: 'b-tbl',
            actionId: 'act-write-1',
            actionRevision: 1,
            scope: { branchId: 'main' },
            kind: 'BLOCK',
            anchor: {
              ref: 'rec-tbl-1@1',
              recordId: 'rec-tbl-1',
              revision: 1,
              direction: 'RESULT',
              coverage: 'COMPLETE',
              referenceIntact: true
            },
            precision: 'PARENT',
            coverage: 'COMPLETE'
          }
        ],
        relation: 'UNBOUND',
        facts: [],
        limits: [],
        mechanismKeys: [],
        occurrenceIds: []
      },
      others: []
    };

    vi.mocked(readerApi.teachingPage).mockResolvedValue(tablePage);
    vi.mocked(readerApi.recordMeta).mockResolvedValue({
      recordId: 'rec-tbl-1',
      revision: 1,
      representation: 'RECONSTRUCTED',
      format: 'json',
      captureState: 'COMPLETE',
      maskVersion: 'v1',
      storedBytes: String(rawTableJson.length),
      blocksPage: { items: [], totalBlocks: 0 },
      gaps: []
    });
    vi.mocked(readerApi.recordContent).mockResolvedValue({
      startByte: '0',
      endByte: String(rawTableJson.length),
      text: rawTableJson,
      nextCursor: null,
      coverage: 'COMPLETE',
      atStoredEnd: true
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-int-1"
            initialOverview={makeOverviewWithS02AndWrite()}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByTestId('teaching-open'));
    const preview = await screen.findByTestId('teaching-material-preview');
    expect(preview.textContent).toContain('解析预览（非原始留存）');
    expect(preview.textContent).toContain('首屏显示前 3 行（共 55 行）');
    expect(preview.textContent).toContain('false');
    expect(preview.textContent).toContain('""');
    expect(preview.textContent).toContain('null');
    expect(preview.textContent).toContain('MISSING');
    expect(within(preview).getAllByRole('row')).toHaveLength(4); // 表头 1 + 前 3 行

    // 打开 L3 弹窗，自动进入 table 视图并验证 50 行分页
    const openBtn = screen.getByTestId('teaching-open-material');
    fireEvent.click(openBtn);
    const modal = await screen.findByTestId('reader-record-modal');
    const tableView = await within(modal).findByTestId('payload-table-view');
    expect(tableView.textContent).toContain('解析表格视图 · 非原始留存');
    expect(within(tableView).getAllByTestId('payload-table-row')).toHaveLength(50);

    fireEvent.click(within(tableView).getByTestId('payload-table-next'));
    expect(within(tableView).getAllByTestId('payload-table-row')).toHaveLength(5);

    // 验证双复制按钮分别复制解析内容与原始留存片段
    fireEvent.click(within(modal).getByTestId('payload-copy-raw'));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith(rawTableJson));
    expect(within(modal).getByTestId('payload-copy-status')).toHaveTextContent('已复制留存片段');

    writeTextMock.mockClear();
    fireEvent.click(within(modal).getByTestId('payload-copy-parsed'));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledTimes(1));
    expect(writeTextMock.mock.calls[0][0]).toContain('\n'); // 格式化解析后的 JSON 文本
    expect(within(modal).getByTestId('payload-copy-status')).toHaveTextContent('已复制解析内容');

    // 关闭弹窗后焦点回到原触发按钮
    fireEvent.click(within(modal).getByTestId('reader-close-record-modal-btn'));
    await waitFor(() =>
      expect(screen.queryByTestId('reader-record-modal')).not.toBeInTheDocument()
    );
    await waitFor(() => expect(document.activeElement).toBe(openBtn));
  });

  it('teachingEvaluate 在途时发生卸载或重新核对（ABA），AbortSignal 被触发且迟到响应被丢弃', async () => {
    let capturedSignal: AbortSignal | undefined;
    let resolveLate!: (value: TeachingFeedback) => void;
    const latePromise = new Promise<TeachingFeedback>(resolve => {
      resolveLate = resolve;
    });

    const page: TeachingPage = {
      schema: '2.2',
      state: 'READY',
      focus: { kind: 'OUTCOME' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-10', lastRunSeq: '10', totalActions: 2 },
      snapshotToken: 'tok-race',
      ruleSetVersion: '2.2.0',
      primary: {
        cardId: 'card-race',
        ruleKey: 'B01',
        ruleVersion: '1',
        anchorActionId: 'act-write-1',
        title: { key: 'teaching.b01.title', slots: [] },
        materials: [],
        bases: [],
        relation: 'NOT_APPLICABLE',
        facts: [],
        limits: [],
        mechanismKeys: [],
        occurrenceIds: [],
        prompt: {
          id: 'q-race',
          intent: 'BOUNDARY',
          question: { key: 'teaching.b01.question', slots: [] },
          choices: [
            { id: 'c1', label: { key: 'teaching.choice.option.1', slots: [] }, materialIds: [] }
          ]
        }
      },
      others: []
    };

    vi.mocked(readerApi.teachingPage).mockResolvedValue(page);
    vi.mocked(readerApi.teachingEvaluate).mockImplementation((_runId, _payload, options) => {
      capturedSignal = options?.signal;
      return latePromise;
    });

    function RaceHarness() {
      const [assisted, setAssisted] = useState<Set<string>>(() => new Set());
      return (
        <I18nProvider initialLocale="zh-CN">
          <TeachingContrastPanel
            runId="run-int-1"
            identity="u1"
            accountEpoch={1}
            initialFocus={{ kind: 'OUTCOME' }}
            selectedAction={null}
            activeBranch="main"
            assistedKeys={assisted}
            onAssisted={key => setAssisted(prev => new Set(prev).add(key))}
            onClose={vi.fn()}
            onOpenMaterial={vi.fn()}
            onOpenAction={vi.fn()}
            onReauthorize={vi.fn()}
          />
        </I18nProvider>
      );
    }

    const { unmount } = render(<RaceHarness />);
    fireEvent.click(await screen.findByTestId('teaching-choice'));
    fireEvent.click(screen.getByTestId('teaching-submit'));

    await waitFor(() => expect(readerApi.teachingEvaluate).toHaveBeenCalledTimes(1));
    expect(capturedSignal?.aborted).toBe(false);

    // 卸载组件模拟切走/退出
    unmount();
    expect(capturedSignal?.aborted).toBe(true);

    // 迟到响应在卸载后 resolve，不应抛出警告或重新渲染状态
    resolveLate({
      cardId: 'card-race',
      promptId: 'q-race',
      verdict: 'CORRECT',
      explanation: [],
      highlightBasisIds: [],
      next: 'RETURN'
    });
    await Promise.resolve();
    expect(screen.queryByTestId('teaching-feedback')).toBeNull();
  });

  it('teachingEvaluate 在途时禁用焦点与模式切换，账号 ABA 切换后旧提交被 abort 且迟到结果被丢弃', async () => {
    let capturedSignal: AbortSignal | undefined;
    let resolveLate!: (value: TeachingFeedback) => void;
    const latePromise = new Promise<TeachingFeedback>(resolve => {
      resolveLate = resolve;
    });

    const page: TeachingPage = {
      schema: '2.2',
      state: 'READY',
      focus: { kind: 'OUTCOME' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-10', lastRunSeq: '10', totalActions: 2 },
      snapshotToken: 'tok-aba',
      ruleSetVersion: '2.2.0',
      primary: {
        cardId: 'card-aba',
        ruleKey: 'B01',
        ruleVersion: '1',
        anchorActionId: 'act-write-1',
        title: { key: 'teaching.b01.title', slots: [] },
        materials: [],
        bases: [],
        relation: 'NOT_APPLICABLE',
        facts: [],
        limits: [],
        mechanismKeys: [],
        occurrenceIds: [],
        prompt: {
          id: 'q-aba',
          intent: 'BOUNDARY',
          question: { key: 'teaching.b01.question', slots: [] },
          choices: [
            { id: 'c1', label: { key: 'teaching.choice.option.1', slots: [] }, materialIds: [] }
          ]
        }
      },
      others: []
    };

    vi.mocked(readerApi.teachingPage).mockResolvedValue(page);
    vi.mocked(readerApi.teachingEvaluate).mockImplementation((_runId, _payload, options) => {
      capturedSignal = options?.signal;
      return latePromise;
    });

    function AbaHarness({ epoch }: { epoch: number }) {
      const [assisted, setAssisted] = useState<Set<string>>(() => new Set());
      return (
        <I18nProvider initialLocale="zh-CN">
          <TeachingContrastPanel
            runId="run-int-1"
            identity="u1"
            accountEpoch={epoch}
            initialFocus={{ kind: 'OUTCOME' }}
            selectedAction={null}
            activeBranch="main"
            assistedKeys={assisted}
            onAssisted={key => setAssisted(prev => new Set(prev).add(key))}
            onClose={vi.fn()}
            onOpenMaterial={vi.fn()}
            onOpenAction={vi.fn()}
            onReauthorize={vi.fn()}
          />
        </I18nProvider>
      );
    }

    const { rerender } = render(<AbaHarness epoch={1} />);
    fireEvent.click(await screen.findByTestId('teaching-choice'));
    fireEvent.click(screen.getByTestId('teaching-submit'));

    await waitFor(() => expect(readerApi.teachingEvaluate).toHaveBeenCalledTimes(1));
    expect(capturedSignal?.aborted).toBe(false);
    expect(screen.getByRole('button', { name: '当前分支' })).toBeDisabled();
    expect(screen.getByTestId('teaching-tighten-mode')).toBeDisabled();

    // ABA：accountEpoch 从 1 -> 2 -> 1，模拟切走后切回同一身份
    rerender(<AbaHarness epoch={2} />);
    expect(capturedSignal?.aborted).toBe(true);
    rerender(<AbaHarness epoch={1} />);
    await screen.findByTestId('teaching-choice');

    // 旧提交迟到 resolve，不得污染新周期的面板状态
    resolveLate({
      cardId: 'card-aba',
      promptId: 'q-aba',
      verdict: 'CORRECT',
      explanation: [],
      highlightBasisIds: [],
      next: 'RETURN'
    });
    await Promise.resolve();
    await waitFor(() => expect(screen.queryByTestId('teaching-feedback')).toBeNull());
  });

  it('openAs=CODE 的标量对象数组自动触发语义表格预览并携带 preferredViewMode=table；复制未决关闭后零迟到状态与定时器泄漏', async () => {
    const activitiesJson = JSON.stringify([
      { name: '晨读', enabled: true },
      { name: '夜跑', enabled: false },
      { name: '观星', enabled: true }
    ]);

    const codeJsonPage: TeachingPage = {
      schema: '2.2',
      state: 'READY',
      focus: { kind: 'OUTCOME' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-10', lastRunSeq: '10', totalActions: 2 },
      snapshotToken: 'tok-code-json',
      ruleSetVersion: '2.2.0',
      primary: {
        cardId: 'card-code-json',
        ruleKey: 'S03',
        ruleVersion: '1',
        anchorActionId: 'act-write-1',
        title: { key: 'teaching.s03.title', slots: [] },
        materials: [
          {
            id: 'mat-code-json',
            role: 'TOOL',
            caption: { key: 'teaching.material.raw.tool', slots: [] },
            preview: {
              key: 'teaching.preview.excerpt',
              slots: [{ name: 'text', kind: 'TEXT', value: activitiesJson, basisIds: ['b-c'] }]
            },
            basisIds: ['b-c'],
            openAs: 'CODE'
          }
        ],
        bases: [
          {
            id: 'b-c',
            actionId: 'act-write-1',
            actionRevision: 1,
            scope: { branchId: 'main' },
            kind: 'BLOCK',
            anchor: {
              ref: 'rec-tbl-1@1',
              recordId: 'rec-tbl-1',
              revision: 1,
              direction: 'RESULT',
              coverage: 'COMPLETE',
              referenceIntact: true
            },
            precision: 'PARENT',
            coverage: 'COMPLETE'
          }
        ],
        relation: 'UNBOUND',
        facts: [],
        limits: [],
        mechanismKeys: [],
        occurrenceIds: []
      },
      others: []
    };

    vi.mocked(readerApi.teachingPage).mockResolvedValue(codeJsonPage);
    vi.mocked(readerApi.recordMeta).mockResolvedValue({
      recordId: 'rec-tbl-1',
      revision: 1,
      representation: 'RECONSTRUCTED',
      format: 'json',
      captureState: 'COMPLETE',
      maskVersion: 'v1',
      storedBytes: String(activitiesJson.length),
      blocksPage: { items: [], totalBlocks: 0 },
      gaps: []
    });
    vi.mocked(readerApi.recordContent).mockResolvedValue({
      startByte: '0',
      endByte: String(activitiesJson.length),
      text: activitiesJson,
      nextCursor: null,
      coverage: 'COMPLETE',
      atStoredEnd: true
    });

    let resolveCopy!: () => void;
    writeTextMock.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveCopy = resolve;
        })
    );

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-int-1"
            initialOverview={makeOverviewWithS02AndWrite()}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByTestId('teaching-open'));
    const preview = await screen.findByTestId('teaching-material-preview');
    expect(preview.textContent).toContain('解析预览（非原始留存）');
    expect(preview.textContent).toContain('晨读');
    expect(preview.textContent).toContain('false');
    expect(within(preview).getAllByRole('row')).toHaveLength(4);

    // 点击打开 L3 自动带 preferredViewMode='table'
    fireEvent.click(screen.getByTestId('teaching-open-material'));
    const modal = await screen.findByTestId('reader-record-modal');
    expect(await within(modal).findByTestId('payload-table-view')).toBeInTheDocument();

    // 复制未决时关闭弹窗，再 resolve 复制 Promise，验证不触发新定时器或状态污染
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const callsBeforeClose = setTimeoutSpy.mock.calls.length;
    fireEvent.click(within(modal).getByTestId('payload-copy-raw'));
    fireEvent.click(within(modal).getByTestId('reader-close-record-modal-btn'));
    await waitFor(() =>
      expect(screen.queryByTestId('reader-record-modal')).not.toBeInTheDocument()
    );

    const callsAfterClose = setTimeoutSpy.mock.calls.length;
    resolveCopy();
    await Promise.resolve();
    await Promise.resolve();
    expect(setTimeoutSpy.mock.calls.length).toBe(callsAfterClose);
    expect(callsAfterClose).toBeGreaterThanOrEqual(callsBeforeClose);
    expect(screen.queryByTestId('payload-copy-status')).toBeNull();
  });
});
