import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '../../app/queryClient';
import { I18nProvider } from '../../i18n/I18nProvider';
import { ToastProvider } from '../../components/ToastProvider';
import LaunchDialog from './LaunchDialog';

const launchMock = vi.fn();

vi.mock('../../api/studio', () => ({
  studioApi: { launch: (...args: unknown[]) => launchMock(...args) }
}));

vi.mock('../../hooks/useWorkspaces', () => ({
  useWorkspaces: () => ({ data: [{ id: 'ws-1', repository: 'demo-repo' }] })
}));

vi.mock('../../hooks/useModelConnections', () => ({
  useModelConnections: () => ({
    data: { connections: [{ id: 'c1', displayName: '我的连接', modelName: 'deepseek-chat' }] }
  })
}));

interface RenderOptions {
  requiredScope?: string;
  version?: number | null;
  blueprintId?: string | null;
}

function renderDialog(options: RenderOptions = {}) {
  const onLaunched = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLocale="zh-CN">
        <ToastProvider>
          <LaunchDialog
            open
            blueprintId={options.blueprintId === undefined ? 'bp-1' : options.blueprintId}
            blueprintName="交付检查"
            version={options.version === undefined ? 2 : options.version}
            requiredScope={options.requiredScope ?? 'TEXT_ONLY'}
            defaultGoal="修好登录"
            onClose={onClose}
            onLaunched={onLaunched}
          />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
  return { onLaunched, onClose };
}

describe('启动对话框', () => {
  beforeEach(() => {
    launchMock.mockReset();
    launchMock.mockResolvedValue({ runId: 'run-1', taskId: 'task-1', replayed: false });
  });

  it('默认预填幂等键，避免重复点击新建两次运行', async () => {
    renderDialog();
    const field = screen.getByLabelText('幂等键（clientRequestId）') as HTMLInputElement;
    expect(field.value.startsWith('studio-bp-1-')).toBe(true);
    expect(screen.getByText('已启用幂等键')).toBeInTheDocument();
  });

  it('提交时把幂等键、模型与两类清单一起带上，并回传 runId', async () => {
    const { onLaunched } = renderDialog();
    await userEvent.click(screen.getByLabelText('模型'));
    await userEvent.click(await screen.findByRole('option', { name: '我的连接' }));
    const requestId = screen.getByLabelText('幂等键（clientRequestId）');
    await userEvent.clear(requestId);
    await userEvent.type(requestId, 'idem-42');

    await userEvent.type(screen.getByLabelText('约束（每行一条）'), '不联网{enter}少依赖');
    await userEvent.type(screen.getByLabelText('验收标准（每行一条）'), '测试通过');

    await userEvent.click(screen.getByRole('button', { name: '启动运行' }));

    await waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    const [blueprintId, version, payload] = launchMock.mock.calls[0];
    expect(blueprintId).toBe('bp-1');
    expect(version).toBe(2);
    expect(payload).toMatchObject({
      workspaceId: null,
      goal: '修好登录',
      modelMode: 'user',
      modelConnectionId: 'c1',
      clientRequestId: 'idem-42',
      constraints: ['不联网', '少依赖'],
      acceptanceCriteria: ['测试通过']
    });
    await waitFor(() => expect(onLaunched).toHaveBeenCalledWith('run-1', false));
  });

  it('幂等键被清空时提交 null，不伪造幂等语义', async () => {
    renderDialog();
    await userEvent.click(screen.getByLabelText('模型'));
    await userEvent.click(await screen.findByRole('option', { name: '我的连接' }));
    await userEvent.clear(screen.getByLabelText('幂等键（clientRequestId）'));
    expect(screen.getByText('未启用幂等键：重复提交会新建运行')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '启动运行' }));
    await waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    expect(launchMock.mock.calls[0][2].clientRequestId).toBeNull();
  });

  it('写入蓝图未选工作区时直接拦下，不发请求', async () => {
    renderDialog({ requiredScope: 'WORKSPACE_WRITE_AUTHORIZED' });
    await userEvent.click(screen.getByLabelText('模型'));
    await userEvent.click(await screen.findByRole('option', { name: '我的连接' }));
    await userEvent.click(screen.getByRole('button', { name: '启动运行' }));
    expect(launchMock).not.toHaveBeenCalled();
    expect(screen.getByText('写入蓝图必须先选择工作区。')).toBeInTheDocument();
  });

  it('选择用户连接时提交 modelConnectionId', async () => {
    renderDialog();
    await userEvent.click(screen.getByLabelText('模型'));
    await userEvent.click(await screen.findByRole('option', { name: '我的连接' }));
    await userEvent.click(screen.getByRole('button', { name: '启动运行' }));
    await waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    expect(launchMock.mock.calls[0][2]).toMatchObject({
      modelMode: 'user',
      modelConnectionId: 'c1'
    });
  });

  it('费用硬预算留空时提交 null，填写正整数时透传微单位', async () => {
    renderDialog();
    await userEvent.click(screen.getByLabelText('模型'));
    await userEvent.click(await screen.findByRole('option', { name: '我的连接' }));
    await userEvent.click(screen.getByRole('button', { name: '启动运行' }));
    await waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    expect(launchMock.mock.calls[0][2].maxCostMicros).toBeNull();

    cleanup();
    launchMock.mockReset();
    launchMock.mockResolvedValue({ runId: 'run-2', taskId: 'task-2', replayed: false });
    renderDialog();
    await userEvent.click(screen.getByLabelText('模型'));
    await userEvent.click(await screen.findByRole('option', { name: '我的连接' }));
    await userEvent.type(screen.getByLabelText('费用硬预算（微单位，留空表示不启用）'), '5000000');
    await userEvent.click(screen.getByRole('button', { name: '启动运行' }));
    await waitFor(() => expect(launchMock).toHaveBeenCalledTimes(1));
    expect(launchMock.mock.calls[0][2].maxCostMicros).toBe(5000000);
  });

  it('非法费用预算就地拦截，不发请求', async () => {
    renderDialog();
    await userEvent.click(screen.getByLabelText('模型'));
    await userEvent.click(await screen.findByRole('option', { name: '我的连接' }));
    await userEvent.type(screen.getByLabelText('费用硬预算（微单位，留空表示不启用）'), '0');
    await userEvent.click(screen.getByRole('button', { name: '启动运行' }));
    expect(launchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/费用硬预算必须是 1 到 1000000000/)).toBeInTheDocument();
  });

  it('未发布蓝图不能提交', () => {
    renderDialog({ version: null, blueprintId: null });
    expect(screen.getByText('该蓝图还没有可用版本，先发布再启动。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '启动运行' })).toBeInTheDocument();
    return userEvent.click(screen.getByRole('button', { name: '启动运行' })).then(() => {
      expect(launchMock).not.toHaveBeenCalled();
    });
  });
});
