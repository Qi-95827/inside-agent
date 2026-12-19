import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '../../i18n/I18nProvider';
import ReaderPageShell from './ReaderPageShell';
import { parseRawJsonTree } from './rawJsonTree';
import {
  readerApi,
  type ReaderActionSummary,
  type ReaderOverview,
  type TeachingPage
} from '../../api/reader';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeBulkActions(count: number): ReaderActionSummary[] {
  return Array.from({ length: count }, (_, i) => ({
    actionId: `act-${i}`,
    revision: 1,
    scope: { nodeId: 'node-1', branchId: 'main' },
    kind: i % 3 === 0 ? 'MODEL_CALL' : i % 3 === 1 ? 'TOOL_REQUEST' : 'TOOL_EXECUTION',
    titleKey: 'reader.action',
    args: { dispatchOrdinal: Math.floor(i / 3) + 1, toolName: 'read_file' },
    state: 'COMPLETED',
    gapCodes: []
  }));
}

function makeOverviewForActions(
  items: ReaderActionSummary[],
  teachingContrastV1 = false
): ReaderOverview {
  return {
    runId: 'run-perf',
    goal: 'Performance stress test',
    phase: 'COMPLETED',
    workspaceScope: { workspaceId: 'ws-1', fileScopes: ['shipping.js'], writeEnabled: true },
    lastRunSeq: String(items.length),
    evidenceVersion: '1',
    branches: ['main'],
    pending: [],
    actionsPage: {
      items,
      snapshot: {
        evidenceVersion: '1',
        lastRunSeq: String(items.length),
        totalActions: items.length
      }
    },
    capabilities: {
      hasStructuredEvidence: true,
      contentChunked: true,
      relationsSupported: true,
      teachingContrastV1,
      planStages: [
        {
          nodeId: 'node-1',
          sequence: 1,
          label: 'Modify',
          status: 'COMPLETED',
          workspaceRead: true,
          workspaceWrite: true
        }
      ]
    }
  };
}

function makeLightTeachingPage(totalActions: number): TeachingPage {
  return {
    schema: '2.2',
    state: 'READY',
    focus: { kind: 'OUTCOME' },
    mode: 'GUIDED',
    watermark: { evidenceVersion: '1', lastRunSeq: String(totalActions), totalActions },
    snapshotToken: 'perf-token',
    ruleSetVersion: '2.2.0',
    primary: {
      cardId: 'card-perf',
      ruleKey: 'S03',
      ruleVersion: '1',
      anchorActionId: 'act-0',
      title: { key: 'teaching.s03.title', slots: [] },
      materials: [],
      bases: [],
      relation: 'UNBOUND',
      facts: [],
      limits: [],
      mechanismKeys: [],
      occurrenceIds: []
    },
    others: []
  };
}

describe('InsideAgent 2.0 性能压力与大载荷解析基准', () => {
  it('200 动作连续 50 次本地切步 p95 不超过 200ms', async () => {
    const actions200 = makeBulkActions(200);
    const overview = makeOverviewForActions(actions200);

    vi.spyOn(readerApi, 'overview').mockResolvedValue(overview);
    vi.spyOn(readerApi, 'actions').mockResolvedValue({
      items: actions200,
      snapshot: overview.actionsPage.snapshot
    });
    vi.spyOn(readerApi, 'mechanisms').mockResolvedValue({
      runId: 'run-perf',
      evidenceVersion: '1',
      items: []
    });
    vi.spyOn(readerApi, 'actionDetail').mockImplementation(async (_r, actionId) => ({
      summary: actions200.find(a => a.actionId === actionId) ?? actions200[0],
      refs: [],
      modules: [],
      edges: [],
      changes: [],
      opportunities: [],
      records: [],
      impacts: [],
      gaps: []
    }));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-perf"
            initialOverview={overview}
            liveLastRunSeq={200}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByTestId('action-rail-virtual-list')).toBeInTheDocument());

    const durations: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      const btn = screen.getByTestId('step-nav-prev');
      const t0 = performance.now();
      fireEvent.click(btn);
      durations.push(performance.now() - t0);
    }

    durations.sort((a, b) => a - b);
    const p95 = durations[Math.floor(durations.length * 0.95)];
    expect(p95).toBeLessThan(200);
  });

  it('2,000 动作虚拟滚动与 2,400 条消息高密度长 JSON 保真解析及取消释放', async () => {
    const actions2000 = makeBulkActions(2000);
    const overview = makeOverviewForActions(actions2000);

    vi.spyOn(readerApi, 'overview').mockResolvedValue(overview);
    vi.spyOn(readerApi, 'actions').mockResolvedValue({
      items: actions2000,
      snapshot: overview.actionsPage.snapshot
    });
    vi.spyOn(readerApi, 'mechanisms').mockResolvedValue({
      runId: 'run-perf',
      evidenceVersion: '1',
      items: []
    });
    vi.spyOn(readerApi, 'actionDetail').mockResolvedValue({
      summary: actions2000[0],
      refs: [],
      modules: [],
      edges: [],
      changes: [],
      opportunities: [],
      records: [],
      impacts: [],
      gaps: []
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-perf-2000"
            initialOverview={overview}
            liveLastRunSeq={2000}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByTestId('action-rail-virtual-list')).toBeInTheDocument());

    // 2,400 条消息高密度长 JSON 保真解析（仅保留前 4000 节点上限，不卡死主线程）
    const messages2400 = JSON.stringify({
      messages: Array.from({ length: 2400 }, (_, i) => ({
        role: i % 2 === 0 ? 'user' : 'assistant',
        seq: 9007199254740993000 + i,
        content: `message payload ${i}`
      }))
    });
    const t0 = performance.now();
    const parsed = parseRawJsonTree(messages2400, { maxNodes: 4000 });
    const elapsed = performance.now() - t0;
    expect(parsed.valid).toBe(true);
    expect(parsed.truncatedNodes).toBe(true);
    expect(elapsed).toBeLessThan(1500);

    // 验证取消回调可立即中断大载荷解析
    let calls = 0;
    const aborted = parseRawJsonTree(messages2400, {
      maxNodes: 4000,
      shouldAbort: () => ++calls > 10
    });
    expect(aborted.root).toBeNull();
  });

  it('D12 · 2.2 开启后 200 动作 50 次切步 p95 <= 200ms 且零全量 recordContent 下载', async () => {
    const actions200 = makeBulkActions(200);
    const overview = makeOverviewForActions(actions200, true);

    vi.spyOn(readerApi, 'overview').mockResolvedValue(overview);
    vi.spyOn(readerApi, 'actions').mockResolvedValue({
      items: actions200,
      snapshot: overview.actionsPage.snapshot
    });
    vi.spyOn(readerApi, 'mechanisms').mockResolvedValue({
      runId: 'run-perf',
      evidenceVersion: '1',
      items: []
    });
    vi.spyOn(readerApi, 'actionDetail').mockImplementation(async (_r, actionId) => ({
      summary: actions200.find(a => a.actionId === actionId) ?? actions200[0],
      refs: [],
      modules: [],
      edges: [],
      changes: [],
      opportunities: [],
      records: [],
      impacts: [],
      gaps: []
    }));
    const contentSpy = vi.spyOn(readerApi, 'recordContent');
    vi.spyOn(readerApi, 'teachingPage').mockResolvedValue(makeLightTeachingPage(200));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-perf-22-200"
            initialOverview={overview}
            liveLastRunSeq={200}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByTestId('action-rail-virtual-list')).toBeInTheDocument());
    expect(await screen.findByTestId('teaching-open')).toBeInTheDocument();

    const durations: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      const btn = screen.getByTestId('step-nav-prev');
      const t0 = performance.now();
      fireEvent.click(btn);
      durations.push(performance.now() - t0);
    }

    durations.sort((a, b) => a - b);
    const p95 = durations[Math.floor(durations.length * 0.95)];
    const max = durations[durations.length - 1];
    console.info(
      `[D12] 200 actions / 50 steps (teachingContrastV1=true): p95=${p95.toFixed(2)}ms, max=${max.toFixed(2)}ms, recordContentCalls=${contentSpy.mock.calls.length}`
    );
    expect(p95).toBeLessThanOrEqual(200);
    expect(contentSpy).not.toHaveBeenCalled();
  });

  it('D12 · 2.2 开启后 2,000 动作首屏渲染并打开教学对照耗时有界且零全量 recordContent 拉取', async () => {
    const actions2000 = makeBulkActions(2000);
    const overview = makeOverviewForActions(actions2000, true);

    vi.spyOn(readerApi, 'overview').mockResolvedValue(overview);
    vi.spyOn(readerApi, 'actions').mockResolvedValue({
      items: actions2000,
      snapshot: overview.actionsPage.snapshot
    });
    vi.spyOn(readerApi, 'mechanisms').mockResolvedValue({
      runId: 'run-perf',
      evidenceVersion: '1',
      items: []
    });
    vi.spyOn(readerApi, 'actionDetail').mockResolvedValue({
      summary: actions2000[0],
      refs: [],
      modules: [],
      edges: [],
      changes: [],
      opportunities: [],
      records: [],
      impacts: [],
      gaps: []
    });
    const contentSpy = vi.spyOn(readerApi, 'recordContent');
    const teachingSpy = vi
      .spyOn(readerApi, 'teachingPage')
      .mockResolvedValue(makeLightTeachingPage(2000));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tRenderStart = performance.now();
    render(
      <QueryClientProvider client={qc}>
        <I18nProvider initialLocale="zh-CN">
          <ReaderPageShell
            runId="run-perf-22-2000"
            initialOverview={overview}
            liveLastRunSeq={2000}
            onSwitchToClassic={vi.fn()}
          />
        </I18nProvider>
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByTestId('action-rail-virtual-list')).toBeInTheDocument());
    const renderElapsed = performance.now() - tRenderStart;

    const tOpenStart = performance.now();
    fireEvent.click(await screen.findByTestId('teaching-open'));
    await screen.findByTestId('teaching-contrast-panel');
    await screen.findByTestId('teaching-card');
    const openContrastElapsed = performance.now() - tOpenStart;

    console.info(
      `[D12] 2000 actions (teachingContrastV1=true): firstRender=${renderElapsed.toFixed(2)}ms, openContrast=${openContrastElapsed.toFixed(2)}ms, teachingPageCalls=${teachingSpy.mock.calls.length}, recordContentCalls=${contentSpy.mock.calls.length}`
    );
    expect(renderElapsed).toBeLessThan(5000);
    expect(openContrastElapsed).toBeLessThan(2000);
    expect(teachingSpy).toHaveBeenCalledTimes(1);
    expect(contentSpy).not.toHaveBeenCalled();
  });
});
