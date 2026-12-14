import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '../../i18n/I18nProvider';
import { parseRawJsonTree } from './rawJsonTree';
import ExperimentLabView from './ExperimentLabView';
import PendingCommandBar from './PendingCommandBar';
import PayloadReaderModal from './PayloadReaderModal';
import { readerApi } from '../../api/reader';

function renderWithProviders(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider initialLocale="zh-CN">{ui}</I18nProvider>
    </QueryClientProvider>
  );
}

describe('InsideAgent 2.0 B1/B2 真实组件集成与保真测试', () => {
  it('rawJsonTree 严格保留重复键与超长整数（不经 JSON.parse 破坏）', () => {
    const raw = '{"id":9007199254740993123,"dup":"first","dup":"second","nested":"{\\"k\\":1}"}';
    const res = parseRawJsonTree(raw);
    expect(res.valid).toBe(true);
    expect(res.bigIntCount).toBe(1);
    expect(res.duplicateKeyCount).toBe(1);
    expect(res.formattedText).toContain('9007199254740993123');
    expect(res.formattedText).toContain('"first"');
    expect(res.formattedText).toContain('"second"');
    expect(res.root?.children?.find(c => c.key === 'nested')?.nestedJson).toBeTruthy();
  });

  it('PayloadReaderModal 真实渲染：分片加载、重复键/大整数徽标、流式搜索与轮次比较', async () => {
    vi.spyOn(readerApi, 'recordMeta').mockResolvedValue({
      recordId: 'rec_b1',
      revision: 1,
      representation: 'CAPTURED',
      format: 'JSON',
      captureState: 'COMPLETE',
      maskVersion: 'v1',
      storedBytes: '128',
      blocksPage: { items: [], next: null, totalBlocks: 0 },
      gaps: []
    });
    vi.spyOn(readerApi, 'recordContent').mockResolvedValue({
      startByte: '0',
      endByte: '74',
      text: '{"big":9007199254740993123,"dup":"a","dup":"b"}',
      coverage: 'COMPLETE',
      atStoredEnd: true
    });
    const searchSpy = vi.spyOn(readerApi, 'search').mockResolvedValue({
      hits: [
        {
          ref: 'rec_b1@1#blk_0',
          recordId: 'rec_b1',
          revision: 1,
          direction: 'STORED',
          blockId: 'blk_0',
          coverage: 'COMPLETE',
          referenceIntact: true,
          path: 'TEXT',
          startByte: '28',
          endByte: '31'
        }
      ],
      scannedRanges: [['0', '74']],
      next: null,
      scanComplete: true,
      coverage: 'COMPLETE'
    });

    renderWithProviders(
      <PayloadReaderModal
        open
        runId="run-1"
        actionId="act-2"
        actionRevision={1}
        record={{
          recordId: 'rec_b1',
          revision: 1,
          sourceKind: 'MODEL_CALL',
          sourceId: 'm-2',
          dispatchOrdinal: 2,
          direction: 'INPUT',
          representation: 'CAPTURED',
          format: 'JSON',
          captureState: 'COMPLETE',
          maskVersion: 'v1',
          storedBytes: '128',
          blocks: []
        }}
        compareLeftActionId="act-1"
        onClose={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByTestId('payload-code-editor')).toBeInTheDocument());
    expect(screen.getByTestId('reader-record-modal')).toHaveTextContent(/1 个重复键/);
    expect(screen.getByTestId('reader-record-modal')).toHaveTextContent(/1 个大整数/);

    fireEvent.click(screen.getByTestId('modal-tab-search'));
    fireEvent.change(screen.getByTestId('payload-search-input'), { target: { value: 'dup' } });
    fireEvent.click(screen.getByTestId('payload-search-submit'));
    await waitFor(() => expect(searchSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('payload-search-panel')).toHaveTextContent('rec_b1@1#blk_0');
  });

  it('ExperimentLabView E01/E04：先本地预测再调用真实后端 Dry-Run', async () => {
    const expSpy = vi.spyOn(readerApi, 'experiment').mockResolvedValue({
      actionId: 'act-write',
      actionRevision: 1,
      ruleVersion: 'cas-v1',
      kind: 'E01',
      boundary: 'CHECK_ONLY',
      baseline: {
        decision: 'MATCH',
        stopAt: null,
        reasonKey: 'versionMatched',
        basisRefs: ['rec_write@1'],
        tools: [],
        itemReasons: {}
      },
      alternative: {
        decision: 'CONFLICT',
        stopAt: 'VERSION_CHECK',
        reasonKey: 'expectedDiffers',
        basisRefs: ['rec_write@1'],
        tools: [],
        itemReasons: {}
      },
      unprovableConsequences: ['cannotProveSubsequentFileWrite'],
      basisRefs: ['rec_write@1']
    });

    renderWithProviders(
      <ExperimentLabView
        runId="run-1"
        actions={[
          {
            actionId: 'act-write',
            revision: 1,
            scope: {},
            kind: 'TOOL_EXECUTION',
            titleKey: 'tool.write',
            args: { toolName: 'write_file' },
            state: 'COMPLETED',
            gapCodes: []
          }
        ]}
        onJumpToAction={vi.fn()}
        onBackToStep={vi.fn()}
      />
    );

    const submitBtn = screen.getByTestId('exp-submit-dry-run');
    expect(submitBtn).toBeDisabled();

    fireEvent.click(screen.getByTestId('exp-predict-CONFLICT'));
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    await waitFor(() => expect(expSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('exp-result-panel')).toHaveTextContent('版本冲突，在写前检查拦截');
    expect(screen.getByTestId('exp-result-panel')).toHaveTextContent(
      '无法推断后续磁盘写入是否一定成功'
    );
  });

  it('ExperimentLabView E03/E04：422 错误码翻译为可读提示，切步后丢弃迟到响应', async () => {
    let resolveDelayed!: (value: unknown) => void;
    const delayedPromise = new Promise(resolve => {
      resolveDelayed = resolve;
    });
    const expSpy = vi
      .spyOn(readerApi, 'experiment')
      .mockReturnValueOnce(delayedPromise as never)
      .mockRejectedValueOnce({
        body: { code: 'NOT_APPLICABLE', messageKey: 'reader.error.experimentUnprocessable' }
      });

    renderWithProviders(
      <ExperimentLabView
        runId="run-e04"
        actions={[
          {
            actionId: 'act_read',
            revision: 1,
            scope: { branchId: 'main' },
            kind: 'TOOL_EXECUTION',
            titleKey: 'reader.action.toolExecution',
            args: { toolName: 'read_authorized_file', effect: 'READ' },
            state: 'COMPLETED',
            gapCodes: []
          }
        ]}
        onJumpToAction={vi.fn()}
        onBackToStep={vi.fn()}
      />
    );

    // 1. 发起第一次 Dry-Run（悬而未决）
    fireEvent.click(screen.getByTestId('exp-skip-prediction'));
    fireEvent.click(screen.getByTestId('exp-submit-dry-run'));
    expect(expSpy).toHaveBeenCalledTimes(1);

    // 2. 切换实验类型触发 generation 递增并作废旧请求
    fireEvent.click(screen.getByTestId('exp-select-e02'));
    resolveDelayed({
      actionId: 'act_read',
      actionRevision: 1,
      ruleVersion: 'cas-v1',
      kind: 'E01',
      boundary: 'CHECK_ONLY',
      baseline: { decision: 'MATCH', reasonKey: 'ok', basisRefs: [], tools: [], itemReasons: {} },
      alternative: {
        decision: 'CONFLICT',
        reasonKey: 'diff',
        basisRefs: [],
        tools: [],
        itemReasons: {}
      },
      unprovableConsequences: [],
      basisRefs: []
    });
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByTestId('exp-result-panel')).toBeNull();

    // 3. 验证 422 NOT_APPLICABLE 显示人话解释
    fireEvent.click(screen.getByTestId('exp-skip-prediction'));
    fireEvent.click(screen.getByTestId('exp-submit-dry-run'));
    await waitFor(() =>
      expect(screen.getByTestId('exp-error-alert')).toHaveTextContent('所选动作不适用当前实验')
    );
  });

  it('PendingCommandBar：409 DECISION_STALE 并发提示并刷新快照', async () => {
    vi.spyOn(readerApi, 'toolApprovalCommand').mockRejectedValue(new Error('409 DECISION_STALE'));
    const onRefresh = vi.fn();

    renderWithProviders(
      <PendingCommandBar
        runId="run-1"
        phase="WAITING_TOOL_APPROVAL"
        lastRunSeq="12"
        pending={[
          {
            kind: 'TOOL_APPROVAL',
            id: 'apr-1',
            branchId: 'main',
            expectedRevision: 1,
            decisionToken: 'tok-1',
            allowedDecisions: ['APPROVE', 'REJECT'],
            toolName: 'write_file',
            argsSummary: '{"path":"shipping.js"}'
          }
        ]}
        onRefreshOverview={onRefresh}
      />
    );

    fireEvent.click(screen.getByTestId('pending-approve-btn'));
    await waitFor(() => expect(onRefresh).toHaveBeenCalled());
    expect(screen.getByTestId('reader-pending-command-bar')).toHaveTextContent(/409/);
  });
});
