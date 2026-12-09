import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../../components/ToastProvider';
import { I18nProvider } from '../../i18n/I18nProvider';
import TaskComposer from './TaskComposer';

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

function renderComposer(onCreated = () => {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="zh-CN">
        <MemoryRouter>
          <ToastProvider>
            <TaskComposer onCreated={onCreated} />
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
}

/**
 * B4/M1：真实 TaskComposer + 真实 InlineModelConnectPopover，只替换 HTTP。
 * 打开意图（configure/run）与按钮动作（save_only/save_and_run）必须严格分离。
 */
describe('TaskComposer 意图/动作隔离与失败自动展开', () => {
  let taskCalls;
  let createConnectionCalls;
  let testDraftCalls;
  let connectionList;
  let taskResponse;

  beforeEach(() => {
    taskCalls = [];
    createConnectionCalls = [];
    testDraftCalls = [];
    connectionList = [];
    taskResponse = { status: 200, body: { runId: 'run-1' } };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf' });
        if (url === '/api/workspaces') return json(200, []);
        if (url === '/api/entry-policies') return json(200, []);
        if (url === '/api/entry-routes/preview')
          return json(200, {
            ruleCode: 'DEFAULT',
            templateId: null,
            routedKind: 'CODE',
            reasons: ['按入口类型选择兼容流程']
          });
        if (url === '/api/model-connections/presets') return json(200, []);
        if (url === '/api/model-connections' && options?.method === 'GET')
          return json(200, { connections: connectionList, builtIns: [], presets: [] });
        if (url === '/api/model-connections' && options?.method === 'POST') {
          createConnectionCalls.push(JSON.parse(options.body));
          return json(200, { id: 'conn-new', displayName: '新连接' });
        }
        if (url === '/api/model-connections/test-draft') {
          testDraftCalls.push(JSON.parse(options.body));
          return json(200, { ok: true, message: '' });
        }
        if (url === '/api/tasks' && options?.method === 'POST') {
          taskCalls.push(JSON.parse(options.body));
          return json(taskResponse.status, taskResponse.body);
        }
        return json(200, {});
      })
    );
  });

  async function fillModel(name = 'local-model') {
    fireEvent.change(await screen.findByLabelText(/模型 ID/), { target: { value: name } });
  }

  async function openConfigurePopover() {
    fireEvent.click(await screen.findByRole('button', { name: /未选择模型连接/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /配置我的 API Key/ }));
    expect(await screen.findByText('配置模型连接')).toBeInTheDocument();
  }

  async function openRunPopover() {
    fireEvent.change(screen.getByPlaceholderText(/描述你想构建的功能/), {
      target: { value: '做一个可交互的排序演示网页' }
    });
    fireEvent.click(screen.getByRole('button', { name: /生成计划/ }));
    expect(await screen.findByText('选择运行模型')).toBeInTheDocument();
  }

  it('入口 A（配置意图）点「仅保存连接」：草稿选中新连接，0 创建任务、0 探测', async () => {
    renderComposer();
    await openConfigurePopover();
    await fillModel();
    fireEvent.click(screen.getByRole('button', { name: '仅保存连接' }));
    await waitFor(() => expect(createConnectionCalls).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText('仅保存连接')).not.toBeInTheDocument());
    expect(taskCalls).toHaveLength(0);
    expect(testDraftCalls).toHaveLength(0);

    // 草稿确实选中了新连接：填写目标后再次提交时载荷携带新连接。
    fireEvent.change(screen.getByPlaceholderText(/描述你想构建的功能/), {
      target: { value: '做一个排序网页' }
    });
    fireEvent.click(screen.getByRole('button', { name: /生成计划/ }));
    await waitFor(() => expect(taskCalls).toHaveLength(1));
    expect(taskCalls[0]).toMatchObject({ modelMode: 'user', modelConnectionId: 'conn-new' });
  });

  it('入口 B（运行意图）点「仅保存连接」：0 创建任务、0 探测；随后运行使用该连接', async () => {
    renderComposer();
    await openRunPopover();
    await fillModel();
    fireEvent.click(screen.getByRole('button', { name: '仅保存连接' }));
    await waitFor(() => expect(createConnectionCalls).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText('仅保存连接')).not.toBeInTheDocument());
    expect(taskCalls).toHaveLength(0);
    expect(testDraftCalls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /生成计划/ }));
    await waitFor(() => expect(taskCalls).toHaveLength(1));
    expect(taskCalls[0]).toMatchObject({ modelMode: 'user', modelConnectionId: 'conn-new' });
  });

  it('入口 B（运行意图）点「保存并运行」：恰好创建 1 次且携带新连接，0 探测', async () => {
    renderComposer();
    await openRunPopover();
    await fillModel('run-model');
    fireEvent.click(screen.getByRole('button', { name: '保存并运行 ›' }));
    await waitFor(() => expect(taskCalls).toHaveLength(1));
    expect(taskCalls[0]).toMatchObject({ modelMode: 'user', modelConnectionId: 'conn-new' });
    expect(createConnectionCalls).toHaveLength(1);
    expect(testDraftCalls).toHaveLength(0);
  });

  it('H3：创建失败归因费用预算时保留草稿、自动展开高级参数并聚焦错误', async () => {
    connectionList = [
      { id: 'conn-1', displayName: '我的模型', modelName: 'deepseek-chat', enabled: true }
    ];
    taskResponse = {
      status: 400,
      body: {
        errorCode: 'MODEL_REFERENCE_PRICE_REQUIRED',
        message:
          '自带 Key 连接未配置参考单价；请补充输入/输出单价，或改用 maxReportedTokens 仅限制 Token。'
      }
    };
    const onCreated = vi.fn();
    renderComposer(onCreated);

    fireEvent.click(await screen.findByRole('button', { name: /未选择模型连接/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    fireEvent.change(screen.getByPlaceholderText(/描述你想构建的功能/), {
      target: { value: '保留这份草稿的目标' }
    });
    fireEvent.click(await screen.findByRole('button', { name: /高级运行配置/ }));
    fireEvent.click(screen.getByRole('button', { name: /高级预算调优/ }));
    fireEvent.change(screen.getByLabelText('已报告 Token 上限'), { target: { value: '111' } });
    fireEvent.change(screen.getByLabelText('费用硬预算（微单位）'), { target: { value: '222' } });

    fireEvent.click(screen.getByRole('button', { name: /生成计划/ }));

    await screen.findByTestId('advanced-error');
    expect(screen.getByRole('button', { name: /高级运行配置/ })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    expect(screen.getByPlaceholderText(/描述你想构建的功能/)).toHaveValue('保留这份草稿的目标');
    expect(screen.getByLabelText('已报告 Token 上限')).toHaveValue(111);
    expect(screen.getByLabelText('费用硬预算（微单位）')).toHaveValue(222);
    await waitFor(() => expect(screen.getByLabelText('费用硬预算（微单位）')).toHaveFocus());
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('H3：内层预算折叠区随 Token 错误自动展开并把焦点放到真实输入框', async () => {
    connectionList = [
      { id: 'conn-1', displayName: '我的模型', modelName: 'deepseek-chat', enabled: true }
    ];
    taskResponse = {
      status: 400,
      body: {
        errorCode: 'INVALID_TOKEN_LIMIT',
        message: '已报告 Token 上限超过允许范围，请调整后重试。'
      }
    };
    const onCreated = vi.fn();
    renderComposer(onCreated);

    fireEvent.click(await screen.findByRole('button', { name: /未选择模型连接/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    fireEvent.change(screen.getByPlaceholderText(/描述你想构建的功能/), {
      target: { value: '保留 Token 草稿' }
    });
    const advanced = await screen.findByRole('button', { name: /高级运行配置/ });
    fireEvent.click(advanced);
    fireEvent.click(screen.getByRole('button', { name: /高级预算调优/ }));
    fireEvent.change(screen.getByLabelText('已报告 Token 上限'), { target: { value: '5000' } });

    // 用户主动收起内层预算区，再收起外层高级参数，模拟“全部折叠后提交”。
    fireEvent.click(screen.getByRole('button', { name: /高级预算调优/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /高级预算调优/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
    );
    fireEvent.click(advanced);
    await waitFor(() => expect(advanced).toHaveAttribute('aria-expanded', 'false'));

    fireEvent.click(screen.getByRole('button', { name: /生成计划/ }));
    await screen.findByTestId('advanced-error');

    expect(advanced).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /高级预算调优/ })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    const token = screen.getByLabelText('已报告 Token 上限');
    expect(token).toHaveValue(5000);
    await waitFor(() => expect(token).toHaveFocus());
    expect(screen.getByPlaceholderText(/描述你想构建的功能/)).toHaveValue('保留 Token 草稿');
    expect(onCreated).not.toHaveBeenCalled();
  });
});
