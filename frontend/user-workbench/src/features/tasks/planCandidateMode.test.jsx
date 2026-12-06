import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../../components/ToastProvider';
import TaskComposer from './TaskComposer';
import TaskIdeaDialog from './TaskIdeaDialog';

const workspace = {
  id: 'ws-1',
  branchName: 'agent/work-1',
  repositoryPath: 'D:/repos/demo',
  baseBranch: 'main'
};

const connections = {
  connections: [
    { id: 'conn-1', displayName: '我的模型', modelName: 'deepseek-chat', enabled: true }
  ],
  builtIns: [],
  presets: []
};

const draft = {
  entryKind: 'CODE',
  goal: '制作可单步演示的冒泡排序网页',
  deliverable: '排序网页',
  constraints: ['使用原生 JavaScript'],
  acceptanceCriteria: ['显示升序结果'],
  suggestedFiles: ['sort.js'],
  assumptions: [],
  questions: []
};

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}

function renderWithProviders(node) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ToastProvider>{node}</ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/** 真实入口：不 Mock PlanCandidateDialog，只替换 HTTP，核对实际发出的规划模式载荷。 */
describe('候选规划显式模式', () => {
  let payloads;

  beforeEach(() => {
    payloads = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options) => {
        if (url === '/api/auth/csrf') return json(200, { token: 'csrf-token' });
        if (url === '/api/workspaces') return json(200, [workspace]);
        if (url === '/api/entry-policies') return json(200, []);
        if (url === '/api/entry-routes/preview')
          return json(200, {
            ruleCode: 'DEFAULT',
            templateId: null,
            routedKind: 'CODE',
            reasons: ['按入口类型选择兼容流程']
          });
        if (url === '/api/model-connections') return json(200, connections);
        if (url === '/api/my/agents') return json(200, []);
        if (url === '/api/task-ideas/draft' && options?.method === 'POST') return json(200, draft);
        if (url === '/api/plan-candidates' && options?.method === 'POST') {
          payloads.push(JSON.parse(options.body));
          return json(200, {
            id: `cand-${payloads.length}`,
            status: 'GENERATING',
            inputVersion: payloads.length,
            inputSha256: 'a'.repeat(64)
          });
        }
        if (url.startsWith('/api/plan-candidates/'))
          return json(200, {
            id: url.split('/').pop(),
            status: 'GENERATING',
            inputVersion: 1,
            inputSha256: 'a'.repeat(64)
          });
        return json(200, {});
      })
    );
  });

  it('TaskComposer：首次打开发 MOCK，换模型重开发 USER 并重新生成草稿键', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(<TaskComposer />);

    await user.click(await screen.findByRole('button', { name: /选择工作区/ }));
    await user.click(await screen.findByRole('menuitem', { name: /agent\/work-1/ }));
    await user.type(
      screen.getByPlaceholderText(/描述你想构建的功能/),
      '制作可单步演示的冒泡排序网页'
    );
    await user.click(await screen.findByRole('button', { name: /高级运行配置/ }));
    await user.type(
      screen.getByLabelText('验收条件（每行一条，可选）'),
      '输入 5,1,4,2,8 后显示升序结果'
    );
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));

    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0].input).toMatchObject({
      planningModelMode: 'MOCK',
      modelConnectionId: null,
      workspaceId: 'ws-1'
    });
    const firstDraftKey = payloads[0].draftKey;

    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByText('执行计划草稿')).toBeNull());
    await user.click(screen.getByRole('button', { name: /模拟模型/ }));
    await user.click(await screen.findByRole('menuitem', { name: /我的模型/ }));
    await user.click(await screen.findByRole('button', { name: '生成执行计划草稿' }));

    await waitFor(() => expect(payloads).toHaveLength(2));
    expect(payloads[1].input).toMatchObject({
      planningModelMode: 'USER',
      modelConnectionId: 'conn-1'
    });
    expect(payloads[1].draftKey).not.toBe(firstDraftKey);
  });

  it('TaskIdeaDialog：整理方式默认本地规则，切换自有模型后按 USER 规划', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithProviders(
      <TaskIdeaDialog open initialIdea="制作可单步演示的冒泡排序网页" onClose={() => {}} />
    );

    await waitFor(() => expect(payloads).toHaveLength(0));
    expect(await screen.findByText('可编辑草稿')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));
    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0].input).toMatchObject({
      planningModelMode: 'MOCK',
      modelConnectionId: null,
      fileScopes: ['sort.js']
    });

    await user.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByText('执行计划草稿')).toBeNull());
    await user.click(screen.getByRole('combobox', { name: '整理方式' }));
    await user.click(await screen.findByRole('option', { name: /deepseek-chat/ }));
    await user.click(screen.getByRole('button', { name: '生成执行计划草稿' }));

    await waitFor(() => expect(payloads).toHaveLength(2));
    expect(payloads[1].input).toMatchObject({
      planningModelMode: 'USER',
      modelConnectionId: 'conn-1'
    });
  });
});
