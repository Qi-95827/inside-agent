import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CheckpointTimeTravelPanel from './CheckpointTimeTravelPanel';
import { runsApi } from '../../api/runs';
import { setModuleLocale } from '../../i18n';
import { I18nProvider } from '../../i18n/I18nProvider';

/**
 * Checkpoint 时间旅行面板的分叉资格契约。
 *
 * <p>不 mock 面板本身：真实渲染 Zustand/Query 之外的全部 UI，只替换 HTTP 层。覆盖①后端资格失败时按钮禁用 且按原因码展示不同文案（无工作区 vs 旧计划缺可重建规格）②资格通过时通过真实对话框成功创建分支并跳转。
 */

const eligibility = overrides => ({
  eligible: true,
  reasonCode: 'OK',
  reason: '',
  nodes: [],
  edges: [],
  ...overrides
});

function renderPanel(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <CheckpointTimeTravelPanel runId="run-1" {...props} />
      </I18nProvider>
    </QueryClientProvider>
  );
}

describe('CheckpointTimeTravelPanel 分叉资格', () => {
  beforeEach(() => {
    setModuleLocale('zh-CN');
    vi.spyOn(runsApi, 'checkpoints').mockResolvedValue({ checkpoints: [] });
    vi.spyOn(runsApi, 'timeline').mockResolvedValue({ spans: [] });
    vi.spyOn(runsApi, 'forks').mockResolvedValue({
      runId: 'run-1',
      forks: [],
      eligibility: eligibility()
    });
    vi.spyOn(runsApi, 'fork').mockResolvedValue({
      runId: 'branch-run-1',
      taskId: 'task-1',
      workspaceId: 'ws-1',
      parentRunId: 'run-1'
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('无工作区时禁用分叉并展示对应原因', async () => {
    runsApi.forks.mockResolvedValue({
      runId: 'run-1',
      forks: [],
      eligibility: eligibility({
        eligible: false,
        reasonCode: 'NO_WORKSPACE',
        reason: '该运行没有工作区，无法分叉。'
      })
    });

    renderPanel();

    const blocked = await screen.findByTestId('checkpoint-fork-blocked');
    expect(blocked).toHaveTextContent('没有工作区');
    expect(screen.getByTestId('checkpoint-fork-open')).toBeDisabled();
    expect(screen.queryByTestId('fork-submit')).not.toBeInTheDocument();
  });

  it('旧计划缺可重建规格时禁用分叉并列出可定位节点，文案区别于无工作区', async () => {
    runsApi.forks.mockResolvedValue({
      runId: 'run-1',
      forks: [],
      eligibility: eligibility({
        eligible: false,
        reasonCode: 'NODE_SPEC_MISSING',
        reason: '源计划节点 analyze、edit 缺少规格，无法安全复制。',
        nodes: [
          {
            nodeId: 'node-1',
            nodeKey: 'analyze',
            label: '分析授权文件',
            reasonCode: 'NODE_SPEC_MISSING',
            message: '源计划节点 analyze 缺少规格，无法安全复制。'
          },
          {
            nodeId: 'node-2',
            nodeKey: 'edit',
            label: '按授权修改',
            reasonCode: 'NODE_SPEC_MISSING',
            message: '源计划节点 edit 缺少规格，无法安全复制。'
          }
        ]
      })
    });

    renderPanel();

    const blocked = await screen.findByTestId('checkpoint-fork-blocked');
    expect(blocked).toHaveTextContent('旧计划缺少可重建规格');
    expect(blocked).toHaveTextContent('analyze');
    expect(blocked).toHaveTextContent('edit');
    expect(blocked).not.toHaveTextContent('没有工作区');
    expect(screen.getByTestId('checkpoint-fork-open')).toBeDisabled();
  });

  it('资格通过时通过真实对话框成功创建分支并跳往新分支', async () => {
    runsApi.fork.mockResolvedValue({
      runId: 'branch-run-1',
      taskId: 'task-1',
      workspaceId: 'ws-1',
      parentRunId: 'run-1'
    });
    const onForked = vi.fn();

    renderPanel({ onForked });

    const open = await screen.findByTestId('checkpoint-fork-open');
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);

    const addendum = screen.getByTestId('fork-addendum').querySelector('textarea');
    fireEvent.change(addendum, { target: { value: '把排序改成稳定排序' } });
    await waitFor(() => expect(screen.getByTestId('fork-submit')).toBeEnabled());
    fireEvent.click(screen.getByTestId('fork-submit'));
    await waitFor(() => expect(runsApi.fork).toHaveBeenCalled());

    await waitFor(() =>
      expect(runsApi.fork).toHaveBeenCalledWith(
        'run-1',
        expect.objectContaining({
          sourceNodeKey: null,
          promptAddendum: '把排序改成稳定排序'
        })
      )
    );
    await waitFor(() => expect(onForked).toHaveBeenCalledWith('branch-run-1'));
  });
});
