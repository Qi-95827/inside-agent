import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ToolApprovalDrawer from './ToolApprovalDrawer';
import { runsApi } from '../../api/runs';

const pending = {
  id: 'approval-1',
  runId: 'run-1',
  nodeId: 'node-1',
  toolName: 'write_authorized_file',
  originalArgsJson: '{"path":"pom.xml"}',
  riskLevel: 'HIGH',
  riskReason: '命中敏感配置路径：pom.xml',
  status: 'PENDING',
  expiresAt: '2026-11-22T12:05:00Z'
};

describe('ToolApprovalDrawer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('展示待审批工具与风险，拒绝必须填写理由', async () => {
    vi.spyOn(runsApi, 'toolApprovals').mockResolvedValue([pending]);
    const decide = vi.spyOn(runsApi, 'decideToolApproval').mockResolvedValue({});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToolApprovalDrawer runId="run-1" live={false} />
      </QueryClientProvider>
    );
    expect(await screen.findByText(/write_authorized_file/)).toBeInTheDocument();
    expect(screen.getByText(/命中敏感配置路径：pom.xml/)).toBeInTheDocument();
    const reject = screen.getByRole('button', { name: '拒绝执行' });
    expect(reject).toBeDisabled();
    fireEvent.change(screen.getByLabelText('拒绝理由（必填）'), {
      target: { value: '不要修改构建脚本' }
    });
    expect(reject).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '批准原参数放行' }));
    await waitFor(() =>
      expect(decide).toHaveBeenCalledWith(
        'run-1',
        'approval-1',
        expect.objectContaining({ action: 'APPROVE' })
      )
    );
  });

  it('REJECT 与 APPROVE 直接退出队列，绝不进入等待落盘态', async () => {
    const toolApprovals = vi
      .spyOn(runsApi, 'toolApprovals')
      .mockResolvedValue([pending, { ...pending, id: 'approval-2' }]);
    vi.spyOn(runsApi, 'decideToolApproval').mockResolvedValue({});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToolApprovalDrawer runId="run-1" live={false} />
      </QueryClientProvider>
    );
    await screen.findAllByText(/命中敏感配置路径/);

    fireEvent.change(screen.getAllByLabelText('拒绝理由（必填）')[0], {
      target: { value: '拒绝原因' }
    });
    fireEvent.click(screen.getAllByRole('button', { name: '拒绝执行' })[0]);
    await waitFor(() =>
      expect(screen.queryByText('已受理，等待执行内核二次复验与落盘')).not.toBeInTheDocument()
    );
    await waitFor(() => expect(screen.getAllByText(/write_authorized_file/)).toHaveLength(1));

    fireEvent.click(screen.getAllByRole('button', { name: '批准原参数放行' })[0]);
    await waitFor(() =>
      expect(screen.queryByText(/write_authorized_file/)).not.toBeInTheDocument()
    );
    expect(toolApprovals).toHaveBeenCalled();
  });

  it('改参放行 200 仅显示已受理，轮询 DENY 后进入执行期复验拒绝终态', async () => {
    vi.spyOn(runsApi, 'toolApprovals')
      .mockResolvedValueOnce([pending])
      .mockResolvedValue([
        { ...pending, status: 'APPROVED_WITH_EDITED_ARGS', revalidationStatus: 'DENY' }
      ]);
    vi.spyOn(runsApi, 'decideToolApproval').mockResolvedValue({});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToolApprovalDrawer runId="run-1" live={false} />
      </QueryClientProvider>
    );
    await screen.findByText(/write_authorized_file/);
    fireEvent.change(screen.getByLabelText('参数 JSON'), {
      target: { value: '{"path":"pom.xml","content":"fixed"}' }
    });
    fireEvent.click(screen.getByRole('button', { name: '复验并放行 ✓' }));
    expect(await screen.findByTestId('approval-accepted')).toHaveTextContent('已受理');
    expect(screen.queryByTestId('approval-revalidated')).not.toBeInTheDocument();
    expect(
      await screen.findByTestId('approval-revalidation-denied', {}, { timeout: 3000 })
    ).toHaveTextContent('执行期复验拒绝');
    fireEvent.click(screen.getByTestId('approval-dismiss'));
    await waitFor(() =>
      expect(screen.queryByTestId('approval-floating-sheet')).not.toBeInTheDocument()
    );
  });

  it('关闭后再刷新不复活，首次进入的历史终态也不弹出', async () => {
    const approved = {
      ...pending,
      status: 'APPROVED_WITH_EDITED_ARGS',
      revalidationStatus: 'PASS'
    };
    vi.spyOn(runsApi, 'toolApprovals')
      .mockResolvedValueOnce([pending])
      .mockResolvedValue([approved]);
    vi.spyOn(runsApi, 'decideToolApproval').mockResolvedValue({});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToolApprovalDrawer runId="run-1" live={false} />
      </QueryClientProvider>
    );
    await screen.findByText(/write_authorized_file/);
    fireEvent.change(screen.getByLabelText('参数 JSON'), {
      target: { value: '{"path":"pom.xml","content":"fixed"}' }
    });
    fireEvent.click(screen.getByRole('button', { name: '复验并放行 ✓' }));
    await screen.findByTestId('approval-revalidated');
    fireEvent.click(screen.getByTestId('approval-dismiss'));
    await waitFor(() =>
      expect(screen.queryByTestId('approval-floating-sheet')).not.toBeInTheDocument()
    );

    // 关闭后再次轮询到同一条 PASS 记录：dismissed 终态绝不被重新推进或复活。
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['tool-approvals', 'run-1'] });
    });
    expect(screen.queryByTestId('approval-floating-sheet')).not.toBeInTheDocument();
  });

  it('首次进入已有历史终态行不弹出审批片', async () => {
    vi.spyOn(runsApi, 'toolApprovals').mockResolvedValue([
      { ...pending, status: 'APPROVED_WITH_EDITED_ARGS', revalidationStatus: 'PASS' }
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToolApprovalDrawer runId="run-1" live={false} />
      </QueryClientProvider>
    );
    await waitFor(() => expect(runsApi.toolApprovals).toHaveBeenCalled());
    expect(screen.queryByTestId('approval-floating-sheet')).not.toBeInTheDocument();
  });

  it('运行 A 的迟到响应不污染已切到的运行 B 的状态、busy 与错误条', async () => {
    let resolveA;
    const pendingA = new Promise(resolve => {
      resolveA = resolve;
    });
    const pendingB = {
      ...pending,
      id: 'approval-b',
      runId: 'run-2',
      originalArgsJson: '{"path":"b.txt"}'
    };
    vi.spyOn(runsApi, 'toolApprovals').mockImplementation(runId =>
      Promise.resolve(runId === 'run-2' ? [pendingB] : [pending])
    );
    vi.spyOn(runsApi, 'decideToolApproval').mockReturnValue(pendingA);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = runId => (
      <QueryClientProvider client={client}>
        <ToolApprovalDrawer runId={runId} live={false} />
      </QueryClientProvider>
    );
    const { rerender } = render(tree('run-1'));
    await screen.findByText(/write_authorized_file/);
    fireEvent.click(screen.getByTestId('approval-approve-original'));

    rerender(tree('run-2'));
    await waitFor(() =>
      expect(screen.getByTestId('approval-floating-sheet')).toHaveAttribute(
        'data-approval-id',
        'approval-b'
      )
    );
    expect(screen.getByTestId('approval-floating-sheet')).toHaveAttribute('data-phase', 'editing');
    expect(screen.getByTestId('approval-approve-original')).not.toBeDisabled();

    await act(async () => {
      resolveA({});
      await Promise.resolve();
    });
    // A 的迟到成功响应不得把 B 标成 decided、清空 B 的 busy 或写入错误条。
    expect(screen.getByTestId('approval-floating-sheet')).toHaveAttribute('data-phase', 'editing');
    expect(screen.getByTestId('approval-approve-original')).not.toBeDisabled();
    expect(screen.queryByTestId('approval-error')).not.toBeInTheDocument();
  });

  it.each([
    ['PASS', 'revalidated', 'approval-revalidated'],
    ['DENY', 'revalidation_denied', 'approval-revalidation-denied']
  ])(
    '轮询先到 %s、POST 200 后到仍收敛到本单终态，不卡在已受理',
    async (status, expectedPhase, testId) => {
      let releasePost;
      const post = new Promise(resolve => {
        releasePost = resolve;
      });
      const terminalRow = {
        ...pending,
        status: 'APPROVED_WITH_EDITED_ARGS',
        revalidationStatus: status
      };
      vi.spyOn(runsApi, 'toolApprovals')
        .mockResolvedValueOnce([pending])
        .mockResolvedValue([terminalRow]);
      vi.spyOn(runsApi, 'decideToolApproval').mockReturnValue(post);
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <ToolApprovalDrawer runId="run-1" live={false} />
        </QueryClientProvider>
      );
      await screen.findByText(/write_authorized_file/);
      fireEvent.change(screen.getByLabelText('参数 JSON'), {
        target: { value: '{"path":"pom.xml","content":"fixed"}' }
      });
      fireEvent.click(screen.getByRole('button', { name: '复验并放行 ✓' }));

      // 轮询先返回服务端终态；POST 仍在挂起，此时不能误判 accepted。
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['tool-approvals', 'run-1'] });
      });
      expect(screen.queryByTestId('approval-accepted')).not.toBeInTheDocument();

      await act(async () => {
        releasePost({});
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(screen.getByTestId('approval-floating-sheet')).toHaveAttribute(
          'data-phase',
          expectedPhase
        )
      );
      expect(screen.getByTestId(testId)).toBeInTheDocument();
      expect(screen.queryByTestId('approval-accepted')).not.toBeInTheDocument();

      // 后续刷新返回完全相同的响应引用：终态仍不得回退为 accepted 或复活。
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['tool-approvals', 'run-1'] });
      });
      expect(screen.getByTestId('approval-floating-sheet')).toHaveAttribute(
        'data-phase',
        expectedPhase
      );
    }
  );

  it('400 字段错误保留草稿、标红聚焦并允许修改重提', async () => {
    vi.spyOn(runsApi, 'toolApprovals').mockResolvedValue([pending]);
    const failure = Object.assign(new Error('路径越权'), { field: 'path' });
    vi.spyOn(runsApi, 'decideToolApproval').mockRejectedValue(failure);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToolApprovalDrawer runId="run-1" live={false} />
      </QueryClientProvider>
    );
    await screen.findByText(/write_authorized_file/);
    const draft = '{"path":"../secret","content":"x"}';
    fireEvent.change(screen.getByLabelText('参数 JSON'), { target: { value: draft } });
    fireEvent.click(screen.getByRole('button', { name: '复验并放行 ✓' }));
    await screen.findByTestId('approval-error');
    expect(screen.getByLabelText('参数 JSON')).toHaveValue(draft);
    expect(screen.getByLabelText('参数 JSON')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('路径越权')).toBeInTheDocument();
  });
});
