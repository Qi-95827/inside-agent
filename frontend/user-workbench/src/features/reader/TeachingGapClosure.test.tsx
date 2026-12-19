import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ThemeModeProvider } from '../../theme/ThemeModeProvider';
import { PageChromeProvider } from '../../layout/pageChrome';
import TopBar from '../../layout/TopBar';
import { useAuth } from '../auth/AuthGate';
import { tasksApi } from '../../api/tasks';
import { inboxApi } from '../../api/inbox';
import zhCN from '../../i18n/locales/zh-CN.json';
import enUS from '../../i18n/locales/en-US.json';
import {
  readerApi,
  type ReaderActionDetail,
  type ReaderOverview,
  type TeachingPage
} from '../../api/reader';
import ReaderPageShell from './ReaderPageShell';
import { TeachingCardSection } from './teaching/TeachingCardSection';
import { WriteInlineDiffSection } from './teaching/WriteInlineDiffSection';

vi.mock('../auth/AuthGate', () => ({ useAuth: vi.fn() }));
vi.mock('../../hooks/useDocumentVisible', () => ({ default: () => true }));

vi.mock('../../api/reader', () => ({
  readerApi: {
    overview: vi.fn(),
    actions: vi.fn(),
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

function makeOverview(runId = 'run-gap-1'): ReaderOverview {
  return {
    runId,
    goal: '全面差距闭环验证',
    phase: 'COMPLETED',
    workspaceScope: { workspaceId: 'ws-1', fileScopes: ['shipping.js'], writeEnabled: true },
    lastRunSeq: '6',
    evidenceVersion: 'v-6',
    branches: ['main'],
    pending: [],
    capabilities: {
      hasStructuredEvidence: true,
      contentChunked: true,
      relationsSupported: true,
      teachingContrastV1: true,
      planStages: []
    },
    actionsPage: {
      items: [
        {
          actionId: 'act-1',
          revision: 1,
          scope: { nodeId: 'n1', branchId: 'main' },
          kind: 'MODEL_CALL',
          titleKey: 'reader.action.model_call',
          args: { modelCallId: 'M1', dispatchOrdinal: 1 },
          state: 'SUCCEEDED',
          gapCodes: []
        },
        {
          actionId: 'act-2',
          revision: 1,
          scope: { nodeId: 'n1', branchId: 'main' },
          kind: 'TOOL_EXECUTION',
          titleKey: 'reader.action.tool_execution',
          args: { toolCallId: 'T1', toolName: 'write_file', effect: 'WRITE' },
          state: 'SUCCEEDED',
          gapCodes: []
        },
        {
          actionId: 'act-3',
          revision: 1,
          scope: { nodeId: 'n1', branchId: 'main' },
          kind: 'MODEL_CALL',
          titleKey: 'reader.action.model_call',
          args: { modelCallId: 'M2', dispatchOrdinal: 2 },
          state: 'SUCCEEDED',
          gapCodes: []
        }
      ],
      snapshot: { evidenceVersion: 'v-6', lastRunSeq: '6', totalActions: 3 }
    }
  };
}

function makeDetail(actionId: string): ReaderActionDetail {
  const overview = makeOverview();
  const summary = overview.actionsPage.items.find(a => a.actionId === actionId)!;
  return {
    summary,
    refs: [],
    modules: [],
    edges: [],
    changes: [],
    opportunities: [],
    records: [
      {
        recordId: `rec-${actionId}`,
        revision: 1,
        sourceKind: summary.kind === 'MODEL_CALL' ? 'MODEL_CALL' : 'TOOL_CALL',
        sourceId: summary.kind === 'MODEL_CALL' ? 'M1' : 'T1',
        dispatchOrdinal: 1,
        direction: 'RESULT',
        representation: 'RECONSTRUCTED',
        format: 'json',
        captureState: 'COMPLETE',
        maskVersion: 'v1',
        storedBytes: '128',
        blocks: []
      }
    ],
    impacts: [],
    gaps: []
  };
}

describe('InsideAgent 2.2 全面差距闭环集成测试', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.clearAllMocks();
    (useAuth as ReturnType<typeof vi.fn>).mockReturnValue({
      user: { id: 'u1', username: 'alice', role: 'USER', displayName: 'Alice' },
      logout: vi.fn(),
      loggingOut: false
    });
    vi.mocked(readerApi.mechanisms).mockResolvedValue({
      runId: 'run-gap-1',
      evidenceVersion: 'v-6',
      items: []
    });
    vi.mocked(readerApi.overview).mockImplementation(async runId => makeOverview(runId));
    vi.mocked(readerApi.actionDetail).mockImplementation(async (_runId, id) => makeDetail(id));
    vi.spyOn(tasksApi, 'list').mockResolvedValue([]);
    vi.spyOn(inboxApi, 'get').mockResolvedValue({
      schemaVersion: 1,
      totalCount: 0,
      countsByType: { TOOL_APPROVAL: 0, SUPPLEMENT: 0, GIT_DELIVERY: 0 },
      limit: 20,
      offset: 0,
      hasMore: false,
      items: []
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('TeachingContrastPanel 切换卡片实时同步更新 ReaderInspectorPane 的教学对照同步检视', async () => {
    const page: TeachingPage = {
      schema: '2.2',
      state: 'READY',
      focus: { kind: 'OUTCOME' },
      mode: 'GUIDED',
      watermark: { evidenceVersion: 'v-6', lastRunSeq: '6', totalActions: 3 },
      snapshotToken: 'tok-sync',
      ruleSetVersion: '2.2.0',
      primary: {
        cardId: 'card-p1',
        ruleKey: 'S03',
        ruleVersion: '1',
        anchorActionId: 'act-2',
        title: { key: 'teaching.s03.title', slots: [] },
        materials: [],
        bases: [
          {
            id: 'b1',
            actionId: 'act-2',
            actionRevision: 1,
            scope: { branchId: 'main' },
            kind: 'ACTION',
            precision: 'ACTION',
            coverage: 'COMPLETE'
          }
        ],
        relation: 'UNBOUND',
        facts: [],
        limits: [{ key: 'teaching.s03.limit.noTransfer', slots: [] }],
        mechanismKeys: ['teaching.mechanism.s03'],
        occurrenceIds: [],
        principleKey: 'teaching.s03.principle'
      },
      others: [
        {
          cardId: 'card-p2',
          ruleKey: 'S05',
          title: { key: 'teaching.s05.title.casAllowed', slots: [] },
          anchorActionId: 'act-2'
        }
      ]
    };

    vi.mocked(readerApi.teachingPage).mockResolvedValue(page);
    vi.mocked(readerApi.teachingCard).mockResolvedValue({
      cardId: 'card-p2',
      ruleKey: 'S05',
      ruleVersion: '1',
      anchorActionId: 'act-2',
      title: { key: 'teaching.s05.title.casAllowed', slots: [] },
      materials: [],
      bases: [],
      relation: 'EXACT',
      facts: [],
      limits: [],
      mechanismKeys: ['teaching.mechanism.s05'],
      occurrenceIds: [],
      principleKey: 'teaching.s05.principle'
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-gap-1"
            initialOverview={makeOverview('run-gap-1')}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByTestId('teaching-open'));
    await screen.findByTestId('teaching-contrast-panel');

    // 打开检视栏（jsdom 中 matchMedia 未达 1280px 时在抽屉内）
    const openInspectorBtn = screen.queryByTestId('open-mobile-inspector');
    if (openInspectorBtn) {
      fireEvent.click(openInspectorBtn);
    }

    const syncCard = await screen.findByTestId('inspector-teaching-sync');
    expect(syncCard).toHaveTextContent('S03');
    expect(syncCard).toHaveTextContent('依据覆盖 1 条');

    // 关闭抽屉（若存在）后切卡，再确认同步更新为 S05
    const closeDrawerBtn = screen.queryByTestId('reader-close-drawer-btn');
    if (closeDrawerBtn) fireEvent.click(closeDrawerBtn);
    fireEvent.click(await screen.findByTestId('teaching-other-card'));
    await waitFor(() =>
      expect(screen.getByTestId('teaching-card')).toHaveAttribute('data-card-id', 'card-p2')
    );
    const openInspectorBtn2 = screen.queryByTestId('open-mobile-inspector');
    if (openInspectorBtn2) fireEvent.click(openInspectorBtn2);
    const syncCard2 = await screen.findByTestId('inspector-teaching-sync');
    expect(syncCard2).toHaveTextContent('S05');
    expect(syncCard2).toHaveTextContent('依据覆盖 0 条');
  });

  it('WriteInlineDiffSection 默认折叠零请求，展开渲染真实 +/- 行差异，支持摘要诚实降级与切卡 abort 防竞态', async () => {
    vi.mocked(readerApi.recordContent)
      .mockResolvedValueOnce({
        startByte: '0',
        endByte: '40',
        text: JSON.stringify({ data: { content: 'line A\nold line\nline C' } }),
        nextCursor: null,
        coverage: 'COMPLETE',
        atStoredEnd: true
      })
      .mockResolvedValueOnce({
        startByte: '0',
        endByte: '40',
        text: JSON.stringify({ data: { content: 'line A\nnew line\nline C' } }),
        nextCursor: null,
        coverage: 'COMPLETE',
        atStoredEnd: true
      });

    const { rerender } = render(
      <I18nProvider initialLocale="zh-CN">
        <WriteInlineDiffSection
          runId="run-gap-1"
          cardKey="card-w1"
          beforeRef={{ recordId: 'r-before', revision: 1 }}
          afterRef={{ recordId: 'r-after', revision: 1 }}
        />
      </I18nProvider>
    );

    // 默认折叠绝不提前拉取正文
    expect(readerApi.recordContent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('write-inline-diff-toggle'));
    const body = await screen.findByTestId('write-inline-diff-body');
    expect(body).toHaveTextContent('行级变更：+1 / -1');
    expect(screen.getByTestId('write-inline-diff-removed')).toHaveTextContent('old line');
    expect(screen.getByTestId('write-inline-diff-added')).toHaveTextContent('new line');

    // 仅含摘要/哈希元字段时诚实降级
    vi.mocked(readerApi.recordContent)
      .mockResolvedValueOnce({
        startByte: '0',
        endByte: '20',
        text: JSON.stringify({ sha256: 'abc', bytes: 12 }),
        nextCursor: null,
        coverage: 'PARTIAL',
        atStoredEnd: true
      })
      .mockResolvedValueOnce({
        startByte: '0',
        endByte: '20',
        text: JSON.stringify({ sha256: 'def', bytes: 12 }),
        nextCursor: null,
        coverage: 'PARTIAL',
        atStoredEnd: true
      });
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <WriteInlineDiffSection
          runId="run-gap-1"
          cardKey="card-w2"
          beforeRef={{ recordId: 'r-b2', revision: 1 }}
          afterRef={{ recordId: 'r-a2', revision: 1 }}
        />
      </I18nProvider>
    );
    fireEvent.click(screen.getByTestId('write-inline-diff-toggle'));
    expect(await screen.findByTestId('write-inline-diff-unavailable')).toHaveTextContent(
      '当前仅留存摘要，无法展示逐行全文差异'
    );

    // 快速切卡触发 abort 与 epoch 丢弃迟到回调
    const capturedSignals: AbortSignal[] = [];
    let resolveLate!: (v: Awaited<ReturnType<typeof readerApi.recordContent>>) => void;
    vi.mocked(readerApi.recordContent).mockImplementation((_r, _id, _p, opts) => {
      if (opts?.signal) capturedSignals.push(opts.signal);
      return new Promise(resolve => {
        resolveLate = resolve;
      });
    });
    rerender(
      <I18nProvider initialLocale="zh-CN">
        <WriteInlineDiffSection
          runId="run-gap-1"
          cardKey="card-w3"
          beforeRef={{ recordId: 'r-b3', revision: 1 }}
          afterRef={{ recordId: 'r-a3', revision: 1 }}
        />
      </I18nProvider>
    );
    fireEvent.click(screen.getByTestId('write-inline-diff-toggle'));
    await waitFor(() => expect(capturedSignals.length).toBeGreaterThanOrEqual(2));
    expect(capturedSignals[0].aborted).toBe(false);

    rerender(
      <I18nProvider initialLocale="zh-CN">
        <WriteInlineDiffSection
          runId="run-gap-1"
          cardKey="card-w4"
          beforeRef={{ recordId: 'r-b4', revision: 1 }}
          afterRef={{ recordId: 'r-a4', revision: 1 }}
        />
      </I18nProvider>
    );
    expect(capturedSignals[0].aborted).toBe(true);
    resolveLate({
      startByte: '0',
      endByte: '10',
      text: 'late data',
      nextCursor: null,
      coverage: 'COMPLETE',
      atStoredEnd: true
    });
    await Promise.resolve();
    expect(screen.queryByTestId('write-inline-diff-body')).toBeNull();
  });

  it('跟着这份结果查询上下游验证边、高亮 ActionRail、空边诚实提示及切 runId 清空', async () => {
    vi.mocked(readerApi.relations)
      .mockResolvedValueOnce({
        anchor: {
          recordId: 'rec-act-2',
          revision: 1,
          sourceKind: 'TOOL_CALL',
          sourceId: 'T1',
          dispatchOrdinal: 1,
          direction: 'RESULT',
          captureState: 'COMPLETE',
          coverage: 'COMPLETE',
          referenceIntact: true
        },
        confirmed: [
          {
            linkId: 'l-up',
            hop: 1,
            direction: 'UPSTREAM',
            kind: 'TOOL_USE_TO_RESULT',
            basisRef: 'r1',
            ruleVersion: 'v1',
            from: {
              recordId: 'rec-act-1',
              revision: 1,
              sourceKind: 'MODEL_CALL',
              sourceId: 'M1',
              dispatchOrdinal: 1,
              direction: 'OUTPUT',
              captureState: 'COMPLETE',
              coverage: 'COMPLETE',
              referenceIntact: true
            },
            to: {
              recordId: 'rec-act-2',
              revision: 1,
              sourceKind: 'TOOL_CALL',
              sourceId: 'T1',
              dispatchOrdinal: 1,
              direction: 'RESULT',
              captureState: 'COMPLETE',
              coverage: 'COMPLETE',
              referenceIntact: true
            }
          }
        ],
        candidate: [],
        gaps: []
      })
      .mockResolvedValueOnce({
        anchor: {
          recordId: 'rec-act-2',
          revision: 1,
          sourceKind: 'TOOL_CALL',
          sourceId: 'T1',
          dispatchOrdinal: 1,
          direction: 'RESULT',
          captureState: 'COMPLETE',
          coverage: 'COMPLETE',
          referenceIntact: true
        },
        confirmed: [],
        candidate: [],
        gaps: []
      });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-gap-1"
            initialOverview={makeOverview('run-gap-1')}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByTestId('reader-action-item-act-2'));
    fireEvent.click(await screen.findByTestId('follow-result-trail-btn'));

    const trailBar = await screen.findByTestId('result-trail-bar');
    expect(within(trailBar).getByTestId('result-trail-count')).toHaveTextContent(
      '已沿验证证据找到 2 步'
    );
    expect(screen.getAllByTestId('action-rail-trail-badge')).toHaveLength(2);

    // 切换 runId 后自动清空链路追踪状态
    rerender(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-gap-2"
            initialOverview={makeOverview('run-gap-2')}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.queryByTestId('result-trail-bar')).toBeNull());

    // 空边场景诚实提示
    vi.mocked(readerApi.relations).mockResolvedValue({
      anchor: {
        recordId: 'rec-act-2',
        revision: 1,
        sourceKind: 'TOOL_CALL',
        sourceId: 'T1',
        dispatchOrdinal: 1,
        direction: 'RESULT',
        captureState: 'COMPLETE',
        coverage: 'COMPLETE',
        referenceIntact: true
      },
      confirmed: [],
      candidate: [],
      gaps: []
    });
    fireEvent.click(await screen.findByTestId('reader-action-item-act-2'));
    fireEvent.click(await screen.findByTestId('follow-result-trail-btn'));
    expect(await screen.findByTestId('result-trail-empty')).toHaveTextContent(
      '当前无已验证的跨步传播边（不按文本相似猜测）'
    );
  });

  it('TopBar EN 语言按钮在 390px 窄屏具备 nowrap 与 flex-shrink: 0；双语新增键集严格 1:1', () => {
    setModuleLocale('en-US');
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <ThemeModeProvider>
        <QueryClientProvider client={qc}>
          <I18nProvider initialLocale="en-US">
            <MemoryRouter>
              <PageChromeProvider>
                <TopBar onOpenNav={() => {}} />
              </PageChromeProvider>
            </MemoryRouter>
          </I18nProvider>
        </QueryClientProvider>
      </ThemeModeProvider>
    );
    const langBtn = screen.getByTestId('topbar-language-toggle');
    const style = window.getComputedStyle(langBtn);
    expect(style.whiteSpace).toBe('nowrap');
    expect(style.flexShrink).toBe('0');

    // 检查全部新增键集 1:1 对称
    const zh = zhCN as Record<string, string>;
    const en = enUS as Record<string, string>;
    for (const prefix of [
      'teaching.',
      'lesson.builtinDemo',
      'reader.inspector.sync',
      'reader.trail.'
    ]) {
      const zk = Object.keys(zh)
        .filter(k => k.startsWith(prefix))
        .sort();
      const ek = Object.keys(en)
        .filter(k => k.startsWith(prefix))
        .sort();
      expect(zk, prefix).toEqual(ek);
    }
  });

  it('联调接缝守卫：工具回执信封无 data.content 时诚实降级；同 recordId@revision 去重不自比；S07 droppedCandidateRow 6 槽位精确对齐', async () => {
    // 1. 工具回执信封 JSON（含 status + data 对象，无字符串 data.content）不得当作源码做 diff
    vi.mocked(readerApi.recordContent)
      .mockResolvedValueOnce({
        startByte: '0',
        endByte: '60',
        text: JSON.stringify({ status: 'SUCCEEDED', data: { path: 'shipping.js', sha256: 'abc' } }),
        nextCursor: null,
        coverage: 'COMPLETE',
        atStoredEnd: true
      })
      .mockResolvedValueOnce({
        startByte: '0',
        endByte: '60',
        text: JSON.stringify({ status: 'SUCCEEDED', data: { path: 'shipping.js', sha256: 'def' } }),
        nextCursor: null,
        coverage: 'COMPLETE',
        atStoredEnd: true
      });
    render(
      <I18nProvider initialLocale="zh-CN">
        <WriteInlineDiffSection
          runId="run-gap-1"
          cardKey="card-envelope"
          beforeRef={{ recordId: 'r-env-1', revision: 1 }}
          afterRef={{ recordId: 'r-env-2', revision: 1 }}
        />
      </I18nProvider>
    );
    fireEvent.click(screen.getByTestId('write-inline-diff-toggle'));
    expect(await screen.findByTestId('write-inline-diff-unavailable')).toHaveTextContent(
      '当前仅留存摘要，无法展示逐行全文差异'
    );
    cleanup();

    // 2. 两条材料指向同一 recordId@revision 时去重，不渲染伪造自比 Diff
    const sameBasis = {
      id: 'b-same',
      actionId: 'act-2',
      actionRevision: 1,
      scope: { branchId: 'main' },
      kind: 'BLOCK' as const,
      anchor: {
        ref: 'rec-same@1#b1',
        recordId: 'rec-same',
        revision: 1,
        direction: 'RESULT',
        coverage: 'COMPLETE',
        referenceIntact: true
      },
      precision: 'PARENT' as const,
      coverage: 'COMPLETE'
    };
    render(
      <I18nProvider initialLocale="zh-CN">
        <TeachingCardSection
          runId="run-gap-1"
          card={{
            cardId: 'card-dedup',
            ruleKey: 'W01',
            ruleVersion: '1',
            anchorActionId: 'act-2',
            title: { key: 'teaching.w01.title.complete', slots: [] },
            materials: [
              {
                id: 'm1',
                role: 'TOOL',
                caption: { key: 'teaching.material.writeBeforeFile', slots: [] },
                basisIds: ['b-same'],
                openAs: 'CODE'
              },
              {
                id: 'm2',
                role: 'TOOL',
                caption: { key: 'teaching.material.writeAfterSubmit', slots: [] },
                basisIds: ['b-same'],
                openAs: 'CODE'
              }
            ],
            bases: [sameBasis],
            relation: 'NOT_APPLICABLE',
            facts: [],
            limits: [],
            mechanismKeys: [],
            occurrenceIds: []
          }}
          revealGuidance
          cardLoading={false}
          cardProblem={null}
          basesById={new Map([['b-same', sameBasis]])}
          highlightSet={new Set()}
          canCompareRound={false}
          onOpenMaterial={vi.fn()}
          onOpenAction={vi.fn()}
        />
      </I18nProvider>
    );
    expect(screen.queryByTestId('write-inline-diff-section')).toBeNull();

    // 3. S07 droppedCandidateRow 中英文 6 个槽位严格一致
    const expectedSlots = ['disposition', 'excerpt', 'memory', 'rank', 'reason', 'score'];
    const extractSlots = (template: string) =>
      [...template.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
    const zh = zhCN as Record<string, string>;
    const en = enUS as Record<string, string>;
    expect(extractSlots(zh['teaching.s07.fact.droppedCandidateRow'])).toEqual(expectedSlots);
    expect(extractSlots(en['teaching.s07.fact.droppedCandidateRow'])).toEqual(expectedSlots);
    expect(zh['teaching.material.writeBeforeFile']).toBeTruthy();
    expect(en['teaching.material.writeBeforeFile']).toBeTruthy();
    expect(zh['teaching.material.writeAfterSubmit']).toBeTruthy();
    expect(en['teaching.material.writeAfterSubmit']).toBeTruthy();
  });
});
