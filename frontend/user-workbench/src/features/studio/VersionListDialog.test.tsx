import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import VersionListDialog from './VersionListDialog';
import { studioApi } from '../../api/studio';
import { I18nProvider } from '../../i18n/I18nProvider';
import { setModuleLocale } from '../../i18n';
import type { BlueprintVersionView, StudioDraft } from '../../types/studio';

const snapshot: StudioDraft = {
  name: '示例蓝图',
  description: null,
  requiredScope: 'WORKSPACE',
  maxAttempts: null,
  nodes: [
    {
      key: 'analyze',
      label: '分析',
      semanticRole: 'ANALYST',
      agentKind: 'BUILTIN',
      definitionId: null,
      definitionVersion: null,
      readPatterns: ['src/**'],
      writePatterns: [],
      outputs: [],
      budget: { maxModelCalls: 3, maxToolCalls: null },
      modelOverride: null,
      breakpointBefore: true,
      posX: null,
      posY: null
    },
    {
      key: 'write',
      label: '实现',
      semanticRole: 'CODER',
      agentKind: 'BUILTIN',
      definitionId: null,
      definitionVersion: null,
      readPatterns: [],
      writePatterns: ['src/**'],
      outputs: [],
      budget: null,
      modelOverride: null,
      breakpointBefore: false,
      posX: null,
      posY: null
    }
  ],
  edges: [{ from: 'analyze', to: 'write', handoffContract: null, breakpointOnHandoff: false }],
  revisionEdges: [{ reviewer: 'review', target: 'write', maxRevisions: 2 }]
};

const versionRow: BlueprintVersionView = {
  blueprintId: 'bp-1',
  version: 3,
  requiredScope: 'WORKSPACE',
  maxAttempts: 2,
  graphSha256: 'sha256-digest-value',
  createdAt: '2026-12-03T04:00:00Z',
  snapshot
};

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <VersionListDialog open blueprintId="bp-1" onClose={() => {}} />
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('VersionListDialog 版本快照', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.spyOn(studioApi, 'versions').mockResolvedValue([versionRow]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('优先展开列表已加载的快照，零额外请求', async () => {
    const user = userEvent.setup();
    const versionSpy = vi.spyOn(studioApi, 'version').mockResolvedValue(versionRow);
    renderDialog();

    await screen.findByText('v3');
    await user.click(screen.getByRole('button', { name: '查看快照' }));

    expect(await screen.findByText('节点（2）')).toBeInTheDocument();
    expect(screen.getByText('依赖连线（1）')).toBeInTheDocument();
    expect(screen.getByText('反思回边（1）')).toBeInTheDocument();
    expect(versionSpy).not.toHaveBeenCalled();
  });

  it('展示真实逐节点预算：null 明确标为继承默认上限，不显示成 0', async () => {
    const user = userEvent.setup();
    renderDialog();

    await screen.findByText('v3');
    await user.click(screen.getByRole('button', { name: '查看快照' }));

    const analyze = (await screen.findByText('分析')).closest(
      'div[class*="MuiBox-root"]'
    ) as HTMLElement;
    // 单节点卡片内部同时展示模型/工具两个上限。
    expect(within(analyze).getByText(/模型调用上限：3/)).toBeInTheDocument();
    expect(within(analyze).getByText(/工具调用上限：继承默认上限/)).toBeInTheDocument();

    const write = screen.getByText('实现').closest('div[class*="MuiBox-root"]') as HTMLElement;
    expect(within(write).getAllByText(/继承默认上限/)).toHaveLength(2);
  });

  it('整图尝试上限回退为版本值，并在快照为 null 时显示继承语义', async () => {
    const user = userEvent.setup();
    renderDialog();

    await screen.findByText('v3');
    await user.click(screen.getByRole('button', { name: '查看快照' }));

    // snapshot.maxAttempts 为 null 时回退 version.maxAttempts = 2。
    expect(await screen.findByText('整图尝试上限：2')).toBeInTheDocument();
  });

  it('重新拉取走独立接口，失败就地告警', async () => {
    const user = userEvent.setup();
    const versionSpy = vi
      .spyOn(studioApi, 'version')
      .mockRejectedValueOnce(new Error('版本已归档'))
      .mockResolvedValueOnce(versionRow);
    renderDialog();

    await screen.findByText('v3');
    await user.click(screen.getByRole('button', { name: '查看快照' }));
    await user.click(screen.getByRole('button', { name: '重新拉取此版本' }));

    expect(await screen.findByText('版本已归档')).toBeInTheDocument();
    expect(versionSpy).toHaveBeenCalledWith('bp-1', 3);
  });

  it('复用弹窗切换蓝图时按 blueprintId + version 隔离缓存，绝不串出上一蓝图快照', async () => {
    const user = userEvent.setup();
    const snapshotA: StudioDraft = {
      ...snapshot,
      name: '蓝图 A',
      nodes: [
        {
          ...snapshot.nodes[0],
          key: 'node-a',
          label: '蓝图A专属节点',
          budget: { maxModelCalls: 9, maxToolCalls: 4 }
        }
      ],
      edges: [],
      revisionEdges: []
    };
    const snapshotB: StudioDraft = {
      ...snapshot,
      name: '蓝图 B',
      nodes: [
        {
          ...snapshot.nodes[0],
          key: 'node-b',
          label: '蓝图B专属节点',
          budget: { maxModelCalls: 2, maxToolCalls: null }
        }
      ],
      edges: [],
      revisionEdges: []
    };
    const rowA: BlueprintVersionView = {
      ...versionRow,
      blueprintId: 'bp-a',
      version: 1,
      graphSha256: 'digest-a-v1',
      snapshot: snapshotA
    };
    const rowB: BlueprintVersionView = {
      ...versionRow,
      blueprintId: 'bp-b',
      version: 1,
      graphSha256: 'digest-b-v1',
      snapshot: snapshotB
    };

    vi.mocked(studioApi.versions).mockImplementation(async id => (id === 'bp-a' ? [rowA] : [rowB]));
    vi.spyOn(studioApi, 'version').mockResolvedValue(rowA);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = (blueprintId: string) => (
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <VersionListDialog open blueprintId={blueprintId} onClose={() => {}} />
        </I18nProvider>
      </QueryClientProvider>
    );

    const { rerender } = render(wrap('bp-a'));
    await screen.findByText('v1');
    await user.click(screen.getByRole('button', { name: '查看快照' }));
    await user.click(await screen.findByRole('button', { name: '重新拉取此版本' }));
    expect(await screen.findByText('蓝图A专属节点')).toBeInTheDocument();

    // 不卸载弹窗实例，直接切换到蓝图 B：应重置展开状态，再展开 v1 时只显示蓝图 B 自己的快照。
    rerender(wrap('bp-b'));
    await screen.findByText(/digest-b-v1/);
    expect(screen.queryByText('蓝图A专属节点')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '查看快照' }));
    expect(await screen.findByText('蓝图B专属节点')).toBeInTheDocument();
    expect(screen.getByText(/模型调用上限：2/)).toBeInTheDocument();
    expect(screen.queryByText('蓝图A专属节点')).not.toBeInTheDocument();
  });

  it('上一蓝图的迟到拉取响应不会覆盖或劫持当前蓝图的展开状态', async () => {
    const user = userEvent.setup();
    let resolveStaleA!: (value: BlueprintVersionView) => void;
    const rowA: BlueprintVersionView = {
      ...versionRow,
      blueprintId: 'bp-a',
      version: 1,
      graphSha256: 'digest-a-slow',
      snapshot: {
        ...snapshot,
        nodes: [{ ...snapshot.nodes[0], key: 'node-a-slow', label: '迟到的蓝图A节点' }],
        edges: [],
        revisionEdges: []
      }
    };
    const rowB: BlueprintVersionView = {
      ...versionRow,
      blueprintId: 'bp-b',
      version: 1,
      graphSha256: 'digest-b-fresh',
      snapshot: {
        ...snapshot,
        nodes: [{ ...snapshot.nodes[0], key: 'node-b-fresh', label: '当前蓝图B节点' }],
        edges: [],
        revisionEdges: []
      }
    };

    vi.mocked(studioApi.versions).mockImplementation(async id => (id === 'bp-a' ? [rowA] : [rowB]));
    vi.spyOn(studioApi, 'version').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveStaleA = resolve;
        })
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrap = (blueprintId: string) => (
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <VersionListDialog open blueprintId={blueprintId} onClose={() => {}} />
        </I18nProvider>
      </QueryClientProvider>
    );

    const { rerender } = render(wrap('bp-a'));
    await screen.findByText('v1');
    await user.click(screen.getByRole('button', { name: '查看快照' }));
    await user.click(await screen.findByRole('button', { name: '重新拉取此版本' }));

    // 蓝图 A 的拉取仍在途时切换到蓝图 B。
    rerender(wrap('bp-b'));
    await screen.findByText(/digest-b-fresh/);

    // 蓝图 A 的请求迟到返回：不得展开蓝图 B 的 v1，也不得污染缓存。
    await act(async () => {
      resolveStaleA(rowA);
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.queryByText('迟到的蓝图A节点')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '查看快照' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '查看快照' }));
    expect(await screen.findByText('当前蓝图B节点')).toBeInTheDocument();
    expect(screen.queryByText('迟到的蓝图A节点')).not.toBeInTheDocument();
  });

  it('同一版本刷新未返回时用户主动收起，迟到响应不会把该行重新展开', async () => {
    const user = userEvent.setup();
    let resolveReload!: (value: BlueprintVersionView) => void;
    const updatedRow: BlueprintVersionView = {
      ...versionRow,
      snapshot: {
        ...snapshot,
        nodes: [{ ...snapshot.nodes[0], key: 'analyze', label: '刷新后的分析节点' }]
      }
    };
    const versionSpy = vi.spyOn(studioApi, 'version').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveReload = resolve;
        })
    );

    renderDialog();
    await screen.findByText('v3');

    // 1. 展开 v3 并触发「重新拉取此版本」，在请求尚未返回时立即主动收起。
    await user.click(screen.getByRole('button', { name: '查看快照' }));
    expect(await screen.findByText('分析')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新拉取此版本' }));
    await user.click(screen.getByRole('button', { name: '收起快照' }));
    expect(screen.queryByText('分析')).not.toBeInTheDocument();

    // 2. 释放迟到响应：允许落入正确缓存，但绝不得把刚收起的行重新打开。
    await act(async () => {
      resolveReload(updatedRow);
      await Promise.resolve();
    });

    expect(screen.queryByText('刷新后的分析节点')).not.toBeInTheDocument();
    expect(screen.queryByText('分析')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看快照' })).toBeInTheDocument();

    // 3. 再次手动展开时直接命中刚写入的缓存，零额外请求。
    await user.click(screen.getByRole('button', { name: '查看快照' }));
    expect(await screen.findByText('刷新后的分析节点')).toBeInTheDocument();
    expect(versionSpy).toHaveBeenCalledTimes(1);
  });
});
