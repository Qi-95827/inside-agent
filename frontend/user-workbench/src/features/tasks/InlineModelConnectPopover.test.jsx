import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '../../i18n/I18nProvider';
import InlineModelConnectPopover from './InlineModelConnectPopover';

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function renderPopover(props) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <InlineModelConnectPopover open intent="configure" onClose={() => {}} {...props} />
      </I18nProvider>
    </QueryClientProvider>
  );
}

/** 真实 InlineModelConnectPopover：只替换 HTTP，不 Mock 被测组件。 */
describe('内联模型连接面板：意图/动作隔离与双代际号', () => {
  let createGates;
  let testGates;
  let createCalls;
  let testCalls;

  beforeEach(() => {
    createGates = [];
    testGates = [];
    createCalls = [];
    testCalls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf' });
        if (url === '/api/model-connections/presets') return json(200, []);
        if (url === '/api/model-connections' && options?.method === 'GET')
          return json(200, { connections: [{ id: 'conn-new', displayName: '新连接' }] });
        if (url === '/api/model-connections' && options?.method === 'POST') {
          createCalls.push(JSON.parse(options.body));
          const gate = createGates.shift();
          const created = await (gate ? gate.promise : Promise.resolve({ id: 'conn-new' }));
          return json(200, created);
        }
        if (url === '/api/model-connections/test-draft') {
          testCalls.push(JSON.parse(options.body));
          const gate = testGates.shift();
          const result = await (gate ? gate.promise : Promise.resolve({ ok: true, message: '' }));
          return json(200, result);
        }
        return json(200, {});
      })
    );
  });

  async function fillModel(name = 'local-model') {
    fireEvent.change(await screen.findByLabelText(/模型 ID/), { target: { value: name } });
  }

  it('configure 意图点「仅保存连接」：只保存与关闭，绝不触发运行', async () => {
    const onSaved = vi.fn();
    const onRun = vi.fn();
    const onClose = vi.fn();
    renderPopover({ intent: 'configure', onSaved, onRun, onClose });
    await fillModel();
    fireEvent.click(screen.getByRole('button', { name: '仅保存连接' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 'conn-new' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
    expect(testCalls).toHaveLength(0);
  });

  it('run 意图点「仅保存连接」：仍然只保存与关闭，不调用 onRun', async () => {
    const onSaved = vi.fn();
    const onRun = vi.fn();
    const onClose = vi.fn();
    renderPopover({ intent: 'run', onSaved, onRun, onClose });
    await fillModel();
    fireEvent.click(screen.getByRole('button', { name: '仅保存连接' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
  });

  it('run 意图点「保存并运行」：把 created 交给 onRun，且不重复关闭', async () => {
    const onSaved = vi.fn();
    const onRun = vi.fn();
    const onClose = vi.fn();
    renderPopover({ intent: 'run', onSaved, onRun, onClose });
    await fillModel();
    fireEvent.click(screen.getByRole('button', { name: '保存并运行 ›' }));
    await waitFor(() => expect(onRun).toHaveBeenCalledWith({ id: 'conn-new' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('作废探测立即解锁：改字段后测试/保存可点，旧 Promise 迟到不回写 UI', async () => {
    const gate = deferred();
    testGates.push(gate);
    renderPopover({ intent: 'configure' });
    fireEvent.click(screen.getByRole('button', { name: '手动测试连接' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '正在测试…' })).toBeDisabled());

    // 修改模型名 = 作废在途探测；按钮必须立即可点，不能等到迟到响应。
    await fillModel('changed-model');
    expect(screen.getByRole('button', { name: '手动测试连接' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '仅保存连接' })).toBeEnabled();

    await act(async () => gate.resolve({ ok: false, message: '迟到的失败' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '手动测试连接' })).toBeEnabled());
    expect(screen.queryByText(/迟到的失败/)).not.toBeInTheDocument();

    // 再次测试并成功：只有当前代际的结果可以回写。
    const second = deferred();
    testGates.push(second);
    fireEvent.click(screen.getByRole('button', { name: '手动测试连接' }));
    await waitFor(() => expect(testCalls).toHaveLength(2));
    await act(async () => second.resolve({ ok: true, message: '' }));
    await waitFor(() => expect(screen.getByText('连接可用。')).toBeInTheDocument());
  });

  it('保存跨会话：A 在途保存关闭并重开 B 后，A 的迟到成功零副作用', async () => {
    const first = deferred();
    createGates.push(first);
    const onSaved = vi.fn();
    const onRun = vi.fn();
    const onClose = vi.fn();
    const { rerender } = renderPopover({
      intent: 'run',
      onSaved,
      onRun,
      onClose
    });
    await fillModel('session-a-model');
    fireEvent.click(screen.getByRole('button', { name: '保存并运行 ›' }));
    await waitFor(() => expect(createCalls).toHaveLength(1));

    // 关闭 A，重开 B 并改成不同表单。
    rerender(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nProvider initialLocale="zh-CN">
          <InlineModelConnectPopover open={false} intent="run" onClose={onClose} />
        </I18nProvider>
      </QueryClientProvider>
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <InlineModelConnectPopover
            open
            intent="run"
            onSaved={onSaved}
            onRun={onRun}
            onClose={onClose}
          />
        </I18nProvider>
      </QueryClientProvider>
    );
    await fillModel('session-b-model');
    expect(screen.getByLabelText(/模型 ID/)).toHaveValue('session-b-model');

    await act(async () => first.resolve({ id: 'conn-a' }));
    await waitFor(() => expect(screen.getByLabelText(/模型 ID/)).toHaveValue('session-b-model'));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onRun).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/模型 ID/)).toBeInTheDocument();
  });

  it('保存跨会话：A 的迟到失败不得把错误写进已重开的 B', async () => {
    const first = deferred();
    createGates.push(first);
    const onClose = vi.fn();
    const { rerender } = renderPopover({ intent: 'configure', onClose });
    await fillModel('session-a-fail');
    fireEvent.click(screen.getByRole('button', { name: '仅保存连接' }));
    await waitFor(() => expect(createCalls).toHaveLength(1));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <InlineModelConnectPopover open={false} intent="configure" onClose={onClose} />
        </I18nProvider>
      </QueryClientProvider>
    );
    rerender(
      <QueryClientProvider client={client}>
        <I18nProvider initialLocale="zh-CN">
          <InlineModelConnectPopover open intent="configure" onClose={onClose} />
        </I18nProvider>
      </QueryClientProvider>
    );
    await fillModel('session-b-ok');

    await act(async () => first.reject(new Error('会话 A 迟到的保存失败')));
    await waitFor(() => expect(screen.getByLabelText(/模型 ID/)).toHaveValue('session-b-ok'));
    expect(screen.queryByText(/会话 A 迟到的保存失败/)).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
