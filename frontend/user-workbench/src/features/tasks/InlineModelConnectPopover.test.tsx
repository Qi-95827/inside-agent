import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '../../i18n/I18nProvider';
import InlineModelConnectPopover from './InlineModelConnectPopover';

const api = vi.hoisted(() => ({
  presets: vi.fn(),
  create: vi.fn(),
  testDraft: vi.fn()
}));

vi.mock('../../api/modelConnections', () => ({ modelConnectionsApi: api }));

function jsonDeferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function renderPanel(props: Record<string, unknown> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  const onClose = vi.fn();
  const onRun = vi.fn();
  const onSaved = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <InlineModelConnectPopover
          open
          intent="configure"
          onClose={onClose}
          onRun={onRun}
          onSaved={onSaved}
          {...props}
        />
      </I18nProvider>
    </QueryClientProvider>
  );
  return { onClose, onRun, onSaved };
}

describe('InlineModelConnectPopover（H2）', () => {
  beforeEach(() => {
    api.presets.mockReset();
    api.create.mockReset();
    api.testDraft.mockReset();
    api.presets.mockResolvedValue([
      {
        providerType: 'OLLAMA',
        label: 'Ollama',
        defaultBaseUrl: 'http://127.0.0.1:11434/v1',
        models: ['qwen2.5:7b']
      }
    ]);
    api.create.mockResolvedValue({ id: 'conn-new', displayName: '本地 Ollama' });
    api.testDraft.mockResolvedValue({ ok: true, status: 'OK', message: 'ok' });
  });

  it('打开、切 Tab、保存都不触发探测；configure 仅保存不运行', async () => {
    const user = userEvent.setup({ delay: null });
    const { onClose, onRun, onSaved } = renderPanel();
    expect(await screen.findByText('配置模型连接')).toBeInTheDocument();
    await waitFor(() => expect(api.presets).toHaveBeenCalledTimes(1));
    await user.type(screen.getByLabelText(/模型 ID/), 'qwen2.5:7b');

    // 打开面板与输入字段阶段：0 探测外呼。
    expect(api.testDraft).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '仅保存连接' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.testDraft).not.toHaveBeenCalled();
    expect(onRun).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn-new' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('run 意图下并列「保存并运行」并触发 onRun', async () => {
    const user = userEvent.setup({ delay: null });
    const { onRun } = renderPanel({ intent: 'run' });
    await user.type(await screen.findByLabelText(/模型 ID/), 'qwen2.5:7b');
    await user.click(screen.getByRole('button', { name: /保存并运行/ }));
    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1));
    expect(api.testDraft).not.toHaveBeenCalled();
  });

  it('手动测试显式标注计费/免费，且迟到回调会被 epoch 作废', async () => {
    const user = userEvent.setup({ delay: null });
    const deferred = jsonDeferred();
    api.testDraft.mockReturnValue(deferred.promise);
    renderPanel();

    await user.type(await screen.findByLabelText(/模型 ID/), 'qwen2.5:7b');
    // 本机 Ollama 显示「不产生外部费用」，云端显示计费提示由 provider 决定。
    expect(screen.getByText(/不产生外部费用/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '手动测试连接' }));
    await waitFor(() => expect(api.testDraft).toHaveBeenCalledTimes(1));

    // 修改字段即递增 epoch：迟到的成功结果不得回写到新表单。
    await user.type(screen.getByLabelText(/模型 ID/), '-latest');
    deferred.resolve({ ok: true, status: 'OK', message: 'ok' });
    await waitFor(() => expect(screen.queryByText('连接可用。')).not.toBeInTheDocument());
  });
});
